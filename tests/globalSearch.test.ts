import test from "node:test";
import assert from "node:assert/strict";
import {
  searchSyllabusNotes,
  stripMarkdownForSnippet,
} from "@/lib/globalSearch";
import type { SyllabusItem, TopicNote } from "@/types/syllabus";

test("stripMarkdownForSnippet cleans markdown, code fences, links, images, and HTML tags", () => {
  const md = [
    "# Heading",
    "This is **bold**, ~~strike~~, ==mark==, and `inline`.",
    "See [Docs](https://example.com) and ![Diagram](theseus-asset://a.png).",
    '<div data-type="braceGroup"><p>Inside&#10;line</p></div>',
    "```ts\nconst x = 1;\n```",
  ].join("\n");

  const stripped = stripMarkdownForSnippet(md);
  assert.equal(stripped.includes("**"), false);
  assert.equal(stripped.includes("~~"), false);
  assert.equal(stripped.includes("=="), false);
  assert.equal(stripped.includes("`"), false);
  assert.equal(stripped.includes("theseus-asset://"), false);
  assert.equal(stripped.includes("<div"), false);
  assert.equal(stripped.includes("Heading"), true);
  assert.equal(stripped.includes("bold"), true);
  assert.equal(stripped.includes("Docs"), true);
  assert.equal(stripped.includes("Diagram"), true);
  assert.equal(stripped.includes("Inside line"), true);
  assert.equal(stripped.includes("const x = 1;"), true);
});

test("searchSyllabusNotes returns empty array for blank query or no matches", () => {
  const items: SyllabusItem[] = [
    { id: "t1", title: "Algorithms", status: "untouched", hasNote: true },
  ];
  const notes = new Map<string, TopicNote>([
    [
      "t1",
      { id: "n1", title: "Algorithms", content: "Sorting and graphs", updatedAt: "" },
    ],
  ]);

  assert.deepEqual(searchSyllabusNotes(items, notes, "   "), []);
  assert.deepEqual(searchSyllabusNotes(items, notes, "quantum"), []);
});

test("searchSyllabusNotes tracks nested breadcrumbs, counts matches, sorts title matches first, and truncates snippets", () => {
  const longPrefix = "alpha ".repeat(16);
  const longSuffix = "omega ".repeat(16);

  const items: SyllabusItem[] = [
    {
      id: "u1",
      title: "Unit 1",
      status: "untouched",
      hasNote: false,
      children: [
        {
          id: "t1",
          title: "Overview",
          status: "partial",
          hasNote: true,
        },
        {
          id: "t2",
          title: "Graph Traversal",
          status: "done",
          hasNote: true,
        },
        {
          id: "t3",
          title: "Deep Dive",
          status: "untouched",
          hasNote: true,
        },
      ],
    },
  ];

  const notes = new Map<string, TopicNote>([
    [
      "t1",
      {
        id: "n1",
        title: "Overview",
        content: "We study graph algorithms with a graph model.",
        updatedAt: "",
      },
    ],
    [
      "t2",
      {
        id: "n2",
        title: "Graph Traversal",
        content: "BFS and DFS visit every node efficiently.",
        updatedAt: "",
      },
    ],
    [
      "t3",
      {
        id: "n3",
        title: "Deep Dive",
        content: `${longPrefix}graph graph graph${longSuffix}`,
        updatedAt: "",
      },
    ],
  ]);

  const results = searchSyllabusNotes(items, notes, "GRAPH");
  assert.equal(results.length, 3);

  // Title match ranks first even with fewer total matches
  assert.equal(results[0].topicId, "t2");
  assert.equal(results[0].matchedInTitle, true);
  assert.equal(results[0].matchedInContent, false);
  assert.equal(results[0].breadcrumb, "Unit 1");
  assert.equal(results[0].matchCount, 1);

  // Then descending content match count
  assert.equal(results[1].topicId, "t3");
  assert.equal(results[1].matchCount, 3);
  assert.equal(results[1].snippet.startsWith("..."), true);
  assert.equal(results[1].snippet.endsWith("..."), true);
  assert.equal(results[1].snippet.includes("graph graph graph"), true);

  assert.equal(results[2].topicId, "t1");
  assert.equal(results[2].matchCount, 2);
});
