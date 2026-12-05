/**
 * judge.ts — decides, for every prompt, whether it drifted from the session's goal.
 *
 * What: builds one small, redacted question set per prompt and asks Jev; or, when
 *       Jev is disabled, derives the same verdict shape from local signals.
 * Why:  this is the "detect" step of detect → show → prune. Each verdict answers:
 *         - relation: continues / subtask / correction / tangent / new_task
 *         - drift:    probability the prompt moves work away from the goal
 *         - followsPrev: probability it directly follows up the previous prompt
 *       `followsPrev` is what lets a branch span several prompts: a follow-up to a
 *       tangent is still part of that tangent, even if it isn't a tangent on its own.
 *
 *       Verdicts are independent per prompt (they compare against the goal and the
 *       previous few prompts, not against earlier verdicts), so all Jev calls can run
 *       in parallel. Segmentation into branches happens afterwards, locally, in tree.ts.
 *
 * PRIVACY: the payload contains only redacted user prompts (truncated) and relative
 *       file paths. Never tool output, file contents or Claude's replies.
 */
import type { Config } from "./env.ts";
import { type Answers, type JevClient, type Question, MAX_STATE_TOKENS, estimateTokens } from "./jev.ts";
import { computeSignals, HEURISTIC_BAR, heuristicDrift, overlap, type Signals, topicWords, vocab, words } from "./signals.ts";
import type { Session, Turn } from "./transcript.ts";

/** How a prompt relates to the goal. Mirrors the criteria of the `relation` question below. */
export type Relation = "continues" | "subtask" | "correction" | "tangent" | "new_task";
/** Relations that keep work on the goal; anything else can be drift. */
export const ON_GOAL: ReadonlySet<Relation> = new Set(["continues", "subtask", "correction"]);

/** The detector's judgement for one prompt. Same shape from Jev and the offline heuristic, so tree.ts needn't care which. */
export interface Verdict {
  n: number;
  relation: Relation;
  /** Confidence in `relation`, 0..1. */
  confidence: number;
  /** Probability this prompt moves work away from the goal, 0..1. */
  drift: number;
  /** Probability this prompt directly follows up the previous one, 0..1. */
  followsPrev: number;
  source: "jev" | "heuristic";
  signals: Signals;
}

/**
 * The questions sent to Jev for every prompt.
 * Why these three: `relation` gives an interpretable label for the map; `drifts` is a
 * second, independent read on the same question (robustness); `follows_previous` lets
 * multi-prompt detours be grouped into one branch.
 */
export const QUESTIONS: Record<string, Question> = {
  relation: {
    type: "choice",
    instructions:
      "Classify how candidate_prompt relates to session_goal in a coding-assistant session. Use previous_prompts for local context.",
    criteria: {
      continues: "Directly continues the work toward session_goal.",
      subtask: "A necessary sub-step of session_goal (setup, debugging, tests, a fix it depends on).",
      correction: "The user correcting, rejecting or redirecting the assistant's last attempt at session_goal.",
      tangent: "A detour unrelated or only loosely related to session_goal that does not advance it.",
      new_task: "A different task entirely; it would belong in a separate session.",
    },
  },
  drifts: {
    type: "noul",
    instructions: "Does candidate_prompt move the work away from session_goal?",
    criteria: { true: "It pulls the session off its goal.", false: "It keeps the session on its goal." },
  },
  follows_previous: {
    type: "noul",
    instructions: "Is candidate_prompt a direct follow-up to the last item in previous_prompts (same topic/thread)?",
  },
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

/** The session goal: user-set or AI title, plus the first prompt. */
export function sessionGoal(s: Session): string {
  const first = s.turns[0]?.prompt ?? "";
  return clip([s.title, first].filter(Boolean).join(" — "), 800);
}

/**
 * Build the redacted, size-bounded `state` Jev sees for turn index `i`.
 * Why bounded: keeps every call far below Jev's 32k-tokens-per-question limit and keeps
 * cost predictable (~a few hundred tokens per prompt).
 */
export function buildState(s: Session, i: number, goal: string): Record<string, unknown> {
  const t = s.turns[i]!;
  const prev = s.turns.slice(Math.max(0, i - 3), i).map((p) => clip(p.prompt, 400));
  const earlierFiles = [...new Set(s.turns.slice(0, i).flatMap((p) => p.files))].slice(-20);
  const state = {
    session_goal: goal,
    previous_prompts: prev,
    candidate_prompt: clip(t.prompt, 1500),
    candidate_files: t.files.slice(0, 20),
    earlier_files: earlierFiles,
  };
  // Belt and braces: if a pathological prompt still makes this large, shrink it.
  if (estimateTokens(JSON.stringify(state)) > MAX_STATE_TOKENS) state.candidate_prompt = clip(t.prompt, 400);
  return state;
}

/** Injection points for tests and progress output. */
export interface JudgeOptions {
  client?: JevClient;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Judge every turn. Uses Jev when `cfg.jevEnabled` and a client is given; otherwise heuristics.
 * If an individual Jev call fails, that turn falls back to the heuristic verdict so one
 * network hiccup can't break the whole map.
 */
export async function judgeSession(s: Session, cfg: Config, opts: JudgeOptions = {}): Promise<{ verdicts: Verdict[]; jevErrors: number }> {
  const goal = sessionGoal(s);
  const goalWords = vocab(goal);
  const heur = heuristicVerdicts(s, goalWords);
  if (!cfg.jevEnabled || !opts.client || s.turns.length === 0) return { verdicts: heur, jevErrors: 0 };

  const verdicts: Verdict[] = [...heur];
  let jevErrors = 0;
  let done = 0;
  let next = 1; // turn 0 defines the goal; it is the trunk by definition
  const worker = async () => {
    while (next < s.turns.length) {
      const i = next++;
      try {
        const answers = await opts.client!.decide(buildState(s, i, goal), QUESTIONS, { sessionId: s.id });
        verdicts[i] = fromJev(s.turns[i]!, answers, heur[i]!.signals);
      } catch {
        jevErrors++;
      }
      opts.onProgress?.(++done, s.turns.length - 1);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return { verdicts, jevErrors };
}

/** Convert Jev's typed answers into a Verdict. */
export function fromJev(t: Turn, a: Answers, signals: Signals): Verdict {
  const rel = a.relation;
  const drift = a.drifts;
  const fol = a.follows_previous;
  return {
    n: t.n,
    relation: rel?.type === "choice" ? (rel.choice as Relation) : "continues",
    confidence: rel?.type === "choice" ? rel.confidence : 0,
    drift: drift?.type === "noul" ? drift.noul : 0,
    followsPrev: fol?.type === "noul" ? fol.noul : 0,
    source: "jev",
    signals,
  };
}

/**
 * Local, offline verdicts. The trunk's file set grows only from non-drifting turns so a
 * tangent's files don't make the next tangent look on-topic.
 */
export function heuristicVerdicts(s: Session, goalWords: Set<string>): Verdict[] {
  const trunkFiles = new Set<string>();
  // Everything said on the trunk so far. Why the whole trunk, not just the goal: a long
  // session legitimately widens its vocabulary, and a prompt only counts as a topic shift
  // when it shares nothing with any of it.
  const trunkWords = new Set(goalWords);
  const out: Verdict[] = [];
  s.turns.forEach((t, i) => {
    const prev = s.turns[i - 1];
    const recent = new Set([...goalWords, ...s.turns.slice(Math.max(0, i - 2), i).flatMap((p) => [...words(p.prompt)])]);
    const sig = computeSignals(t, prev, i === 0 ? words(t.prompt) : recent, trunkFiles);
    sig.goalOverlap = overlap(words(t.prompt), goalWords);
    const topic = topicWords(t.prompt);
    const touchesTrunkFiles = t.files.length > 0 && sig.fileOverlap >= 0.2 && trunkFiles.size > 0;
    sig.topicShift = i > 0 && topic.size >= 2 && overlap(topic, trunkWords) === 0 && !touchesTrunkFiles;
    const drift = i === 0 ? 0 : heuristicDrift(sig);
    const followsPrev = prev ? (overlap(words(t.prompt), words(prev.prompt)) >= 0.3 ? 0.8 : 0.2) : 0;
    const relation: Relation = sig.isCorrection ? "correction" : drift >= HEURISTIC_BAR ? "tangent" : "continues";
    if (drift < HEURISTIC_BAR) {
      t.files.forEach((f) => trunkFiles.add(f));
      vocab(t.prompt).forEach((w) => trunkWords.add(w));
    }
    out.push({ n: t.n, relation, confidence: relation === "tangent" ? drift : 1 - drift, drift, followsPrev, source: "heuristic", signals: sig });
  });
  return out;
}

/**
 * The exact payloads that WOULD be sent to Jev, without sending anything.
 * Why: `/secateurs:map --preview` lets the user audit egress before opting in.
 */
export function previewPayloads(s: Session, model: string, limit = 3): string[] {
  const goal = sessionGoal(s);
  const out: string[] = [];
  for (let i = 1; i < Math.min(s.turns.length, limit + 1); i++) {
    out.push(JSON.stringify({ model, state: buildState(s, i, goal), questions: Object.keys(QUESTIONS) }, null, 2));
  }
  return out;
}
