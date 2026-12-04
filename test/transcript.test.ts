// Parser tests: make sure only real prompts become turns and rewinds/compactions are seen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sandbox, TranscriptBuilder } from "./helpers.ts";
import { parseTranscript } from "../src/transcript.ts";

const { cwd } = sandbox();

test("linear session: real prompts become turns, tool results don't", () => {
  const b = new TranscriptBuilder(cwd).title("Fix login bug");
  b.turn("Fix the login bug in auth.ts", "src/auth.ts");
  b.turn("Now add a test for it", "test/auth.test.ts");
  const s = parseTranscript(b.text(), b.sessionId);
  assert.equal(s.title, "Fix login bug");
  assert.equal(s.turns.length, 2);
  assert.deepEqual(s.turns[0]!.files, ["src/auth.ts"]);
  assert.ok(s.turns[0]!.contextTokens > 100, "turn token estimate includes tool output");
});

test("synthetic user records (slash commands, reminders, meta) are not prompts", () => {
  const b = new TranscriptBuilder(cwd);
  b.turn("Real prompt one");
  b.raw({ type: "user", message: { role: "user", content: "<command-name>/clear</command-name>" } });
  b.raw({ type: "user", isMeta: true, message: { role: "user", content: "Skill expansion text" } });
  b.raw({ type: "user", message: { role: "user", content: "<system-reminder>x</system-reminder>" } });
  b.turn("Real prompt two");
  assert.equal(parseTranscript(b.text(), b.sessionId).turns.length, 2);
});

test("rewind: abandoned prompt is recorded as a fork, not as a turn", () => {
  const b = new TranscriptBuilder(cwd);
  b.turn("Build the parser");
  const forkParent = b.last;
  b.turn("Try approach A"); // abandoned
  b.turn("Try approach B", undefined, forkParent); // user rewound and went another way
  const s = parseTranscript(b.text(), b.sessionId);
  assert.deepEqual(s.turns.map((t) => t.prompt), ["Build the parser", "Try approach B"]);
  assert.equal(s.forks.length, 1);
  assert.deepEqual(s.forks[0]!.abandoned, ["Try approach A"]);
});

test("parallel tool calls (multi-child records) are not mistaken for rewinds", () => {
  const b = new TranscriptBuilder(cwd);
  b.turn("Read two files");
  const p = b.raw({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "1", name: "Read", input: { file_path: "a" } }] } });
  b.raw({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "a" }] } }, p);
  b.raw({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "2", content: "b" }] } }, p);
  b.turn("Next");
  assert.equal(parseTranscript(b.text(), b.sessionId).forks.length, 0);
});

test("compaction boundary is followed via logicalParentUuid and recorded", () => {
  const b = new TranscriptBuilder(cwd);
  b.turn("First");
  const before = b.last;
  b.raw({ type: "system", subtype: "compact_boundary", logicalParentUuid: before, compactMetadata: { preTokens: 100000, postTokens: 20000 } }, null);
  b.raw({ type: "user", isCompactSummary: true, message: { role: "user", content: "Summary of earlier conversation" } });
  b.turn("Second");
  const s = parseTranscript(b.text(), b.sessionId);
  assert.deepEqual(s.turns.map((t) => t.prompt), ["First", "Second"]);
  assert.equal(s.compactions.length, 1);
  assert.equal(s.compactions[0]!.beforeTurn, 2);
});

test("sidechain (subagent) records and a truncated last line are ignored", () => {
  const b = new TranscriptBuilder(cwd);
  b.turn("Main prompt");
  b.raw({ type: "user", isSidechain: true, message: { role: "user", content: "subagent prompt" } });
  const text = b.text() + '\n{"type":"user","message":{"content":"half wri';
  const s = parseTranscript(text, b.sessionId);
  assert.deepEqual(s.turns.map((t) => t.prompt), ["Main prompt"]);
});
