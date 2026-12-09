import { useState, useCallback } from "react";
import { SyllabusItem, TopicStatus } from "@/types/syllabus";

interface TreeSnapshotNode {
  id: string;
  title: string;
  status: TopicStatus;
  isExpanded?: boolean;
  hasNote?: boolean;
  children?: TreeSnapshotNode[];
}

function extractTreeSnapshot(items: SyllabusItem[]): TreeSnapshotNode[] {
  return items.map((it) => ({
    id: it.id,
    title: it.title,
    status: it.status,
    isExpanded: it.isExpanded,
    hasNote: it.hasNote,
    children: it.children ? extractTreeSnapshot(it.children) : undefined,
  }));
}

export function restoreTreeFromSnapshot(
  snapshot: TreeSnapshotNode[],
): SyllabusItem[] {
  function apply(nodes: TreeSnapshotNode[]): SyllabusItem[] {
    return nodes.map((n) => ({
      id: n.id,
      title: n.title,
      status: n.status,
      isExpanded: n.isExpanded ?? true,
      hasNote: Boolean(n.hasNote),
      children: n.children ? apply(n.children) : undefined,
    }));
  }

  return apply(snapshot);
}

/**
 * Manages lightweight structural undo/redo history for the syllabus tree.
 * Topic notes are stored separately in IndexedDB and remain preserved by topic ID.
 */
export function useTreeHistory(
  onApplyItems: (restoredItems: SyllabusItem[]) => void,
) {
  const [historyPast, setHistoryPast] = useState<TreeSnapshotNode[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<TreeSnapshotNode[][]>([]);

  const pushTreeHistory = useCallback((currentItems: SyllabusItem[]) => {
    const snapshot = extractTreeSnapshot(currentItems);
    setHistoryPast((prev) => [snapshot, ...prev.slice(0, 49)]);
    setHistoryFuture([]);
  }, []);

  const undo = useCallback(
    (currentItems: SyllabusItem[]) => {
      if (historyPast.length === 0) return;
      const [prevSnapshot, ...remainingPast] = historyPast;
      setHistoryFuture((prev) => [extractTreeSnapshot(currentItems), ...prev]);
      setHistoryPast(remainingPast);
      onApplyItems(restoreTreeFromSnapshot(prevSnapshot));
    },
    [historyPast, onApplyItems],
  );

  const redo = useCallback(
    (currentItems: SyllabusItem[]) => {
      if (historyFuture.length === 0) return;
      const [nextSnapshot, ...remainingFuture] = historyFuture;
      setHistoryPast((prev) => [extractTreeSnapshot(currentItems), ...prev]);
      setHistoryFuture(remainingFuture);
      onApplyItems(restoreTreeFromSnapshot(nextSnapshot));
    },
    [historyFuture, onApplyItems],
  );

  return {
    canUndo: historyPast.length > 0,
    canRedo: historyFuture.length > 0,
    pushTreeHistory,
    undo,
    redo,
  };
}
