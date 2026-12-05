/**
 * paths.ts — where things live on disk, and the guard rails around them.
 *
 * What: resolves the Claude Code transcript folder (~/.claude/projects), the
 *       plugin's private data folder, and individual session files.
 * Why:  Secateurs must READ transcripts to detect drift, but must never wander
 *       outside them (path traversal) or write into them. Centralising every
 *       path decision here means there is exactly one place to audit.
 * How it helps: every other module asks this file for a path instead of
 *       building one, so confinement and validation are applied uniformly.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Claude Code session ids are UUIDs. Anything else is rejected before touching disk. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Root of Claude Code's config folder.
 * Why: Claude Code honours CLAUDE_CONFIG_DIR, so we must too or we'd read the wrong sessions.
 */
export function claudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

/** Folder holding one sub-folder of JSONL transcripts per project. */
export function projectsDir(): string {
  return join(claudeHome(), "projects");
}

/**
 * Secateurs' private data folder (maps, cache, audit log, signed handoff files).
 * Why: CLAUDE_PLUGIN_DATA is set by Claude Code for installed plugins and survives
 * plugin updates; when running outside Claude Code (tests, CLI dev) we fall back to
 * ~/.secateurs so nothing is ever written inside the project folder.
 */
export function dataDir(): string {
  const dir = process.env.CLAUDE_PLUGIN_DATA || join(homedir(), ".secateurs");
  ensurePrivateDir(dir);
  return dir;
}

/** Sub-folder of the data dir, created with owner-only permissions. */
export function dataSubdir(name: "maps" | "cache" | "steer" | "handoff"): string {
  const dir = join(dataDir(), name);
  ensurePrivateDir(dir);
  return dir;
}

/**
 * Create a directory readable only by the current user.
 * SECURITY: maps and handoffs contain (redacted) prompts; 0o700 keeps other local
 * users out on POSIX. Windows ignores the mode, but the folder lives under the
 * user's profile, which is already private by default ACLs.
 */
export function ensurePrivateDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/**
 * The plugin's install folder.
 * Why: Claude Code sets CLAUDE_PLUGIN_ROOT for hooks; when run directly we derive it
 * from this bundle's location (dist/secateurs.mjs → plugin root).
 */
export function pluginRoot(): string {
  if (process.env.CLAUDE_PLUGIN_ROOT) return process.env.CLAUDE_PLUGIN_ROOT;
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..");
}

/**
 * Claude Code's folder name for a working directory: every non-alphanumeric char → "-".
 * NOTE: observed on disk ("C:\Users\me\x" → "C--Users-me-x"). Very long paths are
 * truncated+hashed by Claude Code, which is why findProjectDir() also scans.
 */
export function encodeCwd(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Find the transcript folder for a working directory.
 * Why three strategies: exact encoding is fastest; drive-letter case differs on
 * Windows ("C--" vs "c--"); and long paths are hashed, so as a last resort we peek
 * at the `cwd` recorded inside each folder's newest transcript.
 */
export function findProjectDir(cwd: string): string | undefined {
  const root = projectsDir();
  if (!existsSync(root)) return undefined;
  const want = encodeCwd(cwd);
  const exact = join(root, want);
  if (existsSync(exact)) return exact;
  const dirs = readdirSync(root);
  const ci = dirs.find((d) => d.toLowerCase() === want.toLowerCase());
  if (ci) return join(root, ci);
  const norm = (p: string) => resolve(p).toLowerCase();
  for (const d of dirs) {
    const full = join(root, d);
    const newest = listSessionFiles(full)[0];
    if (newest && readFirstCwd(newest.path) && norm(readFirstCwd(newest.path)!) === norm(cwd)) return full;
  }
  return undefined;
}

/** A transcript on disk; mtime picks "latest", size is shown by `list`. */
export interface SessionFile {
  id: string;
  path: string;
  mtimeMs: number;
  size: number;
}

/** Transcripts in a project folder, newest first. Only `<uuid>.jsonl` files count. */
export function listSessionFiles(projectDir: string): SessionFile[] {
  if (!existsSync(projectDir)) return [];
  return readdirSync(projectDir)
    .filter((f) => f.endsWith(".jsonl") && UUID_RE.test(f.slice(0, -6)))
    .map((f) => {
      const path = join(projectDir, f);
      const st = statSync(path);
      return { id: f.slice(0, -6), path, mtimeMs: st.mtimeMs, size: st.size };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** Read just enough of a transcript to find the first recorded `cwd`. */
function readFirstCwd(file: string): string | undefined {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.subarray(0, n).toString("utf8"));
    return m ? (JSON.parse(`"${m[1]}"`) as string) : undefined;
  } finally {
    closeSync(fd);
  }
}

/** Hooks and skills pass session ids in; only UUIDs may ever become part of a path. */
export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

/**
 * Resolve a session id (or "latest") to a transcript path, confined to ~/.claude/projects.
 *
 * SECURITY: blocks path traversal and symlink escapes. The id must be a UUID, and the
 * real path (symlinks resolved) must sit inside the real projects folder — so a
 * crafted id or a planted symlink can't make Secateurs read arbitrary files.
 */
export function resolveSession(idOrLatest: string, cwd: string): SessionFile {
  const projectDir = findProjectDir(cwd);
  if (idOrLatest === "latest" || idOrLatest === "") {
    if (!projectDir) throw new Error(`No Claude Code sessions found for ${cwd}`);
    const newest = listSessionFiles(projectDir)[0];
    if (!newest) throw new Error(`No Claude Code sessions found for ${cwd}`);
    return confine(newest);
  }
  if (!isUuid(idOrLatest)) throw new Error("Session id must be a UUID (or 'latest').");
  // Look in this project first, then any project (the user may map another repo's session).
  const candidates = [projectDir, ...safeReaddir(projectsDir()).map((d) => join(projectsDir(), d))];
  for (const dir of candidates) {
    if (!dir) continue;
    const path = join(dir, `${idOrLatest}.jsonl`);
    if (existsSync(path)) {
      const st = statSync(path);
      return confine({ id: idOrLatest, path, mtimeMs: st.mtimeMs, size: st.size });
    }
  }
  throw new Error(`Session ${idOrLatest} not found.`);
}

/** A missing or unreadable folder means "no sessions", not a crash. */
function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** SECURITY: final confinement check — the resolved real path must stay under projects/. */
export function confine(file: SessionFile): SessionFile {
  const realRoot = realpathSync(projectsDir());
  const real = realpathSync(file.path);
  if (!(real.startsWith(realRoot + sep))) {
    throw new Error("Refusing to read a transcript outside ~/.claude/projects.");
  }
  return { ...file, path: real };
}
