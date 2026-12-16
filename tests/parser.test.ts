import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRawTextToSyllabus,
  createStarterSyllabus,
  tryParseSyllabusJson,
  detectAttemptedJsonOrTheseus,
  serializeSyllabusToJson,
  tolerantParseSyllabus,
  tryParseSyllabusJsonWithFallback,
} from "@/lib/parser";

test("parseRawTextToSyllabus structures units, sections, topics, and empty fallback", () => {
  const raw = [
    "UNIT I: Data Structures",
    "Linear Structures:",
    "- Arrays",
    "* Linked Lists",
    "UNIT II: Graphs",
    "BFS & DFS",
  ].join("\n");

  const parsed = parseRawTextToSyllabus(raw, "DSA");
  assert.equal(parsed.fileName, "DSA");
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].children?.[0].title, "Linear Structures");
  assert.equal(parsed.items[0].children?.[0].children?.length, 2);
  assert.equal(parsed.items[1].children?.[0].title, "BFS & DFS");

  const fallback = parseRawTextToSyllabus("   \n ", "");
  assert.equal(fallback.fileName, "Untitled Syllabus");
  assert.equal(fallback.items[0].title, "UNIT I: Introduction");
});

test("createStarterSyllabus creates an empty draft syllabus", () => {
  const starter = createStarterSyllabus("Networks");
  assert.equal(starter.fileName, "Networks");
  assert.equal(starter.isDraft, true);
  assert.deepEqual(starter.items, []);
});

test("tryParseSyllabusJson parses standard, Markdown-fenced, smart-quoted, and status-preserving JSON", () => {
  const valid = JSON.stringify({
    courseTitle: "Algorithms",
    items: [
      {
        title: "Dynamic Programming",
        status: "done",
        note: { content: "Memoization & tabulation" },
      },
      {
        title: "NP-Completeness",
        status: "out_of_scope",
      },
    ],
  });

  const result = tryParseSyllabusJson(valid);
  assert.ok(result);
  assert.equal(result.fileName, "Algorithms");
  assert.equal(result.items[0].status, "done");
  assert.equal(result.items[0].hasNote, true);
  assert.equal(result.items[0].note?.content, "Memoization & tabulation");
  assert.equal(result.items[1].status, "out_of_scope");

  const noisyFenced = [
    "Here is your syllabus:",
    "```json",
    '{ "courseTitle": “Cloud”, "items": [{ "title": "VPC", },], }',
    "```",
  ].join("\n");
  const fencedParsed = tryParseSyllabusJson(noisyFenced);
  assert.ok(fencedParsed);
  assert.equal(fencedParsed.fileName, "Cloud");
  assert.equal(fencedParsed.items[0].title, "VPC");

  assert.equal(tryParseSyllabusJson("just plain study notes"), null);
});

test("detectAttemptedJsonOrTheseus distinguishes .theseus, JSON, and plain text", () => {
  assert.equal(
    detectAttemptedJsonOrTheseus('{"id":"syllabus-1","items":[]}'),
    "theseus",
  );
  assert.equal(
    detectAttemptedJsonOrTheseus('{"courseTitle":"OS","items":['),
    "json",
  );
  assert.equal(detectAttemptedJsonOrTheseus("Module 1: Intro"), null);
});

test("serializeSyllabusToJson and tolerantParseSyllabus round-trip items and titles", () => {
  const items = [
    {
      id: "u-1",
      title: "Unit 1",
      status: "done" as const,
      hasNote: false,
      children: [
        {
          id: "u-1-1",
          title: "Subtopic A",
          status: "out_of_scope" as const,
          hasNote: false,
        },
      ],
    },
  ];

  const json = serializeSyllabusToJson(items, "Systems");
  const strict = tolerantParseSyllabus(json, items);
  assert.equal(strict.isValid, true);
  assert.equal(strict.courseTitle, "Systems");
  assert.equal(strict.items?.[0].id, "u-1");
  assert.equal(strict.items?.[0].children?.[0].status, "out_of_scope");

  const truncated = '{"courseTitle":"Systems","items":[{"title":"Unit 1"';
  const repaired = tolerantParseSyllabus(truncated);
  assert.equal(repaired.isValid, false);
  assert.equal(repaired.items?.[0].title, "Unit 1");
});

test("tryParseSyllabusJsonWithFallback preserves intact JSON and strips corrupted base64/notes gracefully", () => {
  const cleanJson = JSON.stringify({
    courseTitle: "Physics",
    items: [
      {
        title: "Optics",
        hasNote: true,
        note: { content: "Snell's law" },
      },
    ],
  });
  const ok = tryParseSyllabusJsonWithFallback(cleanJson);
  assert.ok(ok);
  assert.equal(ok.skippedNotesOrImages, false);
  assert.equal(ok.syllabus.items[0].note?.content, "Snell's law");

  const truncatedWithNotes =
    '{"courseTitle":"Physics","items":[{"title":"Optics","note":{"content":"incomplete';
  const recovered = tryParseSyllabusJsonWithFallback(truncatedWithNotes);
  assert.ok(recovered);
  assert.equal(recovered.skippedNotesOrImages, true);
  assert.equal(recovered.syllabus.items[0].hasNote, false);
  assert.equal(recovered.syllabus.items[0].note, undefined);
});
