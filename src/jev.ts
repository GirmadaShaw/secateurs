/**
 * jev.ts — the only code in Secateurs that talks to the network.
 *
 * What: a minimal client for TypeSafe's Jev "System One" decision model
 *       (POST https://api.typesafe.ai/v1/systemone). Jev returns typed answers —
 *       a choice with probabilities, or a yes/no probability ("noul") — not prose.
 * Why Jev: deciding "is this prompt a tangent?" is a classification, not a writing
 *       task. A decision model returns calibrated probabilities fast and cheaply
 *       ($0.042 / 1M input tokens), and because it cannot generate text, a prompt
 *       injection hidden in a transcript can at worst skew a label — it can't make
 *       the plugin say or do anything.
 * How it helps: judge.ts asks questions through `decide()`; this module handles the
 *       key, consent gate, host pinning, retries, response validation, caching and
 *       the audit trail so judge.ts stays pure decision logic.
 *
 * NOTE: request/response shapes follow docs.typesafe.ai (System One API):
 *       request  { model, state, questions: { id: { type, instructions, criteria } } }
 *       response { model, answers: { id: { type, choice, probabilities, confidence } | { type:"noul", noul } }, usage }
 *       Limits: 64k tokens per request, 32k per question. 429/529 → retry with backoff.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./env.ts";
import { dataSubdir } from "./paths.ts";
import { audit, writePrivate } from "./store.ts";

/**
 * SECURITY: the endpoint is a constant, not configuration. A tampered .env or env var
 * can't redirect transcript text to another server.
 */
export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";

/** One question sent to Jev: pick one of several criteria, or a yes/no probability ("noul"). */
export type Question =
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "noul"; instructions: string; criteria?: { true: string; false: string } };

/** Jev's typed answer to one question; validated before use (see validateAnswers). */
export type Answer =
  | { type: "choice"; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: "noul"; noul: number };

export type Answers = Record<string, Answer>;

/** Narrow interface so tests can inject a fake fetch and judge.ts never sees keys or HTTP. */
export interface JevClient {
  /** Ask Jev the given questions about `state`. Throws JevError on failure (message already scrubbed). */
  decide(state: unknown, questions: Record<string, Question>, opts?: { sessionId?: string; timeoutMs?: number }): Promise<Answers>;
}

/** Every Jev failure. Its message is scrubbed of the API key before it is created. */
export class JevError extends Error {}

/** Rough token estimate (chars/4). Used to stay under Jev's 32k-per-question limit. */
export function estimateTokens(s: string): number {
  return Math.ceil(s.length / 4);
}

/** Leave headroom below Jev's 32k per-question limit for the question text itself. */
export const MAX_STATE_TOKENS = 24_000;

/**
 * Remove the API key and anything that looks like a bearer token from a message.
 * SECURITY: error messages bubble up to the terminal and to Claude's context; they
 * must never carry the key, even if a server echoes the Authorization header.
 */
export function scrub(message: string, key: string | undefined): string {
  let m = message;
  if (key) m = m.split(key).join("[KEY]");
  return m.replace(/Bearer\s+[A-Za-z0-9._~+/=\-]+/gi, "Bearer [KEY]").slice(0, 500);
}

/**
 * Create a Jev client.
 * Why a factory with injected fetch: tests can supply a fake fetch, so the whole judge
 * pipeline is tested without ever hitting the network or needing a key.
 *
 * SECURITY: the key is captured in this closure only. It is never put on process.env,
 * never logged, never cached and never written to disk by Secateurs.
 */
export function createJevClient(cfg: Config, fetchImpl: typeof fetch = fetch): JevClient {
  return {
    async decide(state, questions, opts = {}) {
      // SECURITY: double consent gate — explicit opt-in AND a key. Checked here (the
      // single egress point) rather than trusting every caller to check.
      const key = cfg.apiKey();
      if (!cfg.sendToJev || !key) throw new JevError("Jev is disabled (set SECATEURS_SEND_TO_JEV=true and TYPESAFE_API_KEY).");

      const body = JSON.stringify({ model: cfg.model, state, questions });
      if (estimateTokens(body) > MAX_STATE_TOKENS + 4_000) throw new JevError("Request too large for Jev; it was not sent.");
      const hash = createHash("sha256").update(body).digest("hex");

      // Cache: same model + state + questions → same answers. Re-mapping a session is free.
      // PRIVACY: the cache file holds only the answers, keyed by hash — never the payload.
      const cacheFile = join(dataSubdir("cache"), `${hash}.json`);
      if (existsSync(cacheFile)) {
        try {
          const cached = validateAnswers(JSON.parse(readFileSync(cacheFile, "utf8")), questions);
          audit({ session: opts.sessionId ?? "-", payloadSha256: hash, inputTokens: 0, model: cfg.model, cached: true });
          return cached;
        } catch {
          /* corrupt cache entry — fall through and re-ask */
        }
      }

      let lastErr = "unknown error";
      for (let attempt = 0; attempt < 4; attempt++) {
        let res: Response;
        try {
          res = await fetchImpl(JEV_ENDPOINT, {
            method: "POST",
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
            body,
            redirect: "error", // SECURITY: never follow a redirect to another host with our payload
            signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
          });
        } catch (e) {
          lastErr = (e as Error).message;
          if (opts.timeoutMs && opts.timeoutMs < 5_000) break; // live hooks: don't retry, fail fast
          await sleep(backoff(attempt));
          continue;
        }
        if (res.ok) {
          const json = (await res.json()) as { answers?: unknown; usage?: { input_tokens?: number } };
          const answers = validateAnswers(json.answers, questions);
          writePrivate(cacheFile, JSON.stringify(answers));
          audit({ session: opts.sessionId ?? "-", payloadSha256: hash, inputTokens: json.usage?.input_tokens ?? estimateTokens(body), model: cfg.model, cached: false });
          return answers;
        }
        const text = await res.text().catch(() => "");
        lastErr = `HTTP ${res.status} ${text}`;
        // NOTE (TypeSafe docs): 429 rate limited, 529 overloaded, 5xx transient → retry.
        if (res.status === 429 || res.status === 529 || res.status >= 500) {
          const ra = Number(res.headers.get("retry-after"));
          await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : backoff(attempt));
          continue;
        }
        break; // 4xx other than 429: our request is wrong; retrying won't help
      }
      throw new JevError(scrub(`Jev request failed: ${lastErr}`, key));
    },
  };
}

/** Exponential backoff with jitter for 429/529, capped at 8s so a slow API can't hang the map. */
function backoff(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8_000) + Math.floor(Math.random() * 250);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

const isProb = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;

/**
 * Strictly validate Jev's answers against the questions we asked.
 * SECURITY: we treat the response as untrusted input. Only the expected answer ids,
 * types, allowed choice values and 0..1 probabilities pass; anything else becomes an
 * error, so a malformed or hostile response can't inject arbitrary data into the map.
 * Accepts both the native keyed-object shape and the gateway array shape.
 */
export function validateAnswers(raw: unknown, questions: Record<string, Question>): Answers {
  let obj: Record<string, unknown> = {};
  if (Array.isArray(raw)) {
    for (const a of raw) if (a && typeof a === "object" && typeof (a as { name?: unknown }).name === "string") obj[(a as { name: string }).name] = a;
  } else if (raw && typeof raw === "object") obj = raw as Record<string, unknown>;
  else throw new JevError("Jev returned no answers.");

  const out: Answers = {};
  for (const [id, q] of Object.entries(questions)) {
    const a = obj[id] as Record<string, unknown> | undefined;
    if (!a) throw new JevError(`Jev answer missing for "${id}".`);
    if (q.type === "noul") {
      const p = a.noul ?? a.probability;
      if (!isProb(p)) throw new JevError(`Bad noul answer for "${id}".`);
      out[id] = { type: "noul", noul: p };
    } else {
      const choice = a.choice;
      if (typeof choice !== "string" || !(choice in q.criteria)) throw new JevError(`Bad choice answer for "${id}".`);
      const probs: Record<string, number> = {};
      const rawProbs = (a.probabilities ?? {}) as Record<string, unknown>;
      for (const opt of Object.keys(q.criteria)) probs[opt] = isProb(rawProbs[opt]) ? (rawProbs[opt] as number) : 0;
      const conf = isProb(a.confidence) ? (a.confidence as number) : (probs[choice] ?? 0);
      out[id] = { type: "choice", choice, confidence: conf, probabilities: probs };
    }
  }
  return out;
}
