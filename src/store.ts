/**
 * store.ts — every write Secateurs makes goes through here.
 *
 * What: private atomic file writes, the content-free audit log, retention cleanup,
 *       and the full wipe used by /secateurs:sweep.
 * Why:  Secateurs writes derived data (maps, cache, signed handoffs) that contains
 *       redacted prompts. Funnelling writes through one module guarantees:
 *         - files are owner-only (0o600) and written atomically (no half-written map
 *           or handoff is ever read by a hook),
 *         - nothing is written outside ${CLAUDE_PLUGIN_DATA},
 *         - old data expires, and the user can erase everything with one command.
 * How it helps: other modules call writePrivate()/audit() and never touch fs write APIs.
 */
import { appendFileSync, existsSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve, sep } from "node:path";
import { dataDir } from "./paths.ts";

/**
 * Atomically write a file readable only by the current user.
 * SECURITY: refuses any target outside the data dir, so a bug elsewhere can't turn
 * Secateurs into an arbitrary-file writer (and it can never touch a transcript).
 */
export function writePrivate(file: string, content: string | Buffer): void {
  const root = resolve(dataDir()) + sep;
  const target = resolve(file);
  if (!target.startsWith(root)) throw new Error("Secateurs only writes inside its own data folder.");
  const tmp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, target); // atomic on the same filesystem
}

/**
 * Append one line to the audit log for every request sent to Jev.
 * SECURITY/PRIVACY: records WHEN and HOW MUCH was sent (hash, token estimate, model) but
 * never WHAT — so the log itself can't leak transcript content.
 */
export function audit(entry: { session: string; payloadSha256: string; inputTokens: number; model: string; cached: boolean }): void {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
  appendFileSync(join(dataDir(), "audit.log"), line, { mode: 0o600 });
}

/**
 * Delete maps/cache older than `days`. Called on each `map` run.
 * Why: mirrors Claude Code's own 30-day transcript retention so Secateurs never keeps
 * derived copies of a session longer than the session itself exists.
 */
export function enforceRetention(days: number): number {
  const cutoff = Date.now() - days * 86_400_000;
  let removed = 0;
  for (const sub of ["maps", "cache"]) {
    const dir = join(dataDir(), sub);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      try {
        if (statSync(p).mtimeMs < cutoff) {
          rmSync(p, { force: true });
          removed++;
        }
      } catch {
        /* raced with another run — ignore */
      }
    }
  }
  return removed;
}

/**
 * Erase everything Secateurs has stored: maps, cache, audit log, pending
 * handoff/steer files and the HMAC key. The user's `.env` is kept (it's their config).
 */
export function sweepAll(): string[] {
  const root = dataDir();
  const removed: string[] = [];
  for (const name of ["maps", "cache", "steer", "handoff", "audit.log", "hmac.key"]) {
    const p = join(root, name);
    if (existsSync(p)) {
      rmSync(p, { recursive: true, force: true });
      removed.push(name);
    }
  }
  return removed;
}
