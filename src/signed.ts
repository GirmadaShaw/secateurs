/**
 * signed.ts — tamper-evident files for content that hooks inject into Claude's context.
 *
 * What: HMAC-SHA256-signed JSON envelopes with a purpose, the working directory,
 *       the session, and an expiry.
 * Why:  /secateurs:snip prepares text (a "clean context" handoff, or compaction
 *       instructions) that a hook later injects into a session. Anything that a hook
 *       injects into Claude's context is a prompt-injection target: without
 *       authentication, any process able to drop a file into our data folder could
 *       plant instructions into the user's next session. With a per-install secret
 *       key, a hook only injects envelopes Secateurs itself created — for this
 *       folder, recently, and only once.
 * How it helps: snip.ts writes with `writeSigned`; the hooks read with `readVerified`
 *       and simply ignore anything that fails verification.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { dataDir } from "./paths.ts";
import { writePrivate } from "./store.ts";

/** What a hook may inject, and the context it is valid for. Every field is covered by the MAC. */
export interface Envelope {
  purpose: "handoff" | "steer";
  cwd: string;
  sessionId?: string;
  expiresAt: number;
  body: string;
}

/** Signed envelopes expire after 24h: a stale handoff must not surprise the user next week. */
export const TTL_MS = 24 * 60 * 60 * 1000;

/** Per-install secret, generated on first use, owner-only. Deleted by /secateurs:sweep. */
function key(): Buffer {
  const p = join(dataDir(), "hmac.key");
  if (!existsSync(p)) writePrivate(p, randomBytes(32).toString("hex"));
  return Buffer.from(readFileSync(p, "utf8").trim(), "hex");
}

/** Normalise a cwd so the same folder compares equal across path spellings. */
export function normCwd(cwd: string): string {
  const r = resolve(cwd);
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/** HMAC over the envelope's fields in a fixed order, so the signature is stable. */
function mac(e: Envelope): string {
  // Canonical field order → stable signature.
  const canon = JSON.stringify([e.purpose, normCwd(e.cwd), e.sessionId ?? "", e.expiresAt, e.body]);
  return createHmac("sha256", key()).update(canon).digest("hex");
}

/** Sign and write an envelope that expires after `ttlMs` (default 24h). */
export function writeSigned(file: string, e: Omit<Envelope, "expiresAt">, ttlMs = TTL_MS): void {
  const env: Envelope = { ...e, expiresAt: Date.now() + ttlMs };
  writePrivate(file, JSON.stringify({ ...env, mac: mac(env) }));
}

/**
 * Read an envelope and verify it. Returns the body, or undefined if anything is off.
 * SECURITY checks: valid JSON shape, constant-time MAC compare, matching purpose,
 * matching cwd (and session if given), not expired. The file is deleted after a
 * successful read (one-shot) and also when it's invalid (so junk can't accumulate).
 */
export function readVerified(file: string, want: { purpose: Envelope["purpose"]; cwd: string; sessionId?: string }): string | undefined {
  if (!existsSync(file)) return undefined;
  let ok: string | undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Envelope & { mac?: string };
    const env: Envelope = { purpose: raw.purpose, cwd: String(raw.cwd), sessionId: raw.sessionId, expiresAt: Number(raw.expiresAt), body: String(raw.body) };
    const expected = Buffer.from(mac(env), "hex");
    const given = Buffer.from(typeof raw.mac === "string" ? raw.mac : "", "hex");
    const macOk = given.length === expected.length && timingSafeEqual(given, expected);
    const ctxOk =
      env.purpose === want.purpose &&
      normCwd(env.cwd) === normCwd(want.cwd) &&
      (!want.sessionId || !env.sessionId || env.sessionId === want.sessionId) &&
      env.expiresAt > Date.now();
    if (macOk && ctxOk) ok = env.body;
  } catch {
    ok = undefined;
  }
  rmSync(file, { force: true });
  return ok;
}
