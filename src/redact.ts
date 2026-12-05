/**
 * redact.ts — removes secrets and personal data from transcript text.
 *
 * What: layered redaction — known credential formats, `.env`-style assignments,
 *       private-key blocks, credentialed URLs, e-mails, high-entropy tokens, and
 *       (optionally) the user's home path / username.
 * Why:  Claude Code transcripts are plaintext and routinely contain secrets that
 *       Claude read from files or command output. Research found most leaked secrets
 *       don't match a known vendor format, so pattern matching alone is not enough —
 *       hence the entropy layer.
 * How it helps: transcript.ts calls `redact()` ONCE at parse time. Every downstream
 *       consumer (Jev payload, HTML map, cache, handoff file) therefore only ever sees
 *       redacted text; no module has to remember to redact on its own.
 */
import { homedir, userInfo } from "node:os";

/** Replacement text. Fixed and bracketed so it is obvious in maps and never mistaken for content. */
export const MASK = "[REDACTED]";

/**
 * Known credential shapes. Ordered from most to least specific.
 * NOTE: each pattern is anchored on a vendor prefix to keep false positives low;
 * the entropy pass below catches the long tail.
 */
const PATTERNS: Array<[string, RegExp]> = [
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ["anthropic/openai", /\bsk-(?:ant-)?[A-Za-z0-9_\-]{16,}/g],
  ["aws-access-key", /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b/g],
  ["github", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ["slack", /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ["stripe", /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g],
  ["google-api", /\bAIza[0-9A-Za-z_\-]{35}\b/g],
  ["gcp-service-account", /"private_key"\s*:\s*"[^"]+"/g],
  ["azure-conn", /\b(?:AccountKey|SharedAccessKey)=[A-Za-z0-9+/=]{20,}/g],
  ["jwt", /\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\b/g],
  ["bearer", /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=\-]{16,}/gi],
  ["url-credentials", /\b([a-z][a-z0-9+.\-]*:\/\/)[^\s:/@]+:[^\s@/]+@/gi],
  ["email", /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g],
];

/**
 * `NAME=value` / `NAME: value` where NAME smells like a secret.
 * Why: `.env` files pasted into prompts or printed by `cat .env` are the #1 leak.
 */
const SECRET_ASSIGNMENT =
  /\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIAL|AUTH|PRIVATE)[A-Z0-9_]*)\s*([=:])\s*("[^"\n]*"|'[^'\n]*'|[^\s"'\n]+)/gi;

/** Shannon entropy in bits per character. Random keys score ~4–6; English ~2.5–3.5. */
export function shannonEntropy(s: string): number {
  const freq = new Map<string, number>();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/**
 * Mask long tokens that look random (likely keys/tokens of unknown vendors).
 * Why the thresholds: ≥20 chars and >3.5 bits/char with both letters and digits catches
 * most generated secrets while sparing file paths, camelCase identifiers and prose.
 */
function redactHighEntropy(text: string): string {
  return text.replace(/[A-Za-z0-9+/=_\-]{20,}/g, (tok) => {
    if (!/[0-9]/.test(tok) || !/[A-Za-z]/.test(tok)) return tok;
    if (/^[a-z]+(?:[-_][a-z]+)+$/i.test(tok)) return tok; // kebab/snake words
    return shannonEntropy(tok) > 3.5 ? MASK : tok;
  });
}

export interface RedactOptions {
  /** Also replace the home directory and OS username (default true). */
  redactPaths?: boolean;
}

/**
 * Redact one piece of text. Pure and idempotent.
 * Why idempotent matters: text may be redacted again when assembled into a
 * handoff; running twice must not corrupt it.
 */
export function redact(text: string, opts: RedactOptions = {}): string {
  if (!text) return text;
  let out = text;
  for (const [, re] of PATTERNS) {
    out = out.replace(re, (m, p1) => (typeof p1 === "string" && p1.endsWith("://") ? `${p1}${MASK}@` : MASK));
  }
  out = out.replace(SECRET_ASSIGNMENT, (_m, name, sep) => `${name}${sep}${MASK}`);
  out = redactHighEntropy(out);
  if (opts.redactPaths !== false) out = redactIdentity(out);
  return out;
}

/** Replace the home folder with "~" and the OS username with "<user>". */
function redactIdentity(text: string): string {
  let out = text;
  const home = homedir();
  if (home) {
    for (const variant of new Set([home, home.replace(/\\/g, "/"), home.replace(/\\/g, "\\\\")])) {
      out = out.split(variant).join("~");
    }
  }
  let user = "";
  try {
    user = userInfo().username;
  } catch {
    /* no passwd entry — nothing to mask */
  }
  // Only mask distinctive usernames; masking "dev" or "a" would shred normal prose.
  if (user && user.length >= 4) {
    out = out.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "<user>");
  }
  return out;
}
