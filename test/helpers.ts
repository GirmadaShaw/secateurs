/**
 * Test helpers: an isolated sandbox per test file and a tiny transcript builder.
 *
 * Why a sandbox: tests must never read the developer's real ~/.claude sessions, their
 * real .env (which may hold a live Jev key), or write into their real data folder.
 * Every path-affecting env var is pointed at a fresh temp directory.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function sandbox(): { root: string; projects: string; data: string; cwd: string } {
  const root = mkdtempSync(join(tmpdir(), "secateurs-test-"));
  const claude = join(root, "claude");
  const projects = join(claude, "projects");
  const data = join(root, "data");
  const pluginRoot = join(root, "plugin");
  const cwd = join(root, "work", "myproj");
  for (const d of [projects, data, pluginRoot, cwd]) mkdirSync(d, { recursive: true });
  process.env.CLAUDE_CONFIG_DIR = claude;
  process.env.CLAUDE_PLUGIN_DATA = data;
  process.env.CLAUDE_PLUGIN_ROOT = pluginRoot;
  for (const k of Object.keys(process.env)) if (k.startsWith("SECATEURS_") || k === "TYPESAFE_API_KEY") delete process.env[k];
  return { root, projects, data, cwd };
}

/** Builds JSONL records with a proper uuid/parentUuid chain. */
export class TranscriptBuilder {
  lines: string[] = [];
  last: string | null = null;
  cwd: string;
  sessionId: string;
  constructor(cwd: string, sessionId: string = randomUUID()) {
    this.cwd = cwd;
    this.sessionId = sessionId;
  }

  private push(rec: Record<string, unknown>, parent: string | null = this.last): string {
    const uuid = randomUUID();
    this.lines.push(JSON.stringify({ parentUuid: parent, isSidechain: false, uuid, timestamp: new Date().toISOString(), cwd: this.cwd, sessionId: this.sessionId, gitBranch: "main", ...rec }));
    this.last = uuid;
    return uuid;
  }

  title(t: string) {
    this.lines.push(JSON.stringify({ type: "ai-title", aiTitle: t, sessionId: this.sessionId }));
    return this;
  }

  /** A real user prompt followed by an assistant tool call on `file`, its result and a reply. */
  turn(prompt: string, file?: string, parent: string | null = this.last): string {
    const u = this.push({ type: "user", message: { role: "user", content: prompt } }, parent);
    if (file) {
      const id = randomUUID();
      this.push({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Edit", input: { file_path: join(this.cwd, file) } }] } });
      this.push({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok ".repeat(200) }] } });
    }
    this.push({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Done. ".repeat(50) }] } });
    return u;
  }

  raw(rec: Record<string, unknown>, parent: string | null = this.last) {
    return this.push(rec, parent);
  }

  /** Write into <projects>/<encoded cwd>/<id>.jsonl and return the path. */
  write(projects: string): string {
    const dir = join(projects, this.cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${this.sessionId}.jsonl`);
    writeFileSync(path, this.lines.join("\n") + "\n");
    return path;
  }

  text() {
    return this.lines.join("\n");
  }
}

/** A fake fetch that answers like Jev, choosing by keywords in candidate_prompt. */
export function fakeJev(calls: Array<{ url: string; init: RequestInit }> = []) {
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const body = JSON.parse(String(init.body));
    const p: string = body.state.candidate_prompt.toLowerCase();
    const tangent = /logo|weather|poem|css colou?r|recipe|blue/.test(p);
    const follow = /also|too|and make/.test(p);
    return new Response(
      JSON.stringify({
        model: body.model,
        answers: {
          relation: { type: "choice", choice: tangent ? "tangent" : "continues", confidence: 0.9, probabilities: { continues: tangent ? 0.05 : 0.9, subtask: 0.03, correction: 0.01, tangent: tangent ? 0.9 : 0.05, new_task: 0.01 } },
          drifts: { type: "noul", noul: tangent ? 0.92 : 0.08 },
          follows_previous: { type: "noul", noul: follow ? 0.9 : 0.1 },
        },
        usage: { input_tokens: 300, output_tokens: 10 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as unknown as typeof fetch;
  return f;
}

/** Point the data folder at a fresh temp dir (empty cache) for one test. */
export function freshData(): string {
  const d = mkdtempSync(join(tmpdir(), "secateurs-data-"));
  process.env.CLAUDE_PLUGIN_DATA = d;
  return d;
}

/** Run fn with Jev env vars set, always restoring them afterwards. */
export async function withJevEnv<T>(key: string, send: string, fn: () => Promise<T> | T): Promise<T> {
  process.env.TYPESAFE_API_KEY = key;
  process.env.SECATEURS_SEND_TO_JEV = send;
  try {
    return await fn();
  } finally {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.SECATEURS_SEND_TO_JEV;
  }
}
