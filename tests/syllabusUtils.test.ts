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
