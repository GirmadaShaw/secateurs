/**
 * cli.ts — entry point for skills (/secateurs:map, :snip, :sweep) and hooks.
 *
 * What: a small sub-command router, bundled to dist/secateurs.mjs.
 *   map   [session|latest] [--preview] [--no-open]   detect drift, write + open the map
 *   snip  <b1|p7> […] [rewind|compact|handoff]        prune branch(es) or single prompts
 *   setup                                            create the .env settings file
 *   list                                             recent sessions for this folder
 *   sweep                                            delete everything Secateurs stored
 *   hook  session-start | pre-compact | user-prompt  called by hooks/hooks.json
 *   Common flags: --session <id|latest>  --cwd <dir>  --data <dir>
 *
 * Why flags for session/data: Claude Code substitutes ${CLAUDE_SESSION_ID} and
 *   ${CLAUDE_PLUGIN_DATA} inside skill text, but does NOT export plugin variables to
 *   the Bash tool. Skills therefore pass them explicitly so the CLI (run from a skill)
 *   and the hooks (run by Claude Code) agree on one data folder.
 *
 * SECURITY: hooks must never break the user's session. Every hook path catches all
 *   errors and exits 0 silently ("fail open"). Hook input is read as JSON from stdin
 *   and never passed to a shell.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { loadConfig, type Config } from "./env.ts";
import { createJevClient } from "./jev.ts";
import { judgeSession, previewPayloads, QUESTIONS, buildState, fromJev, sessionGoal } from "./judge.ts";
import { dataDir, dataSubdir, findProjectDir, isUuid, listSessionFiles, pluginRoot, projectsDir, resolveSession } from "./paths.ts";
import { renderHtml, renderText } from "./render.ts";
import { readVerified } from "./signed.ts";
import { findTarget, handoffPath, snip, steerPath } from "./snip.ts";
import { enforceRetention, sweepAll, writePrivate } from "./store.ts";
import { computeSignals, words } from "./signals.ts";
import { parseTranscriptFile, type Session } from "./transcript.ts";
import { buildTree, isDrift, type DriftTree, type SnipRoute } from "./tree.ts";

interface Args {
  cmd: string;
  pos: string[];
  flags: Record<string, string | true>;
}

/** Minimal argv parser: positionals plus --flag / --flag value. */
export function parseArgs(argv: string[]): Args {
  const [cmd = "help", ...rest] = argv;
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a.startsWith("--")) {
      const name = a.slice(2);
      const next = rest[i + 1];
      if (["session", "cwd", "data"].includes(name) && next !== undefined) {
        flags[name] = next;
        i++;
      } else flags[name] = true;
    } else pos.push(a);
  }
  return { cmd, pos, flags };
}

/**
 * Apply --data. Ignores empty or unsubstituted values (e.g. a literal "${CLAUDE_PLUGIN_DATA}"
 * when running outside Claude Code). SECURITY: must be an absolute path.
 */
function applyDataFlag(v: string | true | undefined): void {
  if (typeof v !== "string" || !v || v.includes("${") || !isAbsolute(v)) return;
  process.env.CLAUDE_PLUGIN_DATA = v;
}

/** Session to act on: --session, else the first positional, else the newest session in this folder. */
function sessionFlag(a: Args): string {
  const v = typeof a.flags.session === "string" ? a.flags.session : (a.pos[0] ?? "latest");
  return v.includes("${") ? "latest" : v; // unsubstituted placeholder → latest
}

const out = (s: string) => process.stdout.write(s.endsWith("\n") ? s : s + "\n");

/** Route a sub-command. Returns the process exit code. */
async function main(argv: string[]): Promise<number> {
  const a = parseArgs(argv);
  applyDataFlag(a.flags.data);
  const cwd = typeof a.flags.cwd === "string" && isAbsolute(a.flags.cwd) ? a.flags.cwd : process.cwd();

  switch (a.cmd) {
    case "map":
      return cmdMap(a, cwd);
    case "snip":
      return cmdSnip(a, cwd);
    case "list":
      return cmdList(cwd);
    case "setup":
      return cmdSetup();
    case "sweep": {
      const removed = sweepAll();
      out(removed.length ? `🧹 Removed: ${removed.join(", ")}. Your .env was kept.` : "Nothing to remove.");
      return 0;
    }
    case "hook":
      return cmdHook(a.pos[0] ?? "");
    default:
      out("Usage: secateurs map|snip|setup|list|sweep|hook  (see README)");
      return a.cmd === "help" ? 0 : 1;
  }
}

/** /secateurs:map — detect drift and show the tree. */
async function cmdMap(a: Args, cwd: string): Promise<number> {
  const cfg = loadConfig();
  enforceRetention(cfg.retentionDays);
  const file = resolveSession(sessionFlag(a), cwd);
  const session = parseTranscriptFile(file.path, file.id, { redactPaths: cfg.redactPaths });
  if (session.turns.length < 2) {
    out(`Session ${file.id} has ${session.turns.length} prompt(s) — nothing to map yet.`);
    return 0;
  }

  if (a.flags.preview) {
    // Show exactly what would leave the machine, without sending anything.
    out(`Preview — this is exactly what Secateurs would send to Jev (${cfg.model}) for the first prompts.`);
    out(`Only redacted user prompts and relative file paths are included. Nothing has been sent.\n`);
    for (const p of previewPayloads(session, cfg.model)) out(p + "\n");
    out(cfg.jevEnabled ? "Jev is ENABLED." : "Jev is DISABLED (needs TYPESAFE_API_KEY and SECATEURS_SEND_TO_JEV=true in .env).");
    return 0;
  }

  const client = cfg.jevEnabled ? createJevClient(cfg) : undefined;
  const { verdicts, jevErrors } = await judgeSession(session, cfg, { client });
  const tree = buildTree(session, verdicts, cfg.threshold, sessionGoal(session));
  const base = join(dataSubdir("maps"), session.id);
  writePrivate(`${base}.json`, JSON.stringify(tree));
  writePrivate(`${base}.html`, renderHtml(tree));

  out(renderText(tree));
  out(`\nMap: ${base}.html`);
  if (!cfg.jevEnabled) {
    out(
      cfg.hasApiKey
        ? "Detector: local heuristic. Your Jev key is set but SECATEURS_SEND_TO_JEV is not \"true\" — nothing was sent."
        : "Detector: local heuristic (no network). Add TYPESAFE_API_KEY and SECATEURS_SEND_TO_JEV=true to .env for Jev.",
    );
  }
  if (jevErrors) out(`⚠ ${jevErrors} Jev call(s) failed; those prompts used the local heuristic.`);
  if (!a.flags["no-open"]) openFile(`${base}.html`);
  return 0;
}

/** /secateurs:snip — prune one or more branches via a supported route. */
function cmdSnip(a: Args, cwd: string): number {
  const ids = a.pos.filter((p) => /^[bp]\d+$/.test(p));
  const routeArg = a.pos.find((p) => ["rewind", "compact", "handoff"].includes(p)) as SnipRoute | undefined;
  if (!ids.length) {
    out("Usage: /secateurs:snip <id> [rewind|compact|handoff]   e.g. /secateurs:snip b2 (a whole branch) or /secateurs:snip p7 (one prompt)");
    return 1;
  }
  const file = resolveSession(typeof a.flags.session === "string" && !a.flags.session.includes("${") ? a.flags.session : "latest", cwd);
  const mapFile = join(dataSubdir("maps"), `${file.id}.json`);
  if (!existsSync(mapFile)) {
    out("No drift map for this session yet. Run /secateurs:map first.");
    return 1;
  }
  const tree = JSON.parse(readFileSync(mapFile, "utf8")) as DriftTree;
  const route = routeArg ?? findTarget(tree, ids[0]!).recommended;
  out(snip(tree, ids, route, cwd));
  return 0;
}

/**
 * /secateurs:setup — create the settings file where an installed plugin reads it.
 * Why: users can't be expected to find ~/.claude/plugins/data/<id>/ and hand-create a
 * hidden file. This writes it (owner-only), never overwrites an existing one, and says
 * exactly which two lines turn Jev on. It never asks for or prints the key itself.
 */
function cmdSetup(): number {
  const file = join(dataDir(), ".env");
  const created = !existsSync(file);
  if (created) {
    const tpl = join(pluginRoot(), ".env.example");
    writePrivate(file, existsSync(tpl) ? readFileSync(tpl, "utf8") : "TYPESAFE_API_KEY=\nSECATEURS_SEND_TO_JEV=false\n");
  }
  let status: string;
  try {
    const cfg = loadConfig();
    status = cfg.jevEnabled
      ? "Jev is ON: drift is judged by meaning, not just shared words."
      : cfg.hasApiKey
        ? 'Jev is OFF: your key is set, but SECATEURS_SEND_TO_JEV is not "true", so nothing is sent.'
        : "Jev is OFF: Secateurs uses the local detector (offline, compares words only).";
  } catch (e) {
    status = `⚠ ${(e as Error).message}`;
  }
  out(
    [
      created ? `✔ Created your settings file:` : `Your settings file already exists (left unchanged):`,
      `   ${file}`,
      "",
      status,
      "",
      "Secateurs works without any setup. To turn on Jev, the smarter online detector, open that file and set:",
      "   TYPESAFE_API_KEY=<your key from https://console.typesafe.ai/keys>",
      "   SECATEURS_SEND_TO_JEV=true",
      "The second line is your consent: until it says exactly true, nothing leaves your computer.",
      "Only redacted prompts and relative file paths are ever sent. /secateurs:map --preview shows exactly what.",
      process.platform === "win32" ? "" : `Keep the file private: chmod 600 "${file}"`,
    ]
      .filter((l, i, a) => l !== "" || a[i - 1] !== "")
      .join("\n"),
  );
  return 0;
}

/** Recent sessions for this folder, so the user can pick an id for /secateurs:map <id>. */
function cmdList(cwd: string): number {
  const dir = findProjectDir(cwd);
  const files = dir ? listSessionFiles(dir).slice(0, 15) : [];
  if (!files.length) {
    out("No sessions found for this folder.");
    return 0;
  }
  for (const f of files) out(`${f.id}  ${new Date(f.mtimeMs).toISOString().slice(0, 16).replace("T", " ")}  ${Math.round(f.size / 1024)} KB`);
  return 0;
}

/**
 * Open the map in the default browser.
 * SECURITY: fixed programs, argument array (no shell), path we generated ourselves.
 */
function openFile(path: string): void {
  const [cmd, args] =
    process.platform === "win32" ? ["explorer.exe", [path]] : process.platform === "darwin" ? ["open", [path]] : ["xdg-open", [path]];
  try {
    spawn(cmd, args as string[], { detached: true, stdio: "ignore", shell: false }).on("error", () => {}).unref();
  } catch {
    /* no browser available — the path is printed anyway */
  }
}

// ----------------------------------------------------------------------------------------
// Hooks
// ----------------------------------------------------------------------------------------

interface HookInput {
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  source?: string;
  prompt?: string;
}

/** Read hook JSON from stdin, capped at 1 MB so a huge payload can't exhaust memory. */
async function readStdin(): Promise<HookInput> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > 1_000_000) break;
    chunks.push(c as Buffer);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  return parsed && typeof parsed === "object" ? (parsed as HookInput) : {};
}

/** Dispatch a hook. ALWAYS returns 0: a Secateurs failure must never block Claude Code. */
async function cmdHook(event: string): Promise<number> {
  try {
    const input = await readStdin();
    const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd();
    if (event === "session-start") hookSessionStart(input, cwd);
    else if (event === "pre-compact") hookPreCompact(input, cwd);
    else if (event === "user-prompt") await hookUserPrompt(input, cwd);
  } catch {
    /* fail open, silently */
  }
  return 0;
}

/**
 * SessionStart: inject a pending, signed handoff once — only on a fresh start or /clear,
 * never on resume/compact (where the old context is still present).
 */
function hookSessionStart(input: HookInput, cwd: string): void {
  if (input.source !== "startup" && input.source !== "clear") return;
  const body = readVerified(handoffPath(cwd), { purpose: "handoff", cwd });
  if (!body) return;
  out(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: body } }));
}

/** PreCompact: print signed pruning instructions; Claude Code uses stdout as summary guidance. */
function hookPreCompact(input: HookInput, cwd: string): void {
  if (!input.session_id || !isUuid(input.session_id)) return;
  const body = readVerified(steerPath(input.session_id), { purpose: "steer", cwd, sessionId: input.session_id });
  if (body) out(body);
}

/**
 * UserPromptSubmit (opt-in via SECATEURS_NUDGE=true): one fast Jev call; if the new prompt
 * looks like a tangent, show the USER a one-line warning. Nothing is added to Claude's
 * context and the prompt is never blocked.
 */
async function hookUserPrompt(input: HookInput, cwd: string): Promise<void> {
  const cfg: Config = loadConfig();
  if (!cfg.nudge || !cfg.jevEnabled || typeof input.prompt !== "string" || !input.transcript_path) return;
  const path = confinedTranscript(input.transcript_path);
  if (!path) return;
  const session: Session = parseTranscriptFile(path, input.session_id ?? "live", { redactPaths: cfg.redactPaths });
  if (session.turns.length < 2) return; // need an established goal first
  const { redact } = await import("./redact.ts");
  const candidate = { n: session.turns.length + 1, uuid: "live", timestamp: "", prompt: redact(input.prompt, { redactPaths: cfg.redactPaths }), cwd, gitBranch: "", files: [], tools: [], contextTokens: 0 };
  const s2: Session = { ...session, turns: [...session.turns, candidate] };
  const goal = sessionGoal(s2);
  const answers = await createJevClient(cfg).decide(buildState(s2, s2.turns.length - 1, goal), QUESTIONS, { sessionId: session.id, timeoutMs: 1500 });
  const v = fromJev(candidate, answers, computeSignals(candidate, session.turns.at(-1), words(goal), new Set()));
  if (!isDrift(v, cfg.threshold)) return;
  const what = v.relation === "new_task" ? "a new task" : "a tangent";
  out(JSON.stringify({ systemMessage: `✂ Secateurs: this looks like ${what} from "${goal.slice(0, 80)}". Consider /branch or a new session; /secateurs:map shows the full picture.` }));
}

/** SECURITY: only read a hook-provided transcript path if it really is under ~/.claude/projects. */
function confinedTranscript(p: string): string | undefined {
  try {
    const real = realpathSync(p);
    return real.startsWith(realpathSync(projectsDir()) + sep) && real.endsWith(".jsonl") ? real : undefined;
  } catch {
    return undefined;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: Error) => {
    // Errors here come from map/snip/list (hooks never throw). Message only, no stack/env.
    process.stderr.write(`secateurs: ${e.message}\n`);
    process.exit(1);
  },
);
