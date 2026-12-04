/**
 * signals.ts — cheap, fully-local drift signals.
 *
 * What: per-turn structural evidence of drift — word overlap with the session goal,
 *       overlap of touched files with the trunk so far, git-branch / folder switches,
 *       and "correction" phrasing.
 * Why:  two jobs.
 *       1. Fallback detector when Jev is disabled (no key or no consent) so the plugin
 *          is useful with zero network access.
 *       2. Context shown next to Jev's verdict on the map, so users can see WHY a
 *          prompt was flagged.
 * How it helps: judge.ts turns these into pseudo-verdicts with an honest
 *       "heuristic, low confidence" label.
 */
import type { Turn } from "./transcript.ts";

export interface Signals {
  /** 0..1 lexical overlap between this prompt and the goal (goal + recent trunk prompts). */
  goalOverlap: number;
  /** 0..1 overlap between files touched now and files touched on the trunk so far. 1 if none touched. */
  fileOverlap: number;
  branchChanged: boolean;
  cwdChanged: boolean;
  /** "no, that's wrong", "revert", "go back" — corrections stay on the trunk, they are not drift. */
  isCorrection: boolean;
  /** "ok, now…", "also", "unrelated", "quick question" — classic tangent openers. */
  tangentCue: boolean;
}

const STOP = new Set(
  "a an the and or but if then else to of in on for with at by from is are was were be been it this that these those i you we they me my our your can could should would will just please also now ok okay so do does did make use using get add fix need want lets let s like how what why when where which there here into out up about all any some more most very".split(
    " ",
  ),
);

const CORRECTION = /\b(no[,.! ]|nope|wrong|that'?s not|revert|undo|go back|roll ?back|didn'?t work|doesn'?t work|still (?:failing|broken|not)|try again|instead)\b/i;
const TANGENT = /\b(unrelated|side ?note|quick question|by the way|btw|random(?:ly)?|off[- ]topic|different (?:thing|topic|question)|also,? can you|separately|new task|another thing)\b/i;

/** Lower-cased content words (stop-words and very short tokens removed). */
export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/\[redacted\]/g, " ")
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/** Overlap coefficient |A∩B| / min(|A|,|B|). Why not Jaccard: prompts are short and goals long. */
export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}

/**
 * Compute signals for turn `i` given the goal words and the trunk built so far.
 * Why trunk (not all previous turns): once a branch is cut away, its files/words must not
 * make later tangents look "on topic".
 */
export function computeSignals(turn: Turn, prev: Turn | undefined, goalWords: Set<string>, trunkFiles: Set<string>): Signals {
  const files = new Set(turn.files);
  return {
    goalOverlap: overlap(words(turn.prompt), goalWords),
    fileOverlap: files.size === 0 || trunkFiles.size === 0 ? 1 : overlap(files, trunkFiles),
    branchChanged: !!prev && !!turn.gitBranch && !!prev.gitBranch && turn.gitBranch !== prev.gitBranch,
    cwdChanged: !!prev && turn.cwd !== prev.cwd,
    isCorrection: CORRECTION.test(turn.prompt),
    tangentCue: TANGENT.test(turn.prompt),
  };
}

/**
 * Minimum heuristic drift score that opens a branch.
 * Why 0.7: low word overlap + new files alone score 0.65 and stay BELOW the bar, because
 * normal sessions move on to new files all the time. Crossing it takes an explicit cue
 * ("unrelated", "btw") or a git-branch/folder switch on top of that.
 */
export const HEURISTIC_BAR = 0.7;

/**
 * Heuristic drift probability in 0..1 from signals alone.
 * NOTE: deliberately conservative — it's the no-Jev fallback, and a false "drift" flag
 * costs the user trust, while a missed one only costs tokens.
 */
export function heuristicDrift(s: Signals): number {
  if (s.isCorrection) return 0.05;
  let p = 0.15;
  if (s.goalOverlap < 0.1) p += 0.3;
  else if (s.goalOverlap < 0.25) p += 0.15;
  if (s.fileOverlap < 0.2) p += 0.2;
  if (s.tangentCue) p += 0.3;
  if (s.branchChanged) p += 0.15;
  if (s.cwdChanged) p += 0.2;
  return Math.min(0.95, p);
}
