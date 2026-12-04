/**
 * tree.ts — turns per-prompt verdicts into a trunk with drift branches.
 *
 * What: segmentation (which consecutive prompts form one detour), plus the numbers
 *       that make pruning worth it: tokens each branch occupies and how many tokens
 *       it has been re-read so far.
 * Why:  this is the "show" step. A user doesn't care that prompt #14 scored 0.81;
 *       they care that "prompts #14–#17, the CSS rabbit-hole, are eating 9k tokens
 *       per request". The tree is that answer, and each branch carries a stable id
 *       (b1, b2, …) that /secateurs:snip uses to prune it.
 * How it helps: render.ts draws this structure and snip.ts acts on it; neither has to
 *       know anything about Jev or heuristics.
 */
import { ON_GOAL, type Relation, type Verdict } from "./judge.ts";
import { HEURISTIC_BAR } from "./signals.ts";
import type { Compaction, Fork, Session, Turn } from "./transcript.ts";

export type SnipRoute = "rewind" | "compact" | "handoff";

export interface Branch {
  id: string;
  /** First and last turn numbers (inclusive). `start` is the prompt that caused the drift. */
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

/** Build the drift tree for a parsed session and its verdicts. */
export function buildTree(s: Session, verdicts: Verdict[], threshold: number, goal: string): DriftTree {
  const branches: Branch[] = [];
  let open: { start: number; end: number; vs: Verdict[] } | undefined;
  const close = () => {
    if (!open) return;
    const turns = s.turns.slice(open.start - 1, open.end);
    const trigger = turns[0]!;
    const conf = open.vs.reduce((a, v) => a + Math.max(v.confidence, v.drift), 0) / open.vs.length;
    const contextTokens = turns.reduce((a, t) => a + t.contextTokens, 0);
    branches.push({
      id: `b${branches.length + 1}`,
      start: open.start,
      end: open.end,
      triggerPrompt: trigger.prompt,
      kind: open.vs[0]!.relation === "new_task" ? "new_task" : "tangent",
      label: labelFor(trigger, turns),
      confidence: Math.round(conf * 100) / 100,
      source: open.vs.every((v) => v.source === "jev") ? "jev" : "heuristic",
      contextTokens,
      rereadTokens: contextTokens * laterRequests(s, open.end),
      recommended: "compact",
    });
    open = undefined;
  };

  verdicts.forEach((v, i) => {
    if (i === 0) return; // the first prompt defines the goal
    if (open && staysInBranch(v, threshold)) {
      open.end = v.n;
      open.vs.push(v);
    } else {
      close();
      if (isDrift(v, threshold)) open = { start: v.n, end: v.n, vs: [v] };
    }
  });
  close();

  // Recommend the least-lossy route for each branch (see snip.ts for what each does).
  const last = s.turns.length;
  for (const b of branches) {
    b.recommended = b.end === last ? "rewind" : b.kind === "new_task" ? "handoff" : "compact";
  }

  const branchOf = new Map<number, string>();
  for (const b of branches) for (let n = b.start; n <= b.end; n++) branchOf.set(n, b.id);
  const contextTokens = s.turns.reduce((a, t) => a + t.contextTokens, 0);
  const driftTokens = branches.reduce((a, b) => a + b.contextTokens, 0);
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
      rereadTokens: branches.reduce((a, b) => a + b.rereadTokens, 0),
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
