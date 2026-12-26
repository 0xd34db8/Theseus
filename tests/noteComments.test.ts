import test from "node:test";
import assert from "node:assert/strict";
import {
  computeAllTargetOccurrences,
  computeTargetOccurrence,
  groupCommentsByTarget,
  normalizeAnchorText,
  pruneDeletedElementComments,
  resolveCommentTargetIndex,
  type CommentTargetDescriptor,
  type PositionedCommentTarget,
} from "@/lib/noteComments";
import type { AnchoredComment } from "@/types/syllabus";

function makeComment(
  overrides: Partial<AnchoredComment> = {},
): AnchoredComment {
  return {
    id: overrides.id || "c1",
    targetType: overrides.targetType || "paragraph",
    anchorText: overrides.anchorText ?? "",
    anchorSrc: overrides.anchorSrc,
    occurrence: overrides.occurrence,
    text: overrides.text || "Note here",
    createdAt: overrides.createdAt || "Dec 26, 7:00 PM",
  };
}

test("normalizeAnchorText collapses whitespace and truncates long snippets", () => {
  assert.equal(normalizeAnchorText("  hello   world\n\ttest  "), "hello world test");
  const long = "a".repeat(200);
  assert.equal(normalizeAnchorText(long).length, 160);
});

test("resolveCommentTargetIndex matches images and media by src and occurrence", () => {
  const targets: CommentTargetDescriptor[] = [
    { targetType: "image", text: "", src: "asset://img-1" },
    { targetType: "paragraph", text: "Caption" },
    { targetType: "image", text: "", src: "asset://img-1" },
    { targetType: "youtube", text: "Intro", src: "https://youtu.be/abc" },
  ];

  assert.equal(computeTargetOccurrence(targets, 0), 0);
  assert.equal(computeTargetOccurrence(targets, 2), 1);

  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "image", anchorSrc: "asset://img-1", occurrence: 1 }),
    ),
    2,
  );
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "youtube", anchorSrc: "https://youtu.be/abc" }),
    ),
    3,
  );
});

test("resolveCommentTargetIndex handles exact, partial selection, and converted block matches", () => {
  const targets: CommentTargetDescriptor[] = [
    { targetType: "heading", text: "Test Driven Development" },
    { targetType: "paragraph", text: "Write failing tests before code." },
    { targetType: "listItem", text: "Red" },
    { targetType: "paragraph", text: "Red" },
  ];

  // Exact type + text + occurrence disambiguation
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "paragraph", anchorText: "Red" }),
    ),
    3,
  );
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "listItem", anchorText: "Red" }),
    ),
    2,
  );

  // Partial inline selection match
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "paragraph", anchorText: "failing tests" }),
    ),
    1,
  );

  // Cross-type fallback (e.g. paragraph converted to heading)
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "paragraph", anchorText: "Test Driven Development" }),
    ),
    0,
  );

  // Unmatched comment returns -1
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({ targetType: "paragraph", anchorText: "Missing content" }),
    ),
    -1,
  );
});

test("groupCommentsByTarget separates matched threads and orphans", () => {
  const targets: CommentTargetDescriptor[] = [
    { targetType: "paragraph", text: "Alpha" },
    { targetType: "paragraph", text: "Beta" },
  ];
  const comments: AnchoredComment[] = [
    makeComment({ id: "a1", anchorText: "Alpha", text: "First" }),
    makeComment({ id: "a2", anchorText: "Alpha", text: "Second" }),
    makeComment({ id: "orphan", anchorText: "Deleted block", text: "Saved" }),
  ];

  const grouped = groupCommentsByTarget(targets, comments);
  assert.equal(grouped.byTargetIndex.get(0)?.length, 2);
  assert.equal(grouped.byTargetIndex.get(1), undefined);
  assert.equal(grouped.orphans.length, 1);
  assert.equal(grouped.orphans[0].id, "orphan");
});

test("computeAllTargetOccurrences matches computeTargetOccurrence in one pass", () => {
  const targets: CommentTargetDescriptor[] = [
    { targetType: "paragraph", text: "Same" },
    { targetType: "heading", text: "Same" },
    { targetType: "paragraph", text: "  Same  " },
    { targetType: "image", text: "", src: "asset://x.png" },
    { targetType: "image", text: "", src: "asset://x.png" },
    { targetType: "image", text: "", src: "asset://y.png" },
    { targetType: "paragraph", text: "Same" },
  ];

  const expected = targets.map((_, i) => computeTargetOccurrence(targets, i));
  assert.deepEqual(computeAllTargetOccurrences(targets), expected);
});

test("resolveCommentTargetIndex falls back to token overlap after minor middle edits", () => {
  const targets: CommentTargetDescriptor[] = [
    { targetType: "paragraph", text: "Unrelated intro paragraph here." },
    {
      targetType: "paragraph",
      text: "Write concise failing unit tests before implementing feature logic.",
    },
    {
      targetType: "heading",
      text: "Testing strategy overview",
    },
  ];

  // Middle words changed, >= 50% token overlap within same targetType matches index 1
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({
        targetType: "paragraph",
        anchorText: "Write failing tests before implementing logic",
      }),
    ),
    1,
  );

  // Too few shared tokens stays orphaned (-1)
  assert.equal(
    resolveCommentTargetIndex(
      targets,
      makeComment({
        targetType: "paragraph",
        anchorText: "Completely rewritten database migration notes",
      }),
    ),
    -1,
  );
});

test("pruneDeletedElementComments deletes comments for deleted or emptied elements and keeps others", () => {
  const oldTargets: PositionedCommentTarget[] = [
    { targetType: "paragraph", text: "Keep me", pos: 0, end: 9 },
    { targetType: "image", text: "Diagram", src: "theseus-asset://a.png", pos: 9, end: 11 },
    { targetType: "heading", text: "Section", pos: 11, end: 20 },
  ];
  const newTargets: PositionedCommentTarget[] = [
    { targetType: "paragraph", text: "Keep me", pos: 0, end: 9 },
  ];

  const comments: AnchoredComment[] = [
    makeComment({ id: "keep", targetType: "paragraph", anchorText: "Keep me" }),
    makeComment({ id: "del-img", targetType: "image", anchorText: "Diagram", anchorSrc: "theseus-asset://a.png" }),
    makeComment({ id: "emptied-h", targetType: "heading", anchorText: "Section" }),
  ];

  const pruned = pruneDeletedElementComments(
    comments,
    oldTargets,
    newTargets,
    (t) => {
      if (t.targetType === "image") return "deleted";
      if (t.targetType === "heading") return "emptied";
      return "alive";
    },
  );

  assert.deepEqual(
    pruned.map((c) => c.id),
    ["keep"],
  );
});

test("pruneDeletedElementComments distinguishes pure deletion from in-place rewrite of inline phrases", () => {
  const oldTargets: PositionedCommentTarget[] = [
    { targetType: "paragraph", text: "Alpha beta gamma", pos: 0, end: 18 },
  ];
  const newTargets: PositionedCommentTarget[] = [
    { targetType: "paragraph", text: "Alpha gamma", pos: 0, end: 13 },
  ];
  const comments: AnchoredComment[] = [
    makeComment({ id: "phrase", targetType: "paragraph", anchorText: "beta" }),
  ];

  // Pure deletion prunes the unattached inline phrase comment
  const afterDelete = pruneDeletedElementComments(
    comments,
    oldTargets,
    newTargets,
    () => "alive",
    () => true,
  );
  assert.equal(afterDelete.length, 0);

  // Rewrite (not pure deletion) preserves the comment as unattached
  const afterRewrite = pruneDeletedElementComments(
    comments,
    oldTargets,
    newTargets,
    () => "alive",
    () => false,
  );
  assert.equal(afterRewrite, comments);
});

test("pruneDeletedElementComments handles duplicate deletion vs move", () => {
  const dupImgOld: PositionedCommentTarget[] = [
    { targetType: "image", text: "", src: "theseus-asset://dup.png", pos: 0, end: 2 },
    { targetType: "image", text: "", src: "theseus-asset://dup.png", pos: 2, end: 4 },
  ];
  const dupImgAfterDeleteOne: PositionedCommentTarget[] = [
    { targetType: "image", text: "", src: "theseus-asset://dup.png", pos: 0, end: 2 },
  ];
  const comments: AnchoredComment[] = [
    makeComment({ id: "c0", targetType: "image", anchorText: "", anchorSrc: "theseus-asset://dup.png", occurrence: 0 }),
    makeComment({ id: "c1", targetType: "image", anchorText: "", anchorSrc: "theseus-asset://dup.png", occurrence: 1 }),
  ];

  // Deleting one of two duplicates prunes ONLY the deleted duplicate's comment
  const afterDelete = pruneDeletedElementComments(
    comments,
    dupImgOld,
    dupImgAfterDeleteOne,
    (t) => (t.pos === 0 ? "deleted" : "alive"),
  );
  assert.deepEqual(
    afterDelete.map((c) => c.id),
    ["c1"],
  );

  // Moving an image (mapped deleted, but total count unchanged) preserves both comments
  const afterMove = pruneDeletedElementComments(
    comments,
    dupImgOld,
    dupImgOld,
    (t) => (t.pos === 0 ? "deleted" : "alive"),
  );
  assert.equal(afterMove, comments);
});

test("pruneDeletedElementComments preserves pre-existing orphans and block type conversions", () => {
  const oldTargets: PositionedCommentTarget[] = [
    { targetType: "paragraph", text: "Convert me", pos: 0, end: 12 },
    { targetType: "paragraph", text: "Delete me", pos: 12, end: 23 },
  ];
  const newTargets: PositionedCommentTarget[] = [
    { targetType: "heading", text: "Convert me", pos: 0, end: 12 },
  ];
  const comments: AnchoredComment[] = [
    makeComment({ id: "pre-orphan", targetType: "paragraph", anchorText: "Already gone" }),
    makeComment({ id: "converted", targetType: "paragraph", anchorText: "Convert me" }),
    makeComment({ id: "removed", targetType: "paragraph", anchorText: "Delete me" }),
  ];

  const pruned = pruneDeletedElementComments(
    comments,
    oldTargets,
    newTargets,
    (t) => (t.text === "Delete me" ? "deleted" : "alive"),
  );

  assert.deepEqual(
    pruned.map((c) => c.id),
    ["pre-orphan", "converted"],
  );
});
