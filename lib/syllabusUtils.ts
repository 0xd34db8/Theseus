import {
  SyllabusData,
  SyllabusItem,
  TopicNote,
  TopicStatus,
} from "@/types/syllabus";
import { dbDeleteFileHandle, dbGetFileHandle, dbPutFileHandle } from "./db";

export const initialSyllabusData: SyllabusData = {
  id: "syllabus-blank",
  fileName: "Untitled Syllabus",
  lastModified: "Just now",
  items: [],
};

export interface TopicStatusMeta {
  value: TopicStatus;
  label: string;
  pillClassName: string;
  optionClassName: string;
}

export const TOPIC_STATUS_META: Record<TopicStatus, TopicStatusMeta> = {
  done: {
    value: "done",
    label: "Done",
    pillClassName:
      "bg-status-done-bg border-status-done-border text-status-done-fg",
    optionClassName: "hover:bg-status-done-bg text-status-done-fg font-medium",
  },
  partial: {
    value: "partial",
    label: "Partially",
    pillClassName:
      "bg-status-partial-bg border-status-partial-border text-status-partial-fg",
    optionClassName:
      "hover:bg-status-partial-bg text-status-partial-fg font-medium",
  },
  barely: {
    value: "barely",
    label: "Barely",
    pillClassName:
      "bg-status-barely-bg border-status-barely-border text-status-barely-fg",
    optionClassName:
      "hover:bg-status-barely-bg text-status-barely-fg font-medium",
  },
  untouched: {
    value: "untouched",
    label: "Untouched",
    pillClassName:
      "bg-status-untouched-bg border-status-untouched-border text-status-untouched-fg",
    optionClassName: "hover:bg-status-untouched-bg text-status-untouched-fg",
  },
  out_of_scope: {
    value: "out_of_scope",
    label: "Out of scope",
    pillClassName:
      "bg-status-oos-bg border-status-oos-border text-status-oos-fg",
    optionClassName: "hover:bg-status-oos-bg text-status-oos-fg font-medium",
  },
};

export const TOPIC_STATUS_ORDER: TopicStatus[] = [
  "untouched",
  "barely",
  "partial",
  "done",
  "out_of_scope",
];

/**
 * Formats the current local time for note timestamps.
 */
export function formatNoteTimestamp(includeSeconds = true): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
  });
}

/**
 * Builds a complete TopicNote while preserving existing metadata.
 */
export function buildTopicNote(
  topic: Pick<SyllabusItem, "id" | "title" | "note">,
  overrides: Partial<TopicNote> = {},
): TopicNote {
  return {
    id: topic.note?.id || `note-${topic.id}`,
    title: topic.title,
    content: topic.note?.content || "",
    subComments: topic.note?.subComments,
    anchoredComments: topic.note?.anchoredComments,
    updatedAt: formatNoteTimestamp(true),
    ...overrides,
  };
}

/**
 * Strips leading Unit/Module/Chapter/CO numbering prefixes from a heading title.
 */
export function stripModulePrefix(title: string): string {
  return (
    title
      .replace(/^(?:unit|module|chapter|co)\s*[\divx]+[:\-–]\s*/i, "")
      .trim() || title
  );
}

export interface SyllabusStats {
  total: number;
  done: { count: number; pct: number };
  partial: { count: number; pct: number };
  barely: { count: number; pct: number };
  outOfScope: { count: number; pct: number };
  untouched: { count: number; pct: number };
}

/**
 * Calculates completion stats across all topics in a syllabus.
 * Top-level modules and parent topics are counted, and their status
 * cascades down to untouched child topics so marking a module has a major contribution.
 * Out-of-scope topics are excluded from the in-scope denominator for completion percentages.
 */
export function calculateSyllabusStats(items: SyllabusItem[]): SyllabusStats {
  let done = 0;
  let partial = 0;
  let barely = 0;
  let outOfScope = 0;
  let untouched = 0;
  let total = 0;

  const countNode = (status: TopicStatus) => {
    total++;
    if (status === "done") done++;
    else if (status === "partial") partial++;
    else if (status === "barely") barely++;
    else if (status === "out_of_scope") outOfScope++;
    else untouched++;
  };

  const traverse = (node: SyllabusItem, inheritedStatus?: TopicStatus) => {
    const effectiveStatus =
      node.status !== "untouched"
        ? node.status
        : inheritedStatus || "untouched";

    countNode(effectiveStatus);

    if (node.children && node.children.length > 0) {
      for (const child of node.children) {
        traverse(child, effectiveStatus);
      }
    }
  };

  for (const item of items) {
    traverse(item, item.status);
  }

  if (total === 0) {
    return {
      total: 0,
      done: { count: 0, pct: 0 },
      partial: { count: 0, pct: 0 },
      barely: { count: 0, pct: 0 },
      outOfScope: { count: 0, pct: 0 },
      untouched: { count: 0, pct: 0 },
    };
  }

  const inScopeTotal = total - outOfScope;
  const pctInScope = (count: number) =>
    inScopeTotal > 0 ? Math.round((count / inScopeTotal) * 100) : 0;

  return {
    total,
    done: { count: done, pct: pctInScope(done) },
    partial: { count: partial, pct: pctInScope(partial) },
    barely: { count: barely, pct: pctInScope(barely) },
    outOfScope: { count: outOfScope, pct: Math.round((outOfScope / total) * 100) },
    untouched: { count: untouched, pct: pctInScope(untouched) },
  };
}

/**
 * Recursively searches for an item in the syllabus tree by ID
 */
export function findItemById(
  items: SyllabusItem[],
  id: string,
): SyllabusItem | null {
  for (const item of items) {
    if (item.id === id) return item;
    if (item.children) {
      const found = findItemById(item.children, id);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Recursively searches for the direct parent of an item in the syllabus tree by ID
 */
export function findParentItem(
  items: SyllabusItem[],
  childId: string,
  currentParent: SyllabusItem | null = null,
): SyllabusItem | null {
  for (const item of items) {
    if (item.id === childId) {
      return currentParent;
    }
    if (item.children && item.children.length > 0) {
      const found = findParentItem(item.children, childId, item);
      if (found !== null) return found;
    }
  }
  return null;
}

/**
 * Recursively updates an item in the syllabus tree immutably
 */
export function updateItemInTree(
  items: SyllabusItem[],
  id: string,
  updater: (item: SyllabusItem) => SyllabusItem,
): SyllabusItem[] {
  return items.map((item) => {
    if (item.id === id) {
      return updater(item);
    }
    if (item.children) {
      return {
        ...item,
        children: updateItemInTree(item.children, id, updater),
      };
    }
    return item;
  });
}

/**
 * Recursively deletes an item from the syllabus tree by ID
 */
export function deleteItemFromTree(
  items: SyllabusItem[],
  id: string,
): SyllabusItem[] {
  return items
    .filter((item) => item.id !== id)
    .map((item) => {
      if (item.children) {
        return {
          ...item,
          children: deleteItemFromTree(item.children, id),
        };
      }
      return item;
    });
}

/**
 * Adds an item to the syllabus tree immutably
 */
export function addItemToTree(
  items: SyllabusItem[],
  parentId: string | null,
  newItem: SyllabusItem,
): SyllabusItem[] {
  if (!parentId) {
    return [...items, newItem];
  }

  return items.map((item) => {
    if (item.id === parentId) {
      return {
        ...item,
        isExpanded: true,
        children: [...(item.children || []), newItem],
      };
    }
    if (item.children) {
      return {
        ...item,
        children: addItemToTree(item.children, parentId, newItem),
      };
    }
    return item;
  });
}

export type TreeDropPosition = "before" | "after" | "inside";

interface TreeItemLocation {
  parentId: string | null;
  index: number;
  siblings: SyllabusItem[];
}

function findItemLocation(
  items: SyllabusItem[],
  id: string,
  parentId: string | null = null,
): TreeItemLocation | null {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.id === id) {
      return { parentId, index: i, siblings: items };
    }
    if (item.children && item.children.length > 0) {
      const found = findItemLocation(item.children, id, item.id);
      if (found) return found;
    }
  }
  return null;
}

function removeItemClean(items: SyllabusItem[], id: string): SyllabusItem[] {
  let changed = false;
  const result: SyllabusItem[] = [];

  for (const item of items) {
    if (item.id === id) {
      changed = true;
      continue;
    }
    if (item.children && item.children.length > 0) {
      const nextChildren = removeItemClean(item.children, id);
      if (nextChildren !== item.children) {
        changed = true;
        if (nextChildren.length > 0) {
          result.push({ ...item, children: nextChildren });
        } else {
          const { children: _omit, ...rest } = item;
          result.push(rest);
        }
        continue;
      }
    }
    result.push(item);
  }

  return changed ? result : items;
}

function insertItemRelative(
  items: SyllabusItem[],
  targetId: string,
  nodeToInsert: SyllabusItem,
  position: TreeDropPosition,
): SyllabusItem[] {
  let changed = false;
  const result: SyllabusItem[] = [];

  for (const item of items) {
    if (item.id === targetId) {
      changed = true;
      if (position === "before") {
        result.push(nodeToInsert, item);
      } else if (position === "after") {
        result.push(item, nodeToInsert);
      } else {
        result.push({
          ...item,
          isExpanded: true,
          children: [...(item.children || []), nodeToInsert],
        });
      }
      continue;
    }
    if (item.children && item.children.length > 0) {
      const nextChildren = insertItemRelative(
        item.children,
        targetId,
        nodeToInsert,
        position,
      );
      if (nextChildren !== item.children) {
        changed = true;
        result.push({ ...item, children: nextChildren });
        continue;
      }
    }
    result.push(item);
  }

  return changed ? result : items;
}

/**
 * Returns true if candidateId equals ancestorId or exists anywhere within ancestor's subtree.
 */
export function isDescendantOf(
  items: SyllabusItem[],
  ancestorId: string,
  candidateId: string,
): boolean {
  if (ancestorId === candidateId) return true;
  const ancestor = findItemById(items, ancestorId);
  if (!ancestor?.children || ancestor.children.length === 0) return false;
  return findItemById(ancestor.children, candidateId) !== null;
}

/**
 * Moves sourceId relative to targetId ("before", "after", or "inside") immutably.
 * Returns the original items reference for invalid or no-op moves.
 */
export function moveItemInTree(
  items: SyllabusItem[],
  sourceId: string,
  targetId: string,
  position: TreeDropPosition,
): SyllabusItem[] {
  if (!sourceId || !targetId || sourceId === targetId) return items;

  const sourceNode = findItemById(items, sourceId);
  const targetNode = findItemById(items, targetId);
  if (!sourceNode || !targetNode) return items;
  if (isDescendantOf(items, sourceId, targetId)) return items;

  const srcLoc = findItemLocation(items, sourceId);
  const tgtLoc = findItemLocation(items, targetId);
  if (!srcLoc || !tgtLoc) return items;

  if (
    position === "before" &&
    srcLoc.parentId === tgtLoc.parentId &&
    srcLoc.index === tgtLoc.index - 1
  ) {
    return items;
  }
  if (
    position === "after" &&
    srcLoc.parentId === tgtLoc.parentId &&
    srcLoc.index === tgtLoc.index + 1
  ) {
    return items;
  }
  if (
    position === "inside" &&
    srcLoc.parentId === targetId &&
    srcLoc.index === (targetNode.children?.length ?? 0) - 1
  ) {
    return items;
  }

  const withoutSource = removeItemClean(items, sourceId);
  return insertItemRelative(withoutSource, targetId, sourceNode, position);
}

/**
 * Swaps an item with its adjacent sibling (-1 = up, 1 = down) immutably.
 * Returns the original items reference if the item is missing or at a boundary.
 */
export function moveItemByOffset(
  items: SyllabusItem[],
  itemId: string,
  direction: -1 | 1,
): SyllabusItem[] {
  const directIdx = items.findIndex((item) => item.id === itemId);
  if (directIdx !== -1) {
    const targetIdx = directIdx + direction;
    if (targetIdx < 0 || targetIdx >= items.length) {
      return items;
    }
    const next = [...items];
    [next[directIdx], next[targetIdx]] = [next[targetIdx], next[directIdx]];
    return next;
  }

  let changed = false;
  const next = items.map((item) => {
    if (!item.children || item.children.length === 0) return item;
    const nextChildren = moveItemByOffset(item.children, itemId, direction);
    if (nextChildren !== item.children) {
      changed = true;
      return { ...item, children: nextChildren };
    }
    return item;
  });

  return changed ? next : items;
}

interface PermissionFileHandle extends FileSystemFileHandle {
  queryPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
}

const fileHandleCache = new Map<string, FileSystemFileHandle>();

export async function rememberSyllabusFileHandle(
  syllabusId: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  if (!syllabusId || !handle) return;
  fileHandleCache.set(syllabusId, handle);
  await dbPutFileHandle(syllabusId, handle);
}

export async function preloadSyllabusFileHandle(
  syllabusId: string,
): Promise<void> {
  if (!syllabusId || fileHandleCache.has(syllabusId)) return;
  const handle = await dbGetFileHandle(syllabusId);
  if (handle) {
    fileHandleCache.set(syllabusId, handle);
  }
}

export async function forgetSyllabusFileHandle(
  syllabusId: string,
): Promise<void> {
  if (!syllabusId) return;
  fileHandleCache.delete(syllabusId);
  await dbDeleteFileHandle(syllabusId);
}

export interface SaveSyllabusResult {
  saved: boolean;
  fileName?: string;
  cancelled?: boolean;
}

type WritePermissionResult = "granted" | "dismissed" | "denied";

async function ensureWritePermission(
  handle: FileSystemFileHandle,
): Promise<WritePermissionResult> {
  const permHandle = handle as PermissionFileHandle;
  try {
    if (typeof permHandle.queryPermission === "function") {
      const state = await permHandle.queryPermission({ mode: "readwrite" });
      if (state === "granted") return "granted";
      if (state === "denied") return "denied";
    }
    if (typeof permHandle.requestPermission === "function") {
      const next = await permHandle.requestPermission({ mode: "readwrite" });
      return next === "granted" ? "granted" : "dismissed";
    }
    return "granted";
  } catch {
    return "denied";
  }
}

async function writeBlobToHandle(
  handle: FileSystemFileHandle,
  blob: Blob,
): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

function triggerDownloadFallback(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = fileName;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Saves the syllabus archive to a previously chosen device file handle (when available and not forced),
 * or prompts the native Save File picker / falls back to browser download.
 */
export async function saveSyllabusToDevice(
  syllabus: SyllabusData,
  options?: { forcePicker?: boolean; beforeBuild?: () => Promise<void> },
): Promise<SaveSyllabusResult> {
  if (typeof window === "undefined") return { saved: false };

  const safeTitle = (syllabus.fileName || "syllabus")
    .trim()
    .replace(/[^a-zA-Z0-9_\-\s]/g, "")
    .replace(/\s+/g, "_");
  const fileName = `${safeTitle}.theseus`;

  // Acquire and authorize target FileSystemFileHandle BEFORE any heavy async work
  // so transient user activation stays valid for requestPermission / showSaveFilePicker.
  let targetHandle: FileSystemFileHandle | null = null;

  if (!options?.forcePicker && syllabus.id) {
    let existingHandle = fileHandleCache.get(syllabus.id) ?? null;
    if (!existingHandle) {
      existingHandle = await dbGetFileHandle(syllabus.id);
      if (existingHandle) {
        fileHandleCache.set(syllabus.id, existingHandle);
      }
    }

    if (existingHandle) {
      const perm = await ensureWritePermission(existingHandle);
      if (perm === "granted") {
        targetHandle = existingHandle;
      } else if (perm === "dismissed") {
        return { saved: false, cancelled: true };
      }
    }
  }

  if (!targetHandle && "showSaveFilePicker" in window) {
    try {
      const handle: FileSystemFileHandle = await (window as any).showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: "Theseus Syllabus Archive (*.theseus)",
            accept: {
              "application/zip": [".theseus"],
            },
          },
        ],
      });
      targetHandle = handle;
      if (syllabus.id) {
        fileHandleCache.set(syllabus.id, handle);
        void dbPutFileHandle(syllabus.id, handle);
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        // User explicitly cancelled the file picker dialog
        return { saved: false, cancelled: true };
      }
      // If picker is blocked/unavailable, fall through to browser download
    }
  }

  if (options?.beforeBuild) {
    await options.beforeBuild();
  }

  const { buildTheseusArchiveBlob } = await import("./archive");
  const archiveBlob = await buildTheseusArchiveBlob(syllabus);

  if (targetHandle) {
    try {
      await writeBlobToHandle(targetHandle, archiveBlob);
      return { saved: true, fileName: targetHandle.name || fileName };
    } catch (err: any) {
      if (err?.name === "NotFoundError" && syllabus.id) {
        void forgetSyllabusFileHandle(syllabus.id);
      }
      triggerDownloadFallback(archiveBlob, fileName);
      return { saved: true, fileName };
    }
  }

  triggerDownloadFallback(archiveBlob, fileName);
  return { saved: true, fileName };
}

/**
 * Exports syllabus data (tree + notes + binary image assets) to a local ZIP-based .theseus file.
 */
export async function exportSyllabusAsFile(
  syllabus: SyllabusData,
): Promise<void> {
  await saveSyllabusToDevice(syllabus, { forcePicker: true });
}

