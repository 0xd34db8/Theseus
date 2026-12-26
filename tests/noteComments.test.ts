import test from "node:test";
import assert from "node:assert/strict";
import {
  computeTargetOccurrence,
  groupCommentsByTarget,
  normalizeAnchorText,
  resolveCommentTargetIndex,
  type CommentTargetDescriptor,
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
