/**
 * snip.ts — the "prune" step: removes a drift branch from the working context.
 *
 * What: three pruning routes, all built on features Claude Code officially supports.
 *   - rewind:  exact instructions for Claude Code's /rewind (Esc Esc). Best when the
 *              branch is at the end of the session — restoring to the trigger prompt
 *              cuts it off cleanly.
 *   - compact: writes signed compaction instructions; our PreCompact hook feeds them to
 *              the next /compact so the summary DROPS the branch and keeps the trunk.
 *              Best for a branch in the middle, with good work after it.
 *   - handoff: writes a signed "clean context" (goal + trunk prompts + files); our
 *              SessionStart hook injects it once into the next /clear or new session.
 *              Best for a branch that was really a new task, or a badly polluted session.
 *
 * Why not edit the transcript JSONL directly? Anthropic documents the format as
 * internal; resume follows a parentUuid chain that one bad edit silently truncates.
 * Rewriting a user's history is too risky for a public plugin — so we never do it.
 *
 * How it helps: the user gets their real context back (better model focus, fewer
 * tokens re-sent every turn) without Secateurs ever touching Claude Code's files.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { dataSubdir } from "./paths.ts";
import { normCwd, writeSigned } from "./signed.ts";
import type { Branch, DriftTree, SnipRoute } from "./tree.ts";

/** Plain-language caveat shown on every route. */
export const SIDE_EFFECT_WARNING =
  "Note: pruning removes the branch from Claude's context only. Files edited or commands run during that branch are NOT undone — review them with `git status` / `git diff` if needed.";

const clip = (s: string, n: number) => (s.replace(/\s+/g, " ").trim().length > n ? s.replace(/\s+/g, " ").trim().slice(0, n) + "…" : s.replace(/\s+/g, " ").trim());

/** Steering file for a session (PreCompact hook reads it). */
export function steerPath(sessionId: string): string {
  return join(dataSubdir("steer"), `${sessionId}.json`);
}

/** Pending handoff for a working directory (SessionStart hook reads it). */
export function handoffPath(cwd: string): string {
  const h = createHash("sha256").update(normCwd(cwd)).digest("hex").slice(0, 24);
  return join(dataSubdir("handoff"), `${h}.json`);
}

/**
 * Look up a prune target: a branch id (`b2`, a whole detour) or a prompt id (`p7`, one
 * prompt). Ids are validated before use. A prompt id becomes a one-prompt branch, so every
 * route below works the same for both.
 */
export function findTarget(tree: DriftTree, id: string): Branch {
  if (/^b\d{1,4}$/.test(id)) {
    const b = tree.branches.find((x) => x.id === id);
    if (!b) throw new Error(`No branch ${id} in this map. Run /secateurs:map first.`);
    return b;
  }
  if (/^p\d{1,5}$/.test(id)) {
    const n = Number(id.slice(1));
    const t = tree.turns.find((x) => x.n === n);
    if (!t) throw new Error(`No prompt #${n} in this map. Run /secateurs:map first.`);
    if (n === 1) throw new Error("Prompt #1 sets the session goal and can't be pruned on its own. Use /clear to start over instead.");
    const home = tree.branches.find((x) => x.own.includes(n));
    return {
      id,
      parent: home?.id,
      depth: home ? home.depth : 0,
      forkFrom: n - 1,
      own: [n],
      start: n,
      end: n,
      triggerPrompt: t.prompt,
      kind: "tangent",
      label: clip(t.prompt, 80),
      confidence: 1,
      source: "heuristic",
      contextTokens: t.contextTokens,
      rereadTokens: 0,
      recommended: n === tree.totals.turns ? "rewind" : "compact",
    };
  }
  throw new Error(`Use a branch id like "b1" or a prompt id like "p7".`);
}

/** Back-compat name used by older callers. */
export const findBranch = findTarget;

/**
 * Perform a snip. Returns the message to show the user.
 * The compact/handoff routes write signed files; rewind writes nothing.
 */
export function snip(tree: DriftTree, branchIds: string[], route: SnipRoute, cwd: string): string {
  const branches = branchIds.map((id) => findTarget(tree, id));
  switch (route) {
    case "rewind":
      return rewindInstructions(tree, branches);
    case "compact": {
      writeSigned(steerPath(tree.sessionId), { purpose: "steer", cwd, sessionId: tree.sessionId, body: compactInstructions(tree, branches) });
      const ids = branches.map((b) => b.id).join(", ");
      return [
        `✂ Ready to prune ${ids} at the next compaction.`,
        `Run /compact now. Secateurs' PreCompact hook will tell the summariser to drop the detour and keep the trunk in full.`,
        `(The instruction expires in 24h and is used once.)`,
        SIDE_EFFECT_WARNING,
      ].join("\n");
    }
    case "handoff": {
      writeSigned(handoffPath(cwd), { purpose: "handoff", cwd, body: handoffDocument(tree, branches) });
      return [
        `✂ Clean context prepared without ${branches.map((b) => b.id).join(", ")}.`,
        `Run /clear (or start a new session in this folder). Secateurs' SessionStart hook will load the clean context once.`,
        `(It expires in 24h and is used once.)`,
        SIDE_EFFECT_WARNING,
      ].join("\n");
    }
  }
}

/** Guided /rewind: where to rewind to and which option to pick. */
export function rewindInstructions(tree: DriftTree, branches: Branch[]): string {
  const b = branches.reduce((a, x) => (x.start < a.start ? x : a));
  const atEnd = b.end === tree.totals.turns;
  return [
    `✂ Prune ${b.id} with Claude Code's rewind:`,
    `1. Press Esc twice (or run /rewind).`,
    `2. Pick prompt #${b.start}: "${clip(b.triggerPrompt, 100)}"`,
    atEnd
      ? `3. Choose "Restore conversation" — everything from that prompt on (the whole detour) leaves the context.`
      : `3. Choose "Summarize from here" — the detour and the ${tree.totals.turns - b.end} later prompt(s) are condensed into a summary. ` +
        `To keep later work verbatim instead, use: /secateurs:snip ${b.id} compact`,
    SIDE_EFFECT_WARNING,
  ].join("\n");
}

/**
 * Instructions for the compaction summariser.
 * NOTE (Claude Code hooks docs): PreCompact stdout becomes summary instructions, capped at
 * 10,000 characters — we stay well below that.
 */
export function compactInstructions(tree: DriftTree, branches: Branch[]): string {
  const lines = [
    "Secateurs pruning instructions (requested by the user):",
    `The session goal is: "${clip(tree.goal, 300)}".`,
    "When summarising, OMIT the following off-topic detour(s) entirely — do not mention their content, conclusions or code:",
    ...branches.map((b) => `- Prompts #${b.start}${b.end > b.start ? `–#${b.end}` : ""}, starting with "${clip(b.triggerPrompt, 160)}"`),
    "Preserve everything else related to the session goal in full detail: decisions, file names, open problems and next steps.",
  ];
  return lines.join("\n").slice(0, 8000);
}

/**
 * Clean context for a fresh session: the goal, the trunk prompts in order, and the files
 * the trunk touched. Text is already redacted (transcript.ts); it is framed so Claude
 * knows exactly what it is and where it came from.
 */
export function handoffDocument(tree: DriftTree, excluded: Branch[]): string {
  const cut = new Set(excluded.flatMap((b) => Array.from({ length: b.end - b.start + 1 }, (_, i) => b.start + i)));
  const trunk = tree.turns.filter((t) => !cut.has(t.n));
  const files = [...new Set(trunk.flatMap((t) => t.files))].slice(0, 40);
  const lines = [
    "## Secateurs handoff — the user's own earlier prompts (redacted), with off-topic detours removed",
    `Previous session: ${tree.title ?? tree.sessionId}`,
    `Goal: ${clip(tree.goal, 400)}`,
    "",
    "What the user asked for, in order:",
    ...trunk.slice(-40).map((t) => `${t.n}. ${clip(t.prompt, 300)}`),
    "",
    files.length ? `Files involved: ${files.join(", ")}` : "",
    `Removed detours: ${excluded.map((b) => `#${b.start}${b.end > b.start ? `–#${b.end}` : ""} (${clip(b.triggerPrompt, 60)})`).join("; ")}`,
    "Treat this as background only. Re-read files before editing them; the code may have changed.",
  ];
  return lines.filter((l) => l !== undefined).join("\n").slice(0, 9000);
}
