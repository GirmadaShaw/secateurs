/**
 * tree.ts — turns per-prompt verdicts into a trunk with drift branches.
 *
 * What: segmentation (which prompts form one detour, and which detours drifted off
 *       other detours), plus the numbers that make pruning worth it: tokens each
 *       branch occupies and how many tokens it has been re-read so far.
 * Why:  this is the "show" step. A user doesn't care that prompt #14 scored 0.81;
 *       they care that "prompts #14–#17, the CSS rabbit-hole, are eating 9k tokens
 *       per request". The tree is that answer, and each branch carries a stable id
 *       (b1, b2, …) that /secateurs:snip uses to prune it.
 * How it helps: render.ts draws this structure and snip.ts acts on it; neither has to
 *       know anything about Jev or heuristics.
 */
import { ON_GOAL, type Relation, type Verdict } from "./judge.ts";
import { HEURISTIC_BAR, overlap, topicWords, vocab } from "./signals.ts";
import type { Compaction, Fork, Session, Turn } from "./transcript.ts";

/** The three supported ways to prune; see snip.ts for what each does. */
export type SnipRoute = "rewind" | "compact" | "handoff";

/** One detour. Ids are b1, b2, … in order of appearance, so they stay stable when the map is rebuilt. */
export interface Branch {
  id: string;
  /** Parent branch id; undefined when the branch leaves the trunk. */
  parent?: string;
  /** 1 = drifted off the trunk, 2 = drifted off a branch, … (capped at MAX_DEPTH). */
  depth: number;
  /** The last prompt on the parent line before this branch: where the context drifted from. */
  forkFrom: number;
  /** Prompts that belong to this branch itself (not to its sub-branches). */
  own: number[];
  /** First and last turn numbers (inclusive), sub-branches included. `start` is the prompt that caused the drift. */
  start: number;
  end: number;
  triggerPrompt: string;
  kind: "tangent" | "new_task";
  label: string;
  confidence: number;
  source: "jev" | "heuristic";
  /** Tokens this branch occupies in context. */
  contextTokens: number;
  /** Tokens re-sent so far because later prompts carried this branch along (approx.). */
  rereadTokens: number;
  /** Best pruning route for this branch's position. */
  recommended: SnipRoute;
}

/** Everything the map and snip need, saved as JSON next to the map so snip can run later without re-detecting. */
export interface DriftTree {
  sessionId: string;
  title?: string;
  goal: string;
  generatedAt: string;
  detector: "jev" | "heuristic" | "mixed";
  turns: Array<Pick<Turn, "n" | "prompt" | "files" | "contextTokens" | "timestamp"> & { relation: Relation; drift: number; branch?: string }>;
  branches: Branch[];
  compactions: Compaction[];
  forks: Fork[];
  totals: { turns: number; contextTokens: number; driftTokens: number; driftShare: number; rereadTokens: number };
}

/**
 * Is this verdict a drift?
 * Why two paths: Jev's choice label with enough confidence, OR its independent yes/no
 * drift probability being high. Either alone is enough; requiring both would miss
 * real tangents when the two questions disagree slightly.
 * NOTE: heuristic verdicts use the fixed HEURISTIC_BAR because their scale isn't calibrated.
 */
export function isDrift(v: Verdict, threshold: number): boolean {
  if (v.relation === "correction") return false; // corrections are the user steering BACK to the goal
  if (v.source === "heuristic") return v.drift >= HEURISTIC_BAR;
  return ((v.relation === "tangent" || v.relation === "new_task") && v.confidence >= threshold) || v.drift >= 0.75;
}

/**
 * Should an open branch absorb this prompt?
 * Yes if it drifts itself, or if it follows up the previous (branch) prompt and is not
 * confidently back on the goal. This keeps "and make it blue too" inside the CSS detour.
 */
function staysInBranch(v: Verdict, threshold: number): boolean {
  if (isDrift(v, threshold)) return true;
  const confidentlyOnGoal = ON_GOAL.has(v.relation) && v.confidence >= threshold && v.drift < 0.5;
  return v.followsPrev >= 0.7 && !confidentlyOnGoal;
}

/** Deepest nesting drawn. Hops past this become siblings at the deepest level. */
export const MAX_DEPTH = 3;

/**
 * Build the drift tree for a parsed session and its verdicts.
 *
 * Detours nest: while inside a branch, a prompt that drifts AGAIN (it neither follows the
 * previous prompt nor shares a topic word with the branch it is in) opens a sub-branch of
 * it. A prompt that picks up an outer branch's topic returns to that branch. Leaving the
 * detour entirely (a prompt back on the goal) closes the whole stack.
 */
export function buildTree(s: Session, verdicts: Verdict[], threshold: number, goal: string): DriftTree {
  interface Open {
    b: Branch;
    vocab: Set<string>;
    vs: Verdict[];
  }
  const branches: Branch[] = [];
  const opened: Open[] = [];
  let stack: Open[] = [];
  const trunkTurns: number[] = [1];

  const open = (v: Verdict, parent: Open | undefined) => {
    const t = s.turns[v.n - 1]!;
    const parentOwn = parent ? parent.b.own : trunkTurns;
    const b: Branch = {
      id: `b${branches.length + 1}`,
      parent: parent?.b.id,
      depth: parent ? parent.b.depth + 1 : 1,
      forkFrom: [...parentOwn].reverse().find((n) => n < v.n) ?? v.n - 1,
      own: [v.n],
      start: v.n,
      end: v.n,
      triggerPrompt: t.prompt,
      kind: v.relation === "new_task" ? "new_task" : "tangent",
      label: "",
      confidence: 0,
      source: v.source,
      contextTokens: 0,
      rereadTokens: 0,
      recommended: "compact",
    };
    branches.push(b);
    const o: Open = { b, vocab: vocab(t.prompt), vs: [v] };
    opened.push(o);
    stack.push(o);
  };

  verdicts.forEach((v, i) => {
    if (i === 0) return; // the first prompt defines the goal
    const t = s.turns[i]!;
    if (!stack.length) {
      if (isDrift(v, threshold)) open(v, undefined);
      else trunkTurns.push(v.n);
      return;
    }
    if (!staysInBranch(v, threshold)) {
      stack = []; // back on the goal: the whole detour is over
      if (isDrift(v, threshold)) open(v, undefined);
      else trunkTurns.push(v.n);
      return;
    }
    const topic = topicWords(t.prompt);
    let home: Open | undefined;
    if (v.followsPrev >= 0.7) home = stack.at(-1);
    else home = [...stack].reverse().find((o) => overlap(topic, o.vocab) > 0);
    if (home) {
      stack = stack.slice(0, stack.indexOf(home) + 1);
      home.b.own.push(v.n);
      home.vs.push(v);
      vocab(t.prompt).forEach((w) => home!.vocab.add(w));
    } else if (isDrift(v, threshold) && topic.size >= 2) {
      // Drifted again, away from the branch it was in.
      while (stack.length >= MAX_DEPTH) stack.pop();
      open(v, stack.at(-1));
    } else {
      const top = stack.at(-1)!;
      top.b.own.push(v.n);
      top.vs.push(v);
    }
  });

  // Spans include sub-branches; children are created after their parents, so walk backwards.
  for (const o of [...opened].reverse()) {
    const b = o.b;
    const kids = branches.filter((x) => x.parent === b.id);
    b.end = Math.max(b.end, ...b.own, ...kids.map((k) => k.end));
    const turns = s.turns.slice(b.start - 1, b.end);
    const conf = o.vs.reduce((a, v) => a + Math.max(v.confidence, v.drift), 0) / o.vs.length;
    b.confidence = Math.round(conf * 100) / 100;
    b.source = o.vs.every((v) => v.source === "jev") ? "jev" : "heuristic";
    b.label = labelFor(s.turns[b.start - 1]!, turns);
    b.contextTokens = turns.reduce((a, t) => a + t.contextTokens, 0);
    b.rereadTokens = b.contextTokens * laterRequests(s, b.end);
  }

  // Recommend the least-lossy route for each branch (see snip.ts for what each does).
  const last = s.turns.length;
  for (const b of branches) {
    b.recommended = b.end === last ? "rewind" : b.kind === "new_task" ? "handoff" : "compact";
  }

  const branchOf = new Map<number, string>();
  for (const b of branches) for (const n of b.own) branchOf.set(n, b.id);
  const top = branches.filter((b) => !b.parent); // sub-branches sit inside their parent's span
  const contextTokens = s.turns.reduce((a, t) => a + t.contextTokens, 0);
  const driftTokens = top.reduce((a, b) => a + b.contextTokens, 0);
  const sources = new Set(verdicts.slice(1).map((v) => v.source));

  return {
    sessionId: s.id,
    title: s.title,
    goal,
    generatedAt: new Date().toISOString(),
    detector: sources.size > 1 ? "mixed" : sources.has("jev") ? "jev" : "heuristic",
    turns: s.turns.map((t, i) => ({
      n: t.n,
      prompt: t.prompt,
      files: t.files,
      contextTokens: t.contextTokens,
      timestamp: t.timestamp,
      relation: verdicts[i]?.relation ?? "continues",
      drift: Math.round((verdicts[i]?.drift ?? 0) * 100) / 100,
      branch: branchOf.get(t.n),
    })),
    branches,
    compactions: s.compactions,
    forks: s.forks,
    totals: {
      turns: s.turns.length,
      contextTokens,
      driftTokens,
      driftShare: contextTokens ? Math.round((driftTokens / contextTokens) * 1000) / 1000 : 0,
      rereadTokens: top.reduce((a, b) => a + b.rereadTokens, 0),
    },
  };
}

/**
 * How many later prompts re-sent a branch that ended at turn `end`.
 * A compaction after the branch stops the count (the branch was summarised away then).
 */
function laterRequests(s: Session, end: number): number {
  const stop = s.compactions.find((c) => c.beforeTurn > end)?.beforeTurn ?? s.turns.length + 1;
  return Math.max(0, stop - end - 1);
}

/**
 * Deterministic label: Jev returns decisions, not prose, so we label a branch with its
 * trigger prompt's opening words plus the files it touched most.
 */
function labelFor(trigger: Turn, turns: Turn[]): string {
  const words = trigger.prompt.replace(/\s+/g, " ").trim();
  const head = words.length > 80 ? words.slice(0, 80) + "…" : words;
  const counts = new Map<string, number>();
  for (const t of turns) for (const f of t.files) if (f.split("/").pop()) counts.set(f, (counts.get(f) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f]) => f.split("/").pop());
  return top.length ? `${head} [${top.join(", ")}]` : head;
}
