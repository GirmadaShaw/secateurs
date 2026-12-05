/**
 * signals.ts — cheap, fully-local drift signals.
 *
 * What: per-turn evidence of drift: word overlap with the goal, a topic shift away from
 *       everything said on the trunk, files outside the trunk, git-branch / folder
 *       switches, tangent cues ("btw") and corrections ("no, revert that").
 * Why:  two jobs.
 *       1. Fallback detector when Jev is disabled (no key or no consent) so the plugin
 *          is useful with zero network access.
 *       2. Context shown next to Jev's verdict on the map, so users can see WHY a
 *          prompt was flagged.
 * How it helps: judge.ts turns these into pseudo-verdicts with an honest
 *       "heuristic, low confidence" label.
 */
import type { Turn } from "./transcript.ts";

/** Cheap per-prompt evidence. Also shown on the map so users can see why a prompt was flagged. */
export interface Signals {
  /** 0..1 lexical overlap between this prompt and the goal (goal + recent trunk prompts). */
  goalOverlap: number;
  /** 0..1 overlap between files touched now and files touched on the trunk so far. 1 if none touched. */
  fileOverlap: number;
  branchChanged: boolean;
  cwdChanged: boolean;
  /** "no, that's wrong", "revert", "go back" — corrections stay on the trunk, they are not drift. */
  isCorrection: boolean;
  /** "unrelated", "quick question", "by the way" — explicit tangent openers. */
  tangentCue: boolean;
  /** "okay, now tell me…" — a weak opener: common in tangents, but also in normal follow-ups. */
  softCue: boolean;
  /**
   * The prompt brings in ≥2 topic words and shares none with the goal or with anything said
   * on the trunk so far, and touches no trunk files. Set by judge.ts, which owns the trunk.
   */
  topicShift: boolean;
}

/** Words that carry no topic. Shared stop-words must not make two prompts look related. */
const STOP = new Set(
  (
    "a an the and or but if then else to of in on for with at by from is are was were be been it this that these those i you we they me my our your can could should would will just please also now ok okay so do does did make use using get add fix need want lets let s like how what why when where which there here into out up about all any some more most very " +
    // Request verbs and filler. Why: "tell me…" opens on-topic and off-topic prompts alike,
    // so sharing it with the goal must not count as being on topic.
    "tell give show see look find know sure think help explain who whom whose whats what's thats that's its it's happening really actually thing things something anything everything way doing done going go got say said yes yeah them their him her his she him one also maybe kind sort bit lot much many okay alright cool great thanks thank"
  ).split(" "),
);

/**
 * Everyday coding words. They carry no topic of their own ("run the tests", "fix the build"),
 * so they never make a prompt look like a topic shift.
 */
const GENERIC = new Set(
  "test testing run running rerun build builds error errors bug bugs code file files function functions commit push pr branch change changes update updates issue issues work working works again continue next step steps output result results check line lines version same new old first last try start stop".split(
    " ",
  ),
);

/** The user pushing back on the last answer: that is steering back to the goal, never drift. */
const CORRECTION = /\b(no[,.! ]|nope|wrong|that'?s not|revert|undo|go back|roll ?back|didn'?t work|doesn'?t work|still (?:failing|broken|not)|try again|instead)\b/i;
/** Phrases people use when they knowingly change subject. */
const TANGENT = /\b(unrelated|side ?note|quick question|by the way|btw|random(?:ly)?|off[- ]topic|different (?:thing|topic|question)|also,? can you|separately|new task|another thing)\b/i;
/** "okay, now tell me…": common at the start of tangents but also of normal follow-ups, so it only nudges the score. */
const SOFT = /^\s*(?:ok(?:ay)?|alright|cool|great|thanks|now)\b[\s,.!]*(?:now\b[\s,]*)?(?:tell me|what|who|whats|what's|explain|do\b|give me)/i;
/** A slash command like `/deep-research` names a tool, not a topic. Paths (`/src/x`) are kept. */
const SLASH_CMD = /(^|\s)\/[a-z][\w:-]*(?=[\s.,;!?]|$)/gi;

/** Fold a simple plural ("breakers" → "breaker", "tests" → "test"); leaves "class", "is" alone. */
const singular = (w: string) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Lower-cased content words (stop-words and very short tokens removed, plurals folded). */
export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(SLASH_CMD, " ")
      .replace(/\[redacted\]/g, " ")
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
      .map(singular),
  );
}

/**
 * Vocabulary of a goal or trunk: its words plus each adjacent pair joined, so the goal
 * "circuit breaker" also matches a later "circuitbreaker".
 */
export function vocab(text: string): Set<string> {
  const out = words(text);
  const seq = text.toLowerCase().replace(SLASH_CMD, " ").split(/[^a-z0-9]+/).filter(Boolean).map(singular);
  for (let i = 1; i < seq.length; i++) if (seq[i - 1]!.length > 2 && seq[i]!.length > 2) out.add(seq[i - 1]! + seq[i]!);
  return out;
}

/** Content words that name a topic: no stop-words, no everyday coding words. */
export function topicWords(text: string): Set<string> {
  return new Set([...words(text)].filter((w) => !GENERIC.has(w)));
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
    softCue: SOFT.test(turn.prompt),
    topicShift: false,
  };
}

/**
 * Minimum heuristic drift score that opens a branch.
 * Why 0.7: low word overlap + new files alone score 0.65 and stay BELOW the bar, because
 * normal sessions move on to new files all the time. Crossing it takes an explicit cue
 * ("unrelated", "btw"), a git-branch/folder switch, or a clear topic shift on top of that.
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
  else if (s.softCue) p += 0.15;
  // A pure-conversation tangent ("who is the president of Tokyo?") touches no files and has
  // no cue word; without this it could never reach the bar.
  if (s.topicShift) p += 0.25;
  if (s.branchChanged) p += 0.15;
  if (s.cwdChanged) p += 0.2;
  return Math.min(0.95, Math.round(p * 100) / 100);
}
