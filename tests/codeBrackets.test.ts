import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCodeEnterEdit,
  computeCodeIndentGuides,
  findMatchingBracket,
  moveLinesInText,
  wrapSelectionWithPair,
} from "@/lib/codeBrackets";

test("findMatchingBracket matches adjacent opening and closing brackets", () => {
  const code = "function foo(a, [b, { c }]) {}";
  const openParen = code.indexOf("(");
  const closeParen = code.indexOf(")");

  // Cursor immediately after '(' (cursorOffset - 1) and immediately before '('
  assert.deepEqual(findMatchingBracket(code, openParen + 1), [
    openParen,
    closeParen,
  ]);
  assert.deepEqual(findMatchingBracket(code, openParen), [
    openParen,
    closeParen,
  ]);
  assert.deepEqual(findMatchingBracket(code, closeParen + 1), [
    openParen,
    closeParen,
  ]);

  // Nested inner object braces
  const openBrace = code.indexOf("{");
  const closeBrace = code.indexOf("}");
  assert.deepEqual(findMatchingBracket(code, openBrace + 1), [
    openBrace,
    closeBrace,
  ]);
});

test("findMatchingBracket prioritizes cursorOffset - 1 over cursorOffset", () => {
  const code = "foo()";
  const openIdx = code.indexOf("(");
  const closeIdx = code.indexOf(")");
  // At cursor right between '(' and ')' (offset 4), '(' is at offset 3 (cursor - 1)
  assert.deepEqual(findMatchingBracket(code, closeIdx), [openIdx, closeIdx]);
});

test("findMatchingBracket ignores brackets inside strings and comments", () => {
  const code = [
    'const s = "ignored ) [ }"; // comment )',
    "/* block ) ] } */",
    'const esc = "quote \\" ) still ignored";',
    "const ok = (1 + 2);",
  ].join("\n");

  const realOpen = code.lastIndexOf("(");
  const realClose = code.lastIndexOf(")");
  assert.deepEqual(findMatchingBracket(code, realOpen + 1), [
    realOpen,
    realClose,
  ]);
  assert.deepEqual(findMatchingBracket(code, realClose + 1), [
    realOpen,
    realClose,
  ]);
});

test("findMatchingBracket matches pairs inside the same string or comment", () => {
  const code = 'const msg = "(inner)";';
  const innerOpen = code.indexOf("(");
  const innerClose = code.indexOf(")");
  assert.deepEqual(findMatchingBracket(code, innerOpen + 1), [
    innerOpen,
    innerClose,
  ]);
});

test("findMatchingBracket returns null on empty text or unmatched brackets", () => {
  assert.equal(findMatchingBracket("", 0), null);
  assert.equal(findMatchingBracket("abc", 1), null);
  assert.equal(findMatchingBracket("if (x > 0 {", 3), null);
});

test("moveLinesInText moves a single line up and down and updates selection", () => {
  const text = "alpha\nbeta\ngamma";
  // Cursor on "beta" (offset 7)
  const up = moveLinesInText(text, 7, 7, -1);
  assert.ok(up);
  assert.equal(up.text, "beta\nalpha\ngamma");
  assert.equal(up.selStart, 1);
  assert.equal(up.selEnd, 1);

  const down = moveLinesInText(text, 7, 7, 1);
  assert.ok(down);
  assert.equal(down.text, "alpha\ngamma\nbeta");
  assert.equal(down.selStart, 13);
  assert.equal(down.selEnd, 13);
});

test("moveLinesInText moves multi-line selections and respects line-start boundary", () => {
  const text = "one\ntwo\nthree\nfour";
  // Selection from "two" start (4) to start of "four" (14, right after "three\n")
  // Should move only lines "two" and "three", leaving "four" out.
  const down = moveLinesInText(text, 4, 14, 1);
  assert.ok(down);
  assert.equal(down.text, "one\nfour\ntwo\nthree");

  // Multi-line block at indices 0..1 moved up should return null
  assert.equal(moveLinesInText(text, 0, 5, -1), null);
});

test("moveLinesInText returns null at boundaries or single-line text", () => {
  assert.equal(moveLinesInText("only one line", 0, 4, -1), null);
  assert.equal(moveLinesInText("only one line", 0, 4, 1), null);
  assert.equal(moveLinesInText("top\nbottom", 0, 0, -1), null);
  assert.equal(moveLinesInText("top\nbottom", 5, 5, 1), null);
});

test("computeCodeEnterEdit preserves current line indentation and handles opening delimiters", () => {
  // Plain unindented line
  assert.deepEqual(computeCodeEnterEdit("const x = 1", 11, 11), {
    insert: "\n",
    cursorOffset: 1,
  });

  // Plain indented line preserves leading spaces/tabs
  assert.deepEqual(computeCodeEnterEdit("    int x = 1;", 14, 14), {
    insert: "\n    ",
    cursorOffset: 5,
  });

  // Opening brace/bracket/paren/colon adds an extra indent level
  assert.deepEqual(computeCodeEnterEdit("  if (ok) {", 11, 11), {
    insert: "\n    ",
    cursorOffset: 5,
  });
  assert.deepEqual(computeCodeEnterEdit("  def fn():", 11, 11), {
    insert: "\n    ",
    cursorOffset: 5,
  });

  // Splitting matching delimiter pairs creates an indented inner line
  assert.deepEqual(computeCodeEnterEdit("  fn() {}", 8, 8), {
    insert: "\n    \n  ",
    cursorOffset: 5,
  });
});

test("computeCodeIndentGuides detects 2-space and 4-space steps and bridges blank lines", () => {
  // Empty and unindented code
  assert.deepEqual(computeCodeIndentGuides(""), { step: 2, levels: [0] });
  assert.deepEqual(computeCodeIndentGuides("a\nb\nc"), {
    step: 2,
    levels: [0, 0, 0],
  });

  // 2-space nested blocks with blank line between indented lines
  const twoSpace = [
    "function f() {",
    "  if (ok) {",
    "    x();",
    "",
    "    y();",
    "  }",
    "",
    "  return;",
    "}",
  ].join("\n");
  assert.deepEqual(computeCodeIndentGuides(twoSpace), {
    step: 2,
    levels: [0, 1, 2, 2, 2, 1, 1, 1, 0],
  });

  // 4-space indent detection
  const fourSpace = [
    "class Main {",
    "    void run() {",
    "        step();",
    "",
    "        done();",
    "    }",
    "}",
  ].join("\n");
  assert.deepEqual(computeCodeIndentGuides(fourSpace), {
    step: 4,
    levels: [0, 1, 2, 2, 2, 1, 0],
  });

  // Blank line at outer boundary does not get bridged
  const outerBlank = ["", "  indented", ""].join("\n");
  assert.deepEqual(computeCodeIndentGuides(outerBlank), {
    step: 2,
    levels: [0, 1, 0],
  });
});

test("wrapSelectionWithPair wraps selected text for all supported delimiters", () => {
  const cases: Array<[string, string]> = [
    ["(", "(hello)"],
    ["[", "[hello]"],
    ["{", "{hello}"],
    ["<", "<hello>"],
    ['"', '"hello"'],
    ["'", "'hello'"],
    ["`", "`hello`"],
  ];

  for (const [key, expected] of cases) {
    assert.deepEqual(wrapSelectionWithPair("a hello b", 2, 7, key), {
      text: `a ${expected} b`,
      selStart: 3,
      selEnd: 8,
    });
  }
});

test("wrapSelectionWithPair supports backward selection and ignores collapsed or unsupported keys", () => {
  // Backward selection (selStart > selEnd) normalizes to wrapped content bounds
  assert.deepEqual(wrapSelectionWithPair("hello", 5, 0, "("), {
    text: "(hello)",
    selStart: 1,
    selEnd: 6,
  });

  // Nested repeated wrapping
  const once = wrapSelectionWithPair("value", 0, 5, "[");
  assert.ok(once);
  const twice = wrapSelectionWithPair(once.text, once.selStart, once.selEnd, "`");
  assert.deepEqual(twice, {
    text: "[`value`]",
    selStart: 2,
    selEnd: 7,
  });

  // Collapsed selection, closing delimiters, and plain characters return null
  assert.equal(wrapSelectionWithPair("hello", 2, 2, "("), null);
  assert.equal(wrapSelectionWithPair("hello", 0, 5, ")"), null);
  assert.equal(wrapSelectionWithPair("hello", 0, 5, "]"), null);
  assert.equal(wrapSelectionWithPair("hello", 0, 5, "}"), null);
  assert.equal(wrapSelectionWithPair("hello", 0, 5, ">"), null);
  assert.equal(wrapSelectionWithPair("hello", 0, 5, "a"), null);
  assert.equal(wrapSelectionWithPair("", 0, 0, '"'), null);
});
