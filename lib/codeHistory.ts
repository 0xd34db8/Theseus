export interface CodeHistoryEntry {
  text: string;
  selStart: number;
  selEnd: number;
  timestamp: number;
}

export interface CodeHistoryStack {
  entries: CodeHistoryEntry[];
  index: number;
}

const MAX_CODE_HISTORY_ENTRIES = 200;
const DEFAULT_COALESCE_MS = 400;

/**
 * Creates a new code-block history stack seeded with initial text and selection.
 */
export function createCodeHistory(
  text: string,
  selStart = 0,
  selEnd = selStart,
  now = Date.now(),
): CodeHistoryStack {
  return {
    entries: [{ text, selStart, selEnd, timestamp: now }],
    index: 0,
  };
}

/**
 * Records a code edit onto the history stack, coalescing rapid single-character edits
 * unless `forceNew` is set or a newline was introduced.
 */
export function pushCodeHistory(
  history: CodeHistoryStack,
  text: string,
  selStart: number,
  selEnd: number,
  options?: { forceNew?: boolean; now?: number; coalesceMs?: number },
): CodeHistoryStack {
  const now = options?.now ?? Date.now();
  const coalesceMs = options?.coalesceMs ?? DEFAULT_COALESCE_MS;
  const forceNew = options?.forceNew ?? false;

  const current = history.entries[history.index];
  if (!current) {
    return createCodeHistory(text, selStart, selEnd, now);
  }

  if (text === current.text) {
    if (current.selStart === selStart && current.selEnd === selEnd) {
      return history;
    }
    const entries = history.entries.slice();
    entries[history.index] = { ...current, selStart, selEnd };
    return { entries, index: history.index };
  }

  const prev = history.index > 0 ? history.entries[history.index - 1] : null;
  const lengthDelta = Math.abs(text.length - current.text.length);
  const newlineCount = (s: string) => (s.match(/\n/g) || []).length;
  const addedNewline = newlineCount(text) !== newlineCount(current.text);
  const canCoalesce =
    !forceNew &&
    prev !== null &&
    now - current.timestamp <= coalesceMs &&
    lengthDelta <= 1 &&
    !addedNewline;

  if (canCoalesce) {
    const entries = history.entries.slice(0, history.index + 1);
    entries[history.index] = { text, selStart, selEnd, timestamp: now };
    return { entries, index: history.index };
  }

  const entries = history.entries.slice(0, history.index + 1);
  entries.push({ text, selStart, selEnd, timestamp: now });
  if (entries.length > MAX_CODE_HISTORY_ENTRIES) {
    entries.splice(0, entries.length - MAX_CODE_HISTORY_ENTRIES);
  }

  return {
    entries,
    index: entries.length - 1,
  };
}

/**
 * Steps backward in the code-block history stack, returning `entry: null` at the bottom.
 */
export function undoCodeHistory(history: CodeHistoryStack): {
  history: CodeHistoryStack;
  entry: CodeHistoryEntry | null;
} {
  if (history.index <= 0) {
    return { history, entry: null };
  }
  const nextIndex = history.index - 1;
  return {
    history: { entries: history.entries, index: nextIndex },
    entry: history.entries[nextIndex] ?? null,
  };
}

/**
 * Steps forward in the code-block history stack, returning `entry: null` at the tip.
 */
export function redoCodeHistory(history: CodeHistoryStack): {
  history: CodeHistoryStack;
  entry: CodeHistoryEntry | null;
} {
  if (history.index >= history.entries.length - 1) {
    return { history, entry: null };
  }
  const nextIndex = history.index + 1;
  return {
    history: { entries: history.entries, index: nextIndex },
    entry: history.entries[nextIndex] ?? null,
  };
}
