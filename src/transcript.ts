/**
 * transcript.ts — turns a raw Claude Code JSONL transcript into "turns".
 *
 * What: a WHITELIST parser. A turn = one real user prompt + everything Claude did in
 *       response (tool calls, tool results, replies) until the next real prompt.
 * Why:  drift is a property of what the USER asked for, so the unit of analysis is
 *       the user prompt. We also need, per turn: which files were touched (a cheap
 *       drift signal), how much context the turn occupies (its token cost), and
 *       where the user rewound or compacted.
 *
 *       NOTE: Anthropic documents the transcript format as internal and subject to
 *       change between versions. So we read ONLY the few fields we need
 *       (type, uuid, parentUuid, message, cwd, gitBranch, isMeta, isSidechain,
 *       isCompactSummary, aiTitle/customTitle, leafUuid, compactMetadata) and ignore
 *       everything else. An unknown new record type can't break us.
 *
 * How it helps: judge.ts, tree.ts, render.ts and snip.ts all work on the clean
 *       `Session` produced here. Text is redacted here, once, so no later module can
 *       accidentally leak a secret.
 *
 * SECURITY: the file is opened read-only. No code path in Secateurs writes to a transcript.
 */
import { readFileSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { redact, type RedactOptions } from "./redact.ts";

export interface Turn {
  /** 1-based position among real prompts on the active conversation path. */
  n: number;
  uuid: string;
  timestamp: string;
  /** The user's prompt, redacted. */
  prompt: string;
  cwd: string;
  gitBranch: string;
  /** Project-relative files Claude read/edited/wrote while answering this prompt. */
  files: string[];
  /** Tool names used in this turn (Bash, Edit, WebSearch...). */
  tools: string[];
  /**
   * Approximate tokens this turn occupies in the context window (all text of the turn / 4).
   * Why: this is what a drifted turn costs on EVERY later request until it is pruned.
   */
  contextTokens: number;
}

/** Where Claude Code compacted the context; shown on the map and stops the re-read count. */
export interface Compaction {
  /** The compaction happened just before this turn number. */
  beforeTurn: number;
  preTokens?: number;
  postTokens?: number;
}

/** A prompt the user rewound away from: not part of the conversation, but recorded so the map is honest. */
export interface Fork {
  /** User rewound to just before this turn and took a different path. */
  atTurn: number;
  /** Redacted prompts that were abandoned by the rewind. */
  abandoned: string[];
}

/** A parsed, redacted session: the only input every later module works on. */
export interface Session {
  id: string;
  title?: string;
  cwd: string;
  turns: Turn[];
  compactions: Compaction[];
  forks: Fork[];
}

interface Rec {
  type?: string;
  subtype?: string;
  uuid?: string;
  parentUuid?: string | null;
  logicalParentUuid?: string | null;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  message?: { role?: string; content?: unknown };
  aiTitle?: string;
  customTitle?: string;
  leafUuid?: string;
  compactMetadata?: { preTokens?: number; postTokens?: number };
}

interface Block {
  type?: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
  content?: unknown;
}

/**
 * Wrappers Claude Code puts around non-prompt "user" records (slash command echoes,
 * local command output, injected reminders, background notifications). These are not
 * things the user asked for, so they must not count as turns.
 */
const SYNTHETIC_PREFIXES = [
  "<command-name>",
  "<command-message>",
  "<local-command",
  "<system-reminder>",
  "<task-notification>",
  "<bash-input>",
  "<bash-stdout>",
  "Caveat: The messages below were generated",
  "[Request interrupted",
];

/** Read + parse a transcript file. Tolerates a partially-written last line (live sessions). */
export function parseTranscriptFile(path: string, id: string, opts: RedactOptions = {}): Session {
  return parseTranscript(readFileSync(path, { encoding: "utf8", flag: "r" }), id, opts);
}

/** Parse transcript text (exported separately so tests can feed fixtures directly). */
export function parseTranscript(text: string, id: string, opts: RedactOptions = {}): Session {
  const recs: Rec[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      recs.push(JSON.parse(line) as Rec);
    } catch {
      /* partial/garbled line — skip rather than fail the whole map */
    }
  }

  let title: string | undefined;
  let leaf: string | undefined;
  const byUuid = new Map<string, Rec>();
  const children = new Map<string, string[]>();
  let lastUuid: string | undefined;
  for (const r of recs) {
    if (r.type === "custom-title" && r.customTitle) title = r.customTitle; // user's name wins
    else if (r.type === "ai-title" && r.aiTitle && !title) title = r.aiTitle;
    if (r.type === "last-prompt" && r.leafUuid) leaf = r.leafUuid;
    if (!r.uuid || r.isSidechain) continue; // subagent records live in their own world
    byUuid.set(r.uuid, r);
    const parent = r.parentUuid ?? r.logicalParentUuid;
    if (parent) children.set(parent, [...(children.get(parent) ?? []), r.uuid]);
    lastUuid = r.uuid;
  }

  // --- Active path -------------------------------------------------------------------
  // Why: /rewind leaves abandoned branches in the same file. The conversation Claude
  // actually "remembers" is the chain from the newest leaf back to the root. We walk it
  // backwards via parentUuid (or logicalParentUuid across a compaction boundary).
  // NOTE: the newest record is used as the leaf; `last-prompt.leafUuid` is only a hint
  // because it can point at an older prompt than the records written after it.
  const activeLeaf = lastUuid ?? (leaf && byUuid.has(leaf) ? leaf : undefined);
  const chain: Rec[] = [];
  const seen = new Set<string>();
  for (let u = activeLeaf; u && byUuid.has(u) && !seen.has(u); ) {
    seen.add(u);
    const r = byUuid.get(u)!;
    chain.push(r);
    u = (r.parentUuid ?? r.logicalParentUuid) || undefined;
  }
  chain.reverse();

  // --- Group the active chain into turns ---------------------------------------------
  const turns: Turn[] = [];
  const compactions: Compaction[] = [];
  let cur: (Turn & { chars: number; fileSet: Set<string>; toolSet: Set<string> }) | undefined;
  let cwd = "";
  const flush = () => {
    if (!cur) return;
    const { chars, fileSet, toolSet, ...t } = cur;
    turns.push({ ...t, files: [...fileSet], tools: [...toolSet], contextTokens: Math.round(chars / 4) });
    cur = undefined;
  };

  for (const r of chain) {
    if (r.cwd) cwd = r.cwd;
    if (r.type === "system" && r.subtype === "compact_boundary") {
      compactions.push({
        beforeTurn: turns.length + (cur ? 1 : 0) + 1,
        preTokens: r.compactMetadata?.preTokens,
        postTokens: r.compactMetadata?.postTokens,
      });
      continue;
    }
    const promptText = realPromptText(r);
    if (promptText !== undefined) {
      flush();
      cur = {
        n: turns.length + 1,
        uuid: r.uuid!,
        timestamp: r.timestamp ?? "",
        prompt: redact(promptText, opts),
        cwd: r.cwd ?? cwd,
        gitBranch: r.gitBranch ?? "",
        files: [],
        tools: [],
        contextTokens: 0,
        chars: promptText.length,
        fileSet: new Set(),
        toolSet: new Set(),
      };
      continue;
    }
    if (!cur) continue; // records before the first prompt (session setup) carry no intent
    cur.chars += contentLength(r.message?.content);
    if (r.type === "assistant" && Array.isArray(r.message?.content)) {
      for (const b of r.message!.content as Block[]) {
        if (b?.type !== "tool_use" || !b.name) continue;
        cur.toolSet.add(b.name);
        const f = toolFile(b.input);
        if (f) cur.fileSet.add(redact(relativize(f, cur.cwd), opts));
      }
    }
  }
  flush();

  // --- Forks (rewinds) ----------------------------------------------------------------
  // A rewind shows up as a record with 2+ children where the abandoned child is a real
  // user prompt. Parallel tool calls also create multi-child records, but their children
  // are tool records, not prompts — so they're correctly ignored here.
  const turnByUuid = new Map(turns.map((t) => [t.uuid, t]));
  const forks: Fork[] = [];
  for (const [parent, kids] of children) {
    if (kids.length < 2 || !seen.has(parent)) continue;
    const activeKid = kids.find((k) => seen.has(k));
    const abandoned = kids
      .filter((k) => !seen.has(k))
      .map((k) => byUuid.get(k))
      .map((r) => (r ? realPromptText(r) : undefined))
      .filter((t): t is string => t !== undefined)
      .map((t) => redact(t, opts));
    if (!abandoned.length) continue;
    const at = activeKid ? turnByUuid.get(activeKid)?.n : undefined;
    forks.push({ atTurn: at ?? turns.length + 1, abandoned });
  }
  forks.sort((a, b) => a.atTurn - b.atTurn);

  return { id, title: title ? redact(title, opts) : undefined, cwd: redact(cwd, opts), turns, compactions, forks };
}

/**
 * Returns the prompt text if this record is something the user actually typed, else undefined.
 * Excludes: meta/injected records, compaction summaries, tool results, slash-command echoes.
 */
export function realPromptText(r: Rec): string | undefined {
  if (r.type !== "user" || r.isMeta || r.isSidechain || r.isCompactSummary) return undefined;
  const c = r.message?.content;
  let text: string;
  if (typeof c === "string") text = c;
  else if (Array.isArray(c)) {
    const blocks = c as Block[];
    if (!blocks.some((b) => b?.type === "text")) return undefined; // tool_result-only = not a prompt
    text = blocks
      .filter((b) => b?.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("\n");
  } else return undefined;
  const t = text.trim();
  if (!t || SYNTHETIC_PREFIXES.some((p) => t.startsWith(p))) return undefined;
  return t;
}

/** Character length of any message content shape (string, blocks, nested tool results). */
function contentLength(c: unknown): number {
  if (typeof c === "string") return c.length;
  if (Array.isArray(c)) return c.reduce((n: number, b) => n + contentLength(b), 0);
  if (c && typeof c === "object") {
    const b = c as Block;
    if (typeof b.text === "string") return b.text.length;
    if (b.input) return JSON.stringify(b.input).length;
    if (b.content !== undefined) return contentLength(b.content);
  }
  return 0;
}

/** The file a tool call targeted, from the common input field names. */
function toolFile(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  for (const k of ["file_path", "notebook_path", "path"]) {
    const v = input[k];
    if (typeof v === "string" && v.length < 1024) return v;
  }
  return undefined;
}

/**
 * Make a path project-relative.
 * SECURITY/PRIVACY: absolute paths reveal usernames and folder layout; relative paths
 * are all the drift detector needs and are what we send to Jev.
 */
function relativize(p: string, cwd: string): string {
  if (!cwd || !isAbsolute(p)) return p.replace(/\\/g, "/");
  const rel = relative(cwd, p).replace(/\\/g, "/");
  return rel.startsWith("..") ? `…/${p.replace(/\\/g, "/").split("/").slice(-2).join("/")}` : rel;
}
