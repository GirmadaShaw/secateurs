// Detection + segmentation tests with a mocked Jev and with the offline heuristic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeJev, freshData, sandbox, TranscriptBuilder, withJevEnv } from "./helpers.ts";
import { parseTranscript } from "../src/transcript.ts";
import { judgeSession, sessionGoal } from "../src/judge.ts";
import { buildTree } from "../src/tree.ts";
import { createJevClient } from "../src/jev.ts";
import { loadConfig } from "../src/env.ts";

const { cwd } = sandbox();

function driftySession() {
  const b = new TranscriptBuilder(cwd).title("Add pagination to the users API");
  b.turn("Add pagination to the users API endpoint", "src/api/users.ts");
  b.turn("Write tests for the pagination", "test/users.test.ts");
  b.turn("Unrelated: design a logo for my band", "logo.svg"); // tangent starts (#3)
  b.turn("Also make it blue too", "logo.svg"); // follow-up stays in branch (#4)
  b.turn("Back to pagination: handle the empty page case", "src/api/users.ts"); // rejoins
  b.turn("Run the tests again", "test/users.test.ts");
  return parseTranscript(b.text(), b.sessionId);
}

test("Jev verdicts open a branch at the trigger prompt and keep follow-ups in it", () =>
  withJevEnv("ts_test_key_123", "true", async () => {
    freshData();
    const cfg = loadConfig();
    const s = driftySession();
    const { verdicts, jevErrors } = await judgeSession(s, cfg, { client: createJevClient(cfg, fakeJev()) });
    assert.equal(jevErrors, 0);
    const tree = buildTree(s, verdicts, cfg.threshold, sessionGoal(s));
    assert.equal(tree.detector, "jev");
    assert.equal(tree.branches.length, 1);
    const b = tree.branches[0]!;
    assert.equal(b.start, 3);
    assert.equal(b.end, 4);
    assert.match(b.triggerPrompt, /logo/);
    assert.equal(b.recommended, "compact", "a mid-session branch is best pruned via compaction");
    assert.ok(b.rereadTokens > 0, "later prompts re-read the branch");
  }));

test("re-mapping hits the cache: no second network call", () =>
  withJevEnv("ts_test_key_123", "true", async () => {
    freshData();
    const cfg = loadConfig();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = createJevClient(cfg, fakeJev(calls));
    const s = driftySession();
    await judgeSession(s, cfg, { client });
    const first = calls.length;
    await judgeSession(s, cfg, { client });
    assert.equal(calls.length, first);
  }));

test("without consent the heuristic runs offline and still finds the obvious tangent", async () => {
  const cfg = loadConfig();
  assert.equal(cfg.jevEnabled, false);
  const s = driftySession();
  const { verdicts } = await judgeSession(s, cfg);
  const tree = buildTree(s, verdicts, cfg.threshold, sessionGoal(s));
  assert.equal(tree.detector, "heuristic");
  assert.ok(tree.branches.some((b) => b.start === 3), "logo tangent detected");
  assert.ok(!tree.turns.find((t) => t.n === 5)!.branch, "rejoining prompt is back on the trunk");
});

test("a failing Jev call falls back to the heuristic for that prompt only", () =>
  withJevEnv("ts_test_key_123", "true", async () => {
    freshData();
    const cfg = loadConfig();
    const ok = fakeJev();
    let n = 0;
    const flaky = (async (u: string, i: RequestInit) => (++n === 2 ? new Response("bad", { status: 400 }) : ok(u, i))) as unknown as typeof fetch;
    const { verdicts, jevErrors } = await judgeSession(driftySession(), cfg, { client: createJevClient(cfg, flaky), concurrency: 1 });
    assert.equal(jevErrors, 1);
    assert.equal(verdicts.filter((v) => v.source === "heuristic").length, 2); // turn 1 + the failed one
  }));
