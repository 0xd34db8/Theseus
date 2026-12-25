import test from "node:test";
import assert from "node:assert/strict";
import {
  createCodeHistory,
  pushCodeHistory,
  undoCodeHistory,
  redoCodeHistory,
} from "@/lib/codeHistory";

test("codeHistory coalesces rapid single-character edits and respects forceNew", () => {
  let stack = createCodeHistory("", 0, 0, 1000);
  stack = pushCodeHistory(stack, "a", 1, 1, { now: 1050 });
  stack = pushCodeHistory(stack, "ab", 2, 2, { now: 1120 });
  stack = pushCodeHistory(stack, "abc", 3, 3, { now: 1180 });

  // First typed char starts a new entry; rapid following chars coalesce into it
  assert.equal(stack.entries.length, 2);
  assert.equal(stack.entries[1].text, "abc");

  // forceNew starts a distinct snapshot even within the coalesce window
  stack = pushCodeHistory(stack, "  abc", 5, 5, { forceNew: true, now: 1200 });
  assert.equal(stack.entries.length, 3);

  // Undo steps back cleanly inside code history only
  const u1 = undoCodeHistory(stack);
  assert.equal(u1.entry?.text, "abc");
  const u2 = undoCodeHistory(u1.history);
  assert.equal(u2.entry?.text, "");
  // At bottom boundary, undo returns null
  const u3 = undoCodeHistory(u2.history);
  assert.equal(u3.entry, null);
});

test("codeHistory clears redo tail on new edit and supports redo", () => {
  let stack = createCodeHistory("one", 3, 3, 0);
  stack = pushCodeHistory(stack, "one\ntwo", 7, 7, { now: 1000 });
  stack = pushCodeHistory(stack, "one\ntwo\nthree", 13, 13, { now: 2000 });

  const undone = undoCodeHistory(stack);
  assert.equal(undone.entry?.text, "one\ntwo");

  const redone = redoCodeHistory(undone.history);
  assert.equal(redone.entry?.text, "one\ntwo\nthree");
  assert.equal(redoCodeHistory(redone.history).entry, null);

  // Pushing a new edit while undone discards the previous redo branch
  const branched = pushCodeHistory(undone.history, "one\nTWO", 7, 7, {
    forceNew: true,
    now: 3000,
  });
  assert.equal(redoCodeHistory(branched).entry, null);
  assert.equal(undoCodeHistory(branched).entry?.text, "one\ntwo");
});
