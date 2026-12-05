// Offline heuristic: catches pure-conversation tangents without flagging normal follow-ups.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sandbox, TranscriptBuilder } from "./helpers.ts";
import { parseTranscript } from "../src/transcript.ts";
import { judgeSession, sessionGoal } from "../src/judge.ts";
import { buildTree } from "../src/tree.ts";
import { loadConfig } from "../src/env.ts";
import { heuristicDrift, words } from "../src/signals.ts";

const { cwd } = sandbox();

async function mapOf(build: (b: TranscriptBuilder) => void) {
  const b = new TranscriptBuilder(cwd);
  build(b);
  const s = parseTranscript(b.text(), b.sessionId);
  const cfg = loadConfig();
  const { verdicts } = await judgeSession(s, cfg);
  return buildTree(s, verdicts, cfg.threshold, sessionGoal(s));
}

test("chat-only tangents with no files and no cue words are caught", async () => {
  const tree = await mapOf((b) => {
    b.turn("Do a /deep-research on agent circuit breakers. Tell me what papers to read to understand and examine this topic.");
    b.turn("Look at the doc on the circuitbreaker in the reports folder", "reports/circuit-breaker-gaps.md");
    b.turn("okay tell me who is the president of tokyo"); // #3 tangent
    b.turn("Okay, now tell me what's happening with the riemann hypothesis. Did rsa 2048 really break?");
    b.turn("give me the context about the hypothesis");
    b.turn("now do /deep-research on google deepmind and how people get hired there");
  });
  assert.ok(!tree.turns[1]!.branch, "#2 (circuitbreaker doc) stays on the trunk");
  for (const n of [3, 4, 5, 6]) assert.ok(tree.turns[n - 1]!.branch, `#${n} is in a drift branch`);
});

test("ordinary follow-ups in a coding session stay on the trunk", async () => {
  const tree = await mapOf((b) => {
    b.turn("Add pagination to the users API endpoint", "src/api/users.ts");
    b.turn("Run the tests again", "test/users.test.ts");
    b.turn("okay now fix the failing test");
    b.turn("yes do it");
    b.turn("Handle the empty page case for the users endpoint", "src/api/users.ts");
    b.turn("commit and push the changes");
  });
  assert.equal(tree.branches.length, 0, `unexpected branches: ${tree.branches.map((x) => x.label).join(" | ")}`);
});

test("slash-command names and request verbs don't count as shared topic", () => {
  assert.deepEqual([...words("now do /deep-research on google deepmind")].sort(), ["deepmind", "google"]);
  assert.ok(!words("tell me who is the president").has("tell"));
  assert.ok(words("see /src/app.ts").has("src"), "paths are not slash commands");
});

test("the score reaches the bar exactly when a topic shift has no shared words", () => {
  const base = { goalOverlap: 0, fileOverlap: 1, branchChanged: false, cwdChanged: false, isCorrection: false, tangentCue: false, softCue: false };
  assert.equal(heuristicDrift({ ...base, topicShift: false }), 0.45);
  assert.equal(heuristicDrift({ ...base, topicShift: true }), 0.7);
});

test("a single prompt can be pruned by its id; the goal prompt can't", async () => {
  const { findTarget, compactInstructions } = await import("../src/snip.ts");
  const tree = await mapOf((b) => {
    b.turn("Add pagination to the users API endpoint", "src/api/users.ts");
    b.turn("what's the weather like in lisbon this weekend");
    b.turn("Handle the empty page case for the users endpoint", "src/api/users.ts");
  });
  const t = findTarget(tree, "p2");
  assert.equal(t.start, 2);
  assert.equal(t.end, 2);
  assert.equal(t.recommended, "compact", "a mid-session prompt is pruned via compaction");
  assert.match(compactInstructions(tree, [t]), /Prompts #2, starting with "what's the weather/);
  assert.equal(findTarget(tree, "p3").recommended, "rewind", "the last prompt can simply be rewound");
  assert.throws(() => findTarget(tree, "p1"), /session goal/);
  assert.throws(() => findTarget(tree, "p99"), /No prompt #99/);
  assert.throws(() => findTarget(tree, "x1; rm -rf"), /branch id like/);
});

test("a detour that drifts again becomes a sub-branch; returning to its topic rejoins it", async () => {
  const tree = await mapOf((b) => {
    b.turn("Add pagination to the users API endpoint", "src/api/users.ts");
    b.turn("unrelated: plan a weekend trip to lisbon portugal"); // #2 b1
    b.turn("which lisbon neighbourhoods have the best food"); // #3 b1
    b.turn("by the way explain how sourdough starter fermentation works"); // #4 b2 ⊂ b1
    b.turn("book lisbon hotels near alfama"); // #5 back in b1
    b.turn("Handle the empty page case for the users endpoint", "src/api/users.ts"); // trunk
  });
  const [b1, b2] = tree.branches;
  assert.equal(tree.branches.length, 2);
  assert.equal(b1!.parent, undefined);
  assert.deepEqual([b1!.start, b1!.end, b1!.forkFrom], [2, 5, 1]);
  assert.deepEqual(b1!.own, [2, 3, 5]);
  assert.equal(b2!.parent, "b1");
  assert.equal(b2!.depth, 2);
  assert.equal(b2!.forkFrom, 3, "drifted from the last b1 prompt before it");
  assert.deepEqual(b2!.own, [4]);
  assert.ok(!tree.turns[5]!.branch, "#6 is back on the trunk");
  assert.equal(tree.totals.driftTokens, b1!.contextTokens, "a sub-branch isn't counted twice");
});
