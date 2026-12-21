import test from "node:test";
import assert from "node:assert/strict";
import {
  stripModulePrefix,
  calculateSyllabusStats,
  findItemById,
  findParentItem,
  updateItemInTree,
  deleteItemFromTree,
  addItemToTree,
  isDescendantOf,
  moveItemInTree,
  moveItemByOffset,
  buildTopicNote,
} from "@/lib/syllabusUtils";
import type { SyllabusItem } from "@/types/syllabus";

function makeSampleTree(): SyllabusItem[] {
  return [
    {
      id: "m1",
      title: "UNIT I: Foundations",
      status: "done",
      hasNote: false,
      children: [
        { id: "t1", title: "Basics", status: "untouched", hasNote: true },
        { id: "t2", title: "Exceptions", status: "partial", hasNote: false },
      ],
    },
    {
      id: "m2",
      title: "Module 2: Optional",
      status: "untouched",
      hasNote: false,
      children: [
        {
          id: "t3",
          title: "Legacy Topic",
          status: "out_of_scope",
          hasNote: false,
        },
        { id: "t4", title: "Core Topic", status: "barely", hasNote: false },
      ],
    },
  ];
}

test("stripModulePrefix removes leading Unit/Module/Chapter/CO prefixes", () => {
  assert.equal(stripModulePrefix("UNIT I: Foundations"), "Foundations");
  assert.equal(stripModulePrefix("Module 3: Graphs"), "Graphs");
  assert.equal(stripModulePrefix("Chapter 2- Sorting"), "Sorting");
  assert.equal(stripModulePrefix("CO2: Operating Systems"), "Operating Systems");
  assert.equal(stripModulePrefix("Plain Title"), "Plain Title");
});

test("calculateSyllabusStats handles empty tree and all out_of_scope without NaN", () => {
  const empty = calculateSyllabusStats([]);
  assert.deepEqual(empty, {
    total: 0,
    done: { count: 0, pct: 0 },
    partial: { count: 0, pct: 0 },
    barely: { count: 0, pct: 0 },
    outOfScope: { count: 0, pct: 0 },
    untouched: { count: 0, pct: 0 },
  });

  const allOos = calculateSyllabusStats([
    { id: "o1", title: "Skipped", status: "out_of_scope", hasNote: false },
  ]);
  assert.equal(allOos.total, 1);
  assert.equal(allOos.outOfScope.count, 1);
  assert.equal(allOos.outOfScope.pct, 100);
  assert.equal(allOos.done.pct, 0);
});

test("calculateSyllabusStats cascades parent status to untouched children and excludes out_of_scope from in-scope pct", () => {
  const stats = calculateSyllabusStats(makeSampleTree());
  // Nodes: m1(done), t1(inherits done), t2(partial), m2(untouched), t3(out_of_scope), t4(barely)
  // Total = 6, out_of_scope = 1, inScopeTotal = 5
  assert.equal(stats.total, 6);
  assert.equal(stats.done.count, 2);
  assert.equal(stats.done.pct, 40); // 2/5
  assert.equal(stats.partial.count, 1);
  assert.equal(stats.partial.pct, 20);
  assert.equal(stats.barely.count, 1);
  assert.equal(stats.barely.pct, 20);
  assert.equal(stats.untouched.count, 1);
  assert.equal(stats.untouched.pct, 20);
  assert.equal(stats.outOfScope.count, 1);
  assert.equal(stats.outOfScope.pct, 17); // Math.round(1/6 * 100)
});

test("findItemById and findParentItem locate nested nodes accurately", () => {
  const tree = makeSampleTree();
  assert.equal(findItemById(tree, "t2")?.title, "Exceptions");
  assert.equal(findItemById(tree, "missing"), null);

  assert.equal(findParentItem(tree, "m1"), null);
  assert.equal(findParentItem(tree, "t2")?.id, "m1");
  assert.equal(findParentItem(tree, "missing"), null);
});

test("updateItemInTree, deleteItemFromTree, and addItemToTree operate immutably", () => {
  const tree = makeSampleTree();

  const updated = updateItemInTree(tree, "t4", (item) => ({
    ...item,
    status: "done",
  }));
  assert.equal(findItemById(updated, "t4")?.status, "done");
  assert.equal(findItemById(tree, "t4")?.status, "barely");

  const addedRoot = addItemToTree(tree, null, {
    id: "m3",
    title: "Module 3",
    status: "untouched",
    hasNote: false,
  });
  assert.equal(addedRoot.length, 3);
  assert.equal(tree.length, 2);

  const addedNested = addItemToTree(tree, "t1", {
    id: "t1-1",
    title: "Subtopic",
    status: "untouched",
    hasNote: false,
  });
  const t1After = findItemById(addedNested, "t1");
  assert.equal(t1After?.isExpanded, true);
  assert.equal(t1After?.children?.length, 1);

  const deleted = deleteItemFromTree(tree, "t2");
  assert.equal(findItemById(deleted, "t2"), null);
  assert.equal(findItemById(tree, "t2")?.title, "Exceptions");
});

test("buildTopicNote preserves metadata and applies overrides", () => {
  const note = buildTopicNote(
    {
      id: "top-1",
      title: "Trees",
      note: {
        id: "custom-note-id",
        title: "Old Title",
        content: "initial",
        subComments: [
          {
            id: "c1",
            author: "User",
            timestamp: "10:00",
            content: "hi",
          },
        ],
        updatedAt: "10:00",
      },
    },
    { content: "updated" },
  );

  assert.equal(note.id, "custom-note-id");
  assert.equal(note.title, "Trees");
  assert.equal(note.content, "updated");
  assert.equal(note.subComments?.length, 1);
  assert.ok(note.updatedAt.length > 0);
});

test("isDescendantOf detects self, direct children, deep descendants, and unrelated nodes", () => {
  const tree: SyllabusItem[] = [
    {
      id: "m1",
      title: "M1",
      status: "untouched",
      hasNote: false,
      children: [
        {
          id: "t1",
          title: "T1",
          status: "untouched",
          hasNote: false,
          children: [
            { id: "sub1", title: "Sub1", status: "untouched", hasNote: false },
          ],
        },
      ],
    },
    { id: "m2", title: "M2", status: "untouched", hasNote: false },
  ];

  assert.equal(isDescendantOf(tree, "m1", "m1"), true);
  assert.equal(isDescendantOf(tree, "m1", "t1"), true);
  assert.equal(isDescendantOf(tree, "m1", "sub1"), true);
  assert.equal(isDescendantOf(tree, "m1", "m2"), false);
  assert.equal(isDescendantOf(tree, "t1", "m1"), false);
});

test("moveItemInTree reorders siblings, nests inside, moves nested to root, and preserves immutability", () => {
  const tree = makeSampleTree();

  // Reorder root siblings: move m2 before m1
  const beforeRoot = moveItemInTree(tree, "m2", "m1", "before");
  assert.deepEqual(
    beforeRoot.map((i) => i.id),
    ["m2", "m1"],
  );
  // Original tree untouched
  assert.deepEqual(
    tree.map((i) => i.id),
    ["m1", "m2"],
  );

  // Reorder nested siblings: move t1 after t2
  const afterNested = moveItemInTree(tree, "t1", "t2", "after");
  assert.deepEqual(
    findItemById(afterNested, "m1")?.children?.map((i) => i.id),
    ["t2", "t1"],
  );

  // Nest root item inside another item (auto-expands target)
  const nested = moveItemInTree(tree, "m2", "t1", "inside");
  const t1Node = findItemById(nested, "t1");
  assert.equal(t1Node?.isExpanded, true);
  assert.deepEqual(
    t1Node?.children?.map((i) => i.id),
    ["m2"],
  );
  assert.equal(nested.length, 1);

  // Move nested child out to root before m1
  const outToRoot = moveItemInTree(tree, "t2", "m1", "before");
  assert.deepEqual(
    outToRoot.map((i) => i.id),
    ["t2", "m1", "m2"],
  );
  assert.deepEqual(
    findItemById(outToRoot, "m1")?.children?.map((i) => i.id),
    ["t1"],
  );

  // Move last child out leaves parent without empty children array
  const singleChildTree: SyllabusItem[] = [
    {
      id: "p1",
      title: "P1",
      status: "untouched",
      hasNote: false,
      children: [{ id: "c1", title: "C1", status: "untouched", hasNote: false }],
    },
    { id: "p2", title: "P2", status: "untouched", hasNote: false },
  ];
  const movedOut = moveItemInTree(singleChildTree, "c1", "p2", "after");
  assert.equal(findItemById(movedOut, "p1")?.children, undefined);
  assert.deepEqual(
    movedOut.map((i) => i.id),
    ["p1", "p2", "c1"],
  );
});

test("moveItemInTree returns original reference on invalid or no-op moves", () => {
  const tree = makeSampleTree();

  // Self and descendant drops
  assert.equal(moveItemInTree(tree, "m1", "m1", "before"), tree);
  assert.equal(moveItemInTree(tree, "m1", "t1", "inside"), tree);
  assert.equal(moveItemInTree(tree, "m1", "t2", "after"), tree);
  assert.equal(moveItemInTree(tree, "missing", "m1", "before"), tree);
  assert.equal(moveItemInTree(tree, "m1", "missing", "before"), tree);

  // Already in target position (no-op)
  assert.equal(moveItemInTree(tree, "m1", "m2", "before"), tree);
  assert.equal(moveItemInTree(tree, "m2", "m1", "after"), tree);
  assert.equal(moveItemInTree(tree, "t2", "m1", "inside"), tree);
});

test("moveItemByOffset swaps adjacent siblings with children and guards boundaries", () => {
  const tree = makeSampleTree();

  // Root down
  const rootDown = moveItemByOffset(tree, "m1", 1);
  assert.deepEqual(
    rootDown.map((i) => i.id),
    ["m2", "m1"],
  );
  assert.deepEqual(
    findItemById(rootDown, "m1")?.children?.map((i) => i.id),
    ["t1", "t2"],
  );
  // Original untouched
  assert.deepEqual(
    tree.map((i) => i.id),
    ["m1", "m2"],
  );

  // Nested up
  const nestedUp = moveItemByOffset(tree, "t2", -1);
  assert.deepEqual(
    findItemById(nestedUp, "m1")?.children?.map((i) => i.id),
    ["t2", "t1"],
  );

  // Boundaries and unknown IDs return exact same reference
  assert.equal(moveItemByOffset(tree, "m1", -1), tree);
  assert.equal(moveItemByOffset(tree, "m2", 1), tree);
  assert.equal(moveItemByOffset(tree, "t1", -1), tree);
  assert.equal(moveItemByOffset(tree, "t2", 1), tree);
  assert.equal(moveItemByOffset(tree, "missing", 1), tree);
});
