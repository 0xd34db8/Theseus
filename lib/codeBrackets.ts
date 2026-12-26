const OPEN_TO_CLOSE: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

export const SURROUND_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "<": ">",
  '"': '"',
  "'": "'",
  "`": "`",
};

const CLOSE_TO_OPEN: Record<string, string> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

/**
 * Wraps the selected range `[selStart, selEnd]` in `text` with a matching pair
 * when `key` is a supported opening delimiter. Returns updated text and selection
 * spanning the wrapped content, or `null` when `key` does not wrap or selection is empty.
 */
export function wrapSelectionWithPair(
  text: string,
  selStart: number,
  selEnd: number,
  key: string,
): { text: string; selStart: number; selEnd: number } | null {
  const close = SURROUND_PAIRS[key];
  if (!close) return null;

  const from = Math.max(0, Math.min(selStart, selEnd, text.length));
  const to = Math.max(0, Math.min(Math.max(selStart, selEnd), text.length));
  if (from === to) return null;

  const open = key;
  return {
    text:
      text.slice(0, from) + open + text.slice(from, to) + close + text.slice(to),
    selStart: from + open.length,
    selEnd: to + open.length,
  };
}

interface ProtectedSpan {
  start: number;
  end: number;
}

function collectStringAndCommentSpans(text: string): ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  const n = text.length;
  let i = 0;

  while (i < n) {
    const ch = text[i];

    // Line comment //
    if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      const end = nl === -1 ? n : nl;
      spans.push({ start: i, end });
      i = end + 1;
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && text[i + 1] === "*") {
      const closeIdx = text.indexOf("*/", i + 2);
      const end = closeIdx === -1 ? n : closeIdx + 2;
      spans.push({ start: i, end });
      i = end;
      continue;
    }

    // Quoted strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === quote) {
          j++;
          break;
        }
        if (quote !== "`" && text[j] === "\n") {
          break;
        }
        j++;
      }
      spans.push({ start: i, end: j });
      i = j;
      continue;
    }

    i++;
  }

  return spans;
}

function findContainingSpan(
  spans: ProtectedSpan[],
  idx: number,
): ProtectedSpan | null {
  for (const s of spans) {
    if (idx >= s.start && idx < s.end) {
      return s;
    }
    if (s.start > idx) break;
  }
  return null;
}

/**
 * Finds the matching bracket pair `[openIndex, closeIndex]` adjacent to `cursorOffset`
 * (checking `cursorOffset - 1` first, then `cursorOffset`, matching VS Code behavior).
 */
export function findMatchingBracket(
  text: string,
  cursorOffset: number,
): [number, number] | null {
  if (!text) return null;

  const candidates = [cursorOffset - 1, cursorOffset];
  let anchorIdx = -1;
  let ch = "";

  for (const idx of candidates) {
    if (idx >= 0 && idx < text.length) {
      const c = text[idx];
      if (OPEN_TO_CLOSE[c] || CLOSE_TO_OPEN[c]) {
        anchorIdx = idx;
        ch = c;
        break;
      }
    }
  }

  if (anchorIdx === -1) return null;

  const spans = collectStringAndCommentSpans(text);
  const anchorSpan = findContainingSpan(spans, anchorIdx);
  const minScan = anchorSpan ? anchorSpan.start : 0;
  const maxScan = anchorSpan ? anchorSpan.end - 1 : text.length - 1;

  const isOpen = Boolean(OPEN_TO_CLOSE[ch]);
  const partner = isOpen ? OPEN_TO_CLOSE[ch] : CLOSE_TO_OPEN[ch];
  const step = isOpen ? 1 : -1;
  let depth = 0;

  for (let i = anchorIdx; i >= minScan && i <= maxScan; i += step) {
    if (!anchorSpan && findContainingSpan(spans, i)) {
      continue;
    }
    const cur = text[i];
    if (cur === ch) {
      depth++;
    } else if (cur === partner) {
      depth--;
      if (depth === 0) {
        return anchorIdx < i ? [anchorIdx, i] : [i, anchorIdx];
      }
    }
  }

  return null;
}

/**
 * Moves the line(s) spanned by `[selStart, selEnd]` up (`-1`) or down (`1`) within `text`,
 * returning updated text and shifted selection offsets, or `null` if already at the boundary.
 */
export function moveLinesInText(
  text: string,
  selStart: number,
  selEnd: number,
  direction: -1 | 1,
): { text: string; selStart: number; selEnd: number } | null {
  const lines = text.split("\n");
  if (lines.length <= 1) return null;

  // Compute start offset of each line
  const lineStarts: number[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(offset);
    offset += lines[i].length + 1;
  }

  const findLineIndex = (pos: number) => {
    const clamped = Math.max(0, Math.min(pos, text.length));
    for (let i = lineStarts.length - 1; i >= 0; i--) {
      if (clamped >= lineStarts[i]) return i;
    }
    return 0;
  };

  const startLine = findLineIndex(selStart);
  let effectiveEnd = selEnd;
  if (selEnd > selStart && selEnd > 0 && text[selEnd - 1] === "\n") {
    effectiveEnd = selEnd - 1;
  }
  const endLine = findLineIndex(effectiveEnd);

  if (direction === -1 && startLine === 0) return null;
  if (direction === 1 && endLine >= lines.length - 1) return null;

  const swapLine = direction === -1 ? lines[startLine - 1] : lines[endLine + 1];
  const blockLines = lines.slice(startLine, endLine + 1);
  const nextLines = [...lines];

  let delta = 0;
  if (direction === -1) {
    nextLines.splice(startLine - 1, blockLines.length + 1, ...blockLines, swapLine);
    delta = -(swapLine.length + 1);
  } else {
    nextLines.splice(startLine, blockLines.length + 1, swapLine, ...blockLines);
    delta = swapLine.length + 1;
  }

  return {
    text: nextLines.join("\n"),
    selStart: Math.max(0, selStart + delta),
    selEnd: Math.max(0, selEnd + delta),
  };
}

/**
 * Computes the text insertion and relative cursor offset for pressing Enter inside a code block.
 * Preserves current line indentation, adds an extra indent level after opening delimiters or `:`,
 * and splits matching bracket pairs (`{}`, `[]`, `()`) with an indented inner line.
 */
export function computeCodeEnterEdit(
  text: string,
  selStart: number,
  selEnd: number,
  indentUnit = "  ",
): { insert: string; cursorOffset: number } {
  const lineStart = text.lastIndexOf("\n", Math.max(0, selStart - 1)) + 1;
  const lineBeforeCursor = text.slice(lineStart, selStart);
  const indentMatch = lineBeforeCursor.match(/^[ \t]*/);
  const baseIndent = indentMatch ? indentMatch[0] : "";
  const trimmedBefore = lineBeforeCursor.trimEnd();
  const prevChar = trimmedBefore[trimmedBefore.length - 1] ?? "";
  const nextChar = text[selEnd] ?? "";

  if (prevChar && OPEN_TO_CLOSE[prevChar] === nextChar) {
    const inner = `\n${baseIndent}${indentUnit}`;
    return {
      insert: `${inner}\n${baseIndent}`,
      cursorOffset: inner.length,
    };
  }

  if (prevChar === "{" || prevChar === "[" || prevChar === "(" || prevChar === ":") {
    const insert = `\n${baseIndent}${indentUnit}`;
    return {
      insert,
      cursorOffset: insert.length,
    };
  }

  const insert = `\n${baseIndent}`;
  return {
    insert,
    cursorOffset: insert.length,
  };
}

/**
 * Computes indentation guide levels for each line of a code block.
 * Detects a 4-space step when all positive indents on non-empty lines are multiples of 4
 * (with min >= 4); otherwise uses a 2-space step. Blank lines between indented lines bridge
 * to `min(prevLevel, nextLevel)` so guides remain visually continuous.
 */
export function computeCodeIndentGuides(code: string): {
  step: number;
  levels: number[];
} {
  const lines = code.split("\n");
  const leadingCols: number[] = new Array(lines.length).fill(-1);
  let minPositive = Infinity;
  let allMultiplesOfFour = true;
  let hasPositive = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let cols = 0;
    let isBlank = true;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === " ") {
        cols += 1;
      } else if (ch === "\t") {
        cols += 2;
      } else {
        isBlank = false;
        break;
      }
    }
    if (!isBlank) {
      leadingCols[i] = cols;
      if (cols > 0) {
        hasPositive = true;
        if (cols < minPositive) minPositive = cols;
        if (cols % 4 !== 0) allMultiplesOfFour = false;
      }
    }
  }

  const step = hasPositive && minPositive >= 4 && allMultiplesOfFour ? 4 : 2;
  const levels: number[] = leadingCols.map((cols) =>
    cols === -1 ? -1 : Math.floor(cols / step),
  );

  for (let i = 0; i < levels.length; i++) {
    if (levels[i] !== -1) continue;
    let prev = 0;
    for (let p = i - 1; p >= 0; p--) {
      if (levels[p] !== -1) {
        prev = levels[p];
        break;
      }
    }
    let next = 0;
    for (let q = i + 1; q < levels.length; q++) {
      if (levels[q] !== -1) {
        next = levels[q];
        break;
      }
    }
    levels[i] = Math.min(prev, next);
  }

  return { step, levels };
}
