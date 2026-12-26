"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";
import type { AnchoredComment } from "@/types/syllabus";
import {
  MessageSquare,
  MessageSquarePlus,
  X,
  Pencil,
  Trash2,
  Send,
  Check,
} from "lucide-react";
import {
  computeAllTargetOccurrences,
  formatCommentTimestamp,
  groupCommentsByTarget,
  normalizeAnchorText,
  type CommentTargetDescriptor,
  type MappedTargetStatus,
  type PositionedCommentTarget,
} from "@/lib/noteComments";
import {
  SectionCollapsePluginKey,
  computeTopLevelBlocks,
} from "./extensions/sectionCollapse";

export interface OpenCommentRequest {
  pos: number;
  anchorText?: string;
  nonce: number;
}

export interface BlockCommentsProps {
  editor: Editor | null;
  wrapperRef: React.RefObject<HTMLDivElement | null>;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  comments: AnchoredComment[];
  onChangeComments: (next: AnchoredComment[]) => void;
  isReadingMode?: boolean;
  openRequest?: OpenCommentRequest | null;
}

interface ResolvedTarget extends CommentTargetDescriptor {
  pos: number;
  end: number;
  dom: HTMLElement;
  rect: DOMRect;
  isInlineMedia: boolean;
  occurrence: number;
}

interface ActivePopoverState {
  targetIndex: number;
  anchorTextOverride?: string;
  coords: { top: number; left: number };
}

const TARGET_LABELS: Record<string, string> = {
  paragraph: "Text",
  heading: "Heading",
  listItem: "List item",
  taskItem: "Task",
  image: "Image",
  youtube: "Video",
  codeBlock: "Code",
  table: "Table",
  mathNode: "Formula",
  blockquote: "Quote",
  braceGroup: "Brace group",
  definitionList: "Definition",
  horizontalRule: "Divider",
};

const TALL_OR_MEDIA_TYPES = new Set([
  "image",
  "youtube",
  "codeBlock",
  "table",
  "mathNode",
  "blockquote",
  "braceGroup",
  "definitionList",
]);

function resolveTargetDom(editor: Editor, pos: number): HTMLElement | null {
  try {
    const domNode = editor.view.nodeDOM(pos);
    if (domNode instanceof HTMLElement) return domNode;
    const domInfo = editor.view.domAtPos(pos + 1);
    const el =
      domInfo.node instanceof HTMLElement
        ? domInfo.node
        : domInfo.node.parentElement;
    if (el && editor.view.dom.contains(el)) return el;
  } catch {}
  return null;
}

export function extractNodeSummaryText(node: any): string {
  if (!node) return "";
  const typeName = node.type?.name;
  if (typeName === "image") {
    return normalizeAnchorText(node.attrs?.alt || node.attrs?.title || "");
  }
  if (typeName === "youtube") {
    return normalizeAnchorText(node.attrs?.title || node.attrs?.src || "");
  }
  if (typeName === "mathNode") {
    return normalizeAnchorText(node.attrs?.latex || "");
  }
  if (typeName === "horizontalRule") {
    return "";
  }
  if (typeName === "listItem" || typeName === "taskItem") {
    const firstChild = node.firstChild;
    if (firstChild) {
      return normalizeAnchorText(firstChild.textContent || "");
    }
  }
  return normalizeAnchorText(node.textContent || "");
}

export function extractNodeMediaSrc(node: any): string | undefined {
  if (!node) return undefined;
  const typeName = node.type?.name;
  if (typeName === "image" || typeName === "youtube") {
    const src = String(node.attrs?.src || "").trim();
    return src || undefined;
  }
  return undefined;
}

/**
 * Extracts all commentable targets from a ProseMirror document without querying the DOM,
 * so collapsed sections and hidden editors are never misclassified as deleted.
 */
export function extractDocCommentTargets(doc: any): PositionedCommentTarget[] {
  if (!doc) return [];
  const topBlocks = computeTopLevelBlocks(doc);
  const targets: PositionedCommentTarget[] = [];

  const pushNode = (pos: number, end: number, node: any) => {
    const targetType = node.type.name as string;
    const text = extractNodeSummaryText(node);
    const src = extractNodeMediaSrc(node);

    if (targetType === "paragraph" && !text && node.childCount === 0) {
      return;
    }

    targets.push({ targetType, text, src, pos, end });
  };

  for (const top of topBlocks) {
    const typeName = top.node.type.name;

    if (
      typeName === "bulletList" ||
      typeName === "orderedList" ||
      typeName === "taskList" ||
      typeName === "imageRow"
    ) {
      let childOffset = top.pos + 1;
      for (let j = 0; j < top.node.childCount; j++) {
        const child = top.node.child(j);
        pushNode(childOffset, childOffset + child.nodeSize, child);
        childOffset += child.nodeSize;
      }
      continue;
    }

    pushNode(top.pos, top.end, top.node);
  }

  return targets;
}

/**
 * Maps a target's `[pos, end]` span through a ProseMirror transaction to determine whether
 * it survived (`alive`), was cleared (`emptied`), or was removed/replaced (`deleted`).
 */
export function inspectMappedTargetStatus(
  transaction: any,
  oldTarget: PositionedCommentTarget,
): MappedTargetStatus {
  const mappedStart = transaction.mapping.mapResult(oldTarget.pos, 1);
  const mappedEnd = transaction.mapping.mapResult(oldTarget.end, -1);
  if (
    (mappedStart.deleted && mappedEnd.deleted) ||
    mappedStart.pos >= mappedEnd.pos
  ) {
    return "deleted";
  }

  const mappedNode = transaction.doc.nodeAt(mappedStart.pos);
  if (!mappedNode) return "deleted";

  if (oldTarget.targetType === "image" || oldTarget.targetType === "youtube") {
    if (
      mappedNode.type.name !== oldTarget.targetType ||
      extractNodeMediaSrc(mappedNode) !== oldTarget.src
    ) {
      return "deleted";
    }
    return "alive";
  }

  if (
    !extractNodeSummaryText(mappedNode) &&
    !extractNodeMediaSrc(mappedNode) &&
    oldTarget.targetType !== "horizontalRule"
  ) {
    return "emptied";
  }

  return "alive";
}

/**
 * Returns `true` when every step in `transaction` is a pure deletion shrinking the doc
 * and at least one step overlaps `[oldTarget.pos, oldTarget.end]`.
 */
export function isPureDeletionInTarget(
  transaction: any,
  oldTarget: PositionedCommentTarget,
): boolean {
  const steps = transaction?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return false;
  if (transaction.doc.content.size >= transaction.before.content.size) {
    return false;
  }

  let overlapsTarget = false;
  for (const step of steps) {
    if (
      typeof step.from !== "number" ||
      typeof step.to !== "number" ||
      step.to <= step.from ||
      (step.slice && step.slice.size > 0)
    ) {
      return false;
    }
    if (step.from < oldTarget.end && step.to > oldTarget.pos) {
      overlapsTarget = true;
    }
  }

  return overlapsTarget;
}

function collectCommentTargets(editor: Editor): ResolvedTarget[] {
  if (!editor || editor.isDestroyed) return [];
  const { doc } = editor.state;
  const collapseState = SectionCollapsePluginKey.getState(editor.state);
  const collapsed = collapseState?.collapsed;
  const topBlocks = computeTopLevelBlocks(doc);
  const targets: ResolvedTarget[] = [];

  const pushTarget = (
    pos: number,
    end: number,
    node: any,
    isInlineMedia = false,
  ) => {
    const dom = resolveTargetDom(editor, pos);
    if (!dom || dom.classList.contains("theseus-section-hidden")) return;
    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const targetType = node.type.name as string;
    const text = extractNodeSummaryText(node);
    const src = extractNodeMediaSrc(node);

    // Skip completely empty blank paragraphs
    if (
      targetType === "paragraph" &&
      !text &&
      node.childCount === 0
    ) {
      return;
    }

    targets.push({
      targetType,
      text,
      src,
      pos,
      end,
      dom,
      rect,
      isInlineMedia,
      occurrence: 0,
    });
  };

  for (let i = 0; i < topBlocks.length; i++) {
    const top = topBlocks[i];
    if (collapsed && i > 0) {
      const dom = resolveTargetDom(editor, top.pos);
      if (dom?.classList.contains("theseus-section-hidden")) continue;
    }

    const typeName = top.node.type.name;

    if (
      typeName === "bulletList" ||
      typeName === "orderedList" ||
      typeName === "taskList"
    ) {
      let itemOffset = top.pos + 1;
      for (let j = 0; j < top.node.childCount; j++) {
        const child = top.node.child(j);
        pushTarget(itemOffset, itemOffset + child.nodeSize, child);
        itemOffset += child.nodeSize;
      }
      continue;
    }

    if (typeName === "imageRow") {
      let childOffset = top.pos + 1;
      for (let j = 0; j < top.node.childCount; j++) {
        const child = top.node.child(j);
        pushTarget(childOffset, childOffset + child.nodeSize, child, true);
        childOffset += child.nodeSize;
      }
      continue;
    }

    pushTarget(top.pos, top.end, top.node);
  }

  // Single O(N) pass to assign occurrence indices across all targets
  const occurrences = computeAllTargetOccurrences(targets);
  for (let i = 0; i < targets.length; i++) {
    targets[i].occurrence = occurrences[i];
  }

  return targets;
}

function clampPopoverCoords(
  anchorRect: DOMRect,
  popoverWidth = 288,
  estimatedHeight = 220,
): { top: number; left: number } {
  const padding = 12;
  let left = anchorRect.right - popoverWidth;
  if (anchorRect.right + popoverWidth + 12 <= window.innerWidth) {
    left = anchorRect.right + 8;
  } else if (left < padding) {
    left = padding;
  }
  left = Math.max(padding, Math.min(left, window.innerWidth - popoverWidth - padding));

  let top = anchorRect.top;
  if (top + estimatedHeight > window.innerHeight - padding) {
    top = Math.max(padding, window.innerHeight - estimatedHeight - padding);
  }
  top = Math.max(padding, top);

  return { top: Math.round(top), left: Math.round(left) };
}

function computeButtonStyle(
  target: ResolvedTarget,
  wrapperRect: DOMRect,
): React.CSSProperties {
  if (target.isInlineMedia) {
    return {
      position: "absolute",
      left: `${Math.max(4, target.rect.right - wrapperRect.left - 34)}px`,
      top: `${Math.max(0, target.rect.top - wrapperRect.top + 8)}px`,
      zIndex: 25,
    };
  }

  const isTallOrMedia = TALL_OR_MEDIA_TYPES.has(target.targetType);
  const topOffset = isTallOrMedia
    ? target.rect.top - wrapperRect.top + 4
    : target.rect.top - wrapperRect.top + Math.max(0, (target.rect.height - 26) / 2);

  return {
    position: "absolute",
    right: "0.25rem",
    top: `${Math.max(0, Math.round(topOffset))}px`,
    zIndex: 20,
  };
}

export const BlockComments: React.FC<BlockCommentsProps> = ({
  editor,
  wrapperRef,
  scrollContainerRef,
  comments,
  onChangeComments,
  isReadingMode = false,
  openRequest = null,
}) => {
  const [targets, setTargets] = useState<ResolvedTarget[]>([]);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [tooltipCoords, setTooltipCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [activePopover, setActivePopover] = useState<ActivePopoverState | null>(
    null,
  );
  const [draftText, setDraftText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [orphansPopoverCoords, setOrphansPopoverCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);

  const popoverRef = useRef<HTMLDivElement>(null);
  const orphansPopoverRef = useRef<HTMLDivElement>(null);
  const orphansTriggerRef = useRef<HTMLButtonElement>(null);
  const draftInputRef = useRef<HTMLTextAreaElement>(null);
  const lastNonceRef = useRef<number | null>(null);
  const hoverButtonActiveRef = useRef<boolean>(false);
  const targetsRef = useRef<ResolvedTarget[]>([]);
  targetsRef.current = targets;
  const hoveredIdxRef = useRef<number | null>(null);
  hoveredIdxRef.current = hoveredIdx;

  const refreshTargets = useCallback(() => {
    if (!editor || editor.isDestroyed || !wrapperRef.current) {
      setTargets([]);
      return;
    }
    setTargets(collectCommentTargets(editor));
  }, [editor, wrapperRef]);

  // Keep target positions synced with editor updates, scrolling, and resizing
  useEffect(() => {
    if (!editor) return;
    let rafId = 0;
    const schedule = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(refreshTargets);
    };

    const onTransaction = ({ transaction }: { transaction: any }) => {
      if (
        transaction?.docChanged ||
        Boolean(transaction?.getMeta?.(SectionCollapsePluginKey))
      ) {
        schedule();
      }
    };

    schedule();
    editor.on("update", schedule);
    editor.on("transaction", onTransaction);

    const scrollEl = scrollContainerRef.current;
    scrollEl?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);

    const wrapper = wrapperRef.current;
    const resizeObserver =
      wrapper && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(schedule)
        : null;
    if (wrapper && resizeObserver) {
      resizeObserver.observe(wrapper);
    }

    return () => {
      cancelAnimationFrame(rafId);
      editor.off("update", schedule);
      editor.off("transaction", onTransaction);
      scrollEl?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      resizeObserver?.disconnect();
    };
  }, [editor, refreshTargets, scrollContainerRef, wrapperRef]);

  // Track hovered target inside the editor wrapper (edit mode only)
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || !editor || isReadingMode) {
      setHoveredIdx(null);
      return;
    }

    let rafId = 0;
    let pendingEvent: {
      target: EventTarget | null;
      clientX: number;
      clientY: number;
    } | null = null;

    const resolveHoveredTarget = () => {
      rafId = 0;
      const ev = pendingEvent;
      pendingEvent = null;
      if (!ev || hoverButtonActiveRef.current || activePopover !== null) return;

      const list = targetsRef.current;
      const eventNode = ev.target instanceof Node ? ev.target : null;
      let bestIdx: number | null = null;
      let bestArea = Infinity;

      // Fast path: direct DOM containment against cached targets
      if (eventNode) {
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          if (t.dom.contains(eventNode)) {
            const area = Math.max(1, t.rect.width * t.rect.height);
            if (area < bestArea) {
              bestArea = area;
              bestIdx = i;
            }
          }
        }
      }

      // Fallback: Y-band hit-test for the right gutter or margins outside direct target nodes
      if (bestIdx === null) {
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          const r = t.dom.getBoundingClientRect();
          const rightBound = t.isInlineMedia ? r.right + 4 : r.right + 56;
          const leftBound = t.isInlineMedia ? r.left - 4 : r.left - 16;
          if (
            ev.clientY >= r.top - 3 &&
            ev.clientY <= r.bottom + 3 &&
            ev.clientX >= leftBound &&
            ev.clientX <= rightBound
          ) {
            const area = Math.max(1, r.width * r.height);
            if (area < bestArea) {
              bestArea = area;
              bestIdx = i;
            }
          }
        }
      }

      if (bestIdx !== hoveredIdxRef.current) {
        setHoveredIdx(bestIdx);
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (hoverButtonActiveRef.current || activePopover !== null) return;
      pendingEvent = {
        target: e.target,
        clientX: e.clientX,
        clientY: e.clientY,
      };
      if (!rafId) {
        rafId = requestAnimationFrame(resolveHoveredTarget);
      }
    };

    const handleMouseLeave = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      pendingEvent = null;
      if (hoverButtonActiveRef.current || activePopover !== null) return;
      if (hoveredIdxRef.current !== null) {
        setHoveredIdx(null);
      }
      setTooltipCoords(null);
    };

    wrapper.addEventListener("mousemove", handleMouseMove);
    wrapper.addEventListener("mouseleave", handleMouseLeave);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      wrapper.removeEventListener("mousemove", handleMouseMove);
      wrapper.removeEventListener("mouseleave", handleMouseLeave);
    };
  }, [editor, wrapperRef, isReadingMode, activePopover]);

  // Handle programmatic open requests (e.g. from FloatingTextMenu on selected text)
  useEffect(() => {
    if (!openRequest || !editor || openRequest.nonce === lastNonceRef.current) {
      return;
    }
    lastNonceRef.current = openRequest.nonce;

    const fresh = collectCommentTargets(editor);
    setTargets(fresh);

    let matchIdx = fresh.findIndex(
      (t) => openRequest.pos >= t.pos && openRequest.pos <= t.end,
    );
    if (matchIdx === -1 && fresh.length > 0) {
      matchIdx = 0;
    }
    if (matchIdx === -1) return;

    const target = fresh[matchIdx];
    setHoveredIdx(matchIdx);
    setTooltipCoords(null);
    setEditingId(null);
    setEditingText("");
    setDraftText("");
    setActivePopover({
      targetIndex: matchIdx,
      anchorTextOverride: openRequest.anchorText
        ? normalizeAnchorText(openRequest.anchorText)
        : undefined,
      coords: clampPopoverCoords(target.rect),
    });
  }, [openRequest, editor]);

  // Close active target popover if its target was removed from the doc
  useEffect(() => {
    if (activePopover !== null && !targets[activePopover.targetIndex]) {
      setActivePopover(null);
      setEditingId(null);
      setEditingText("");
    }
  }, [activePopover, targets]);

  // Autofocus draft input when popover opens
  useEffect(() => {
    if (activePopover) {
      requestAnimationFrame(() => draftInputRef.current?.focus());
    }
  }, [activePopover]);

  // Dismiss target/orphans popovers on Escape or outside click
  useEffect(() => {
    if (!activePopover && !orphansPopoverCoords) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (editingId) {
          setEditingId(null);
          setEditingText("");
        } else if (activePopover) {
          setActivePopover(null);
        } else {
          setOrphansPopoverCoords(null);
        }
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        popoverRef.current?.contains(target) ||
        orphansPopoverRef.current?.contains(target) ||
        target?.closest("[data-comment-trigger]")
      ) {
        return;
      }
      setActivePopover(null);
      setOrphansPopoverCoords(null);
      setEditingId(null);
      setEditingText("");
    };

    window.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [activePopover, orphansPopoverCoords, editingId]);

  const wrapperRect = wrapperRef.current?.getBoundingClientRect();
  const { byTargetIndex, orphans } = groupCommentsByTarget(targets, comments);

  useEffect(() => {
    if (orphansPopoverCoords && orphans.length === 0) {
      setOrphansPopoverCoords(null);
    }
  }, [orphansPopoverCoords, orphans.length]);

  const openPopoverForTarget = (
    idx: number,
    triggerEl: HTMLElement | null,
  ) => {
    const target = targets[idx];
    if (!target) return;
    if (activePopover?.targetIndex === idx) {
      setActivePopover(null);
      return;
    }
    const rect = triggerEl?.getBoundingClientRect() || target.rect;
    setTooltipCoords(null);
    setEditingId(null);
    setEditingText("");
    setDraftText("");
    setActivePopover({
      targetIndex: idx,
      coords: clampPopoverCoords(rect),
    });
  };

  const handleAddComment = () => {
    if (!activePopover) return;
    const trimmed = draftText.trim();
    if (!trimmed) return;
    const target = targets[activePopover.targetIndex];
    if (!target) return;

    const newComment: AnchoredComment = {
      id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      targetType: target.targetType,
      anchorText: activePopover.anchorTextOverride || target.text,
      anchorSrc: target.src,
      occurrence: target.occurrence,
      text: trimmed,
      createdAt: formatCommentTimestamp(),
    };

    onChangeComments([...comments, newComment]);
    setDraftText("");
  };

  const handleSaveEdit = (id: string) => {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    const updated = comments.map((c) =>
      c.id === id
        ? { ...c, text: trimmed, updatedAt: formatCommentTimestamp() }
        : c,
    );
    onChangeComments(updated);
    setEditingId(null);
    setEditingText("");
  };

  const handleDeleteComment = (id: string) => {
    const updated = comments.filter((c) => c.id !== id);
    onChangeComments(updated);
    if (editingId === id) {
      setEditingId(null);
      setEditingText("");
    }
  };

  if (!editor || editor.isDestroyed || !wrapperRect) {
    return null;
  }

  const activeTarget =
    activePopover !== null ? targets[activePopover.targetIndex] : null;
  const activeThread =
    activePopover !== null
      ? byTargetIndex.get(activePopover.targetIndex) || []
      : [];

  return (
    <>
      {/* Persistent comment count badges + hover Comment button */}
      {targets.map((target, idx) => {
        const thread = byTargetIndex.get(idx);
        const count = thread?.length || 0;
        const isHovered = !isReadingMode && hoveredIdx === idx;
        const isOpen = activePopover?.targetIndex === idx;

        if (count === 0 && !isHovered && !isOpen) return null;

        const style = computeButtonStyle(target, wrapperRect);

        return (
          <button
            key={`${target.pos}-${target.targetType}`}
            type="button"
            data-comment-trigger="true"
            contentEditable={false}
            style={style}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseEnter={(e) => {
              hoverButtonActiveRef.current = true;
              setHoveredIdx(idx);
              if (count === 0 && !activePopover) {
                const rect = e.currentTarget.getBoundingClientRect();
                setTooltipCoords({
                  top: Math.max(8, rect.bottom + 6),
                  left: Math.max(8, Math.min(rect.left - 18, window.innerWidth - 96)),
                });
              }
            }}
            onMouseLeave={() => {
              hoverButtonActiveRef.current = false;
              setTooltipCoords(null);
            }}
            onClick={(e) => {
              e.stopPropagation();
              openPopoverForTarget(idx, e.currentTarget);
            }}
            aria-label={
              count > 0
                ? `${count} comment${count === 1 ? "" : "s"}`
                : "Add comment"
            }
            className={
              count > 0
                ? `h-6 min-w-6 px-1.5 inline-flex items-center justify-center gap-1 rounded-md border text-[11px] font-medium select-none transition-colors cursor-pointer ${
                    isOpen
                      ? "bg-card border-foreground/30 text-foreground"
                      : "bg-subtle border-border text-foreground-subtle hover:text-foreground hover:bg-card"
                  }`
                : "w-7 h-7 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-subtle select-none transition-colors cursor-pointer"
            }
          >
            {count > 0 ? (
              <>
                <MessageSquare className="w-3 h-3 shrink-0" />
                <span className="leading-none">{count}</span>
              </>
            ) : (
              <MessageSquarePlus className="w-4 h-4 shrink-0" />
            )}
          </button>
        );
      })}

      {/* Minimal hover tooltip ("Comment") */}
      {tooltipCoords &&
        !activePopover &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-floating-editor-ui="true"
            style={{
              position: "fixed",
              top: `${tooltipCoords.top}px`,
              left: `${tooltipCoords.left}px`,
              zIndex: 9998,
            }}
            className="px-2 py-1 rounded-md bg-card border border-border text-[11px] text-foreground font-manrope pointer-events-none select-none"
          >
            Comment
          </div>,
          document.body,
        )}

      {/* Comment Thread & Composer Popover (Portal, Flat) */}
      {activePopover &&
        activeTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-floating-editor-ui="true"
            style={{
              position: "fixed",
              top: `${activePopover.coords.top}px`,
              left: `${activePopover.coords.left}px`,
              zIndex: 9999,
            }}
            className="w-72 max-w-[calc(100vw-1.5rem)] bg-card border border-border rounded-xl text-xs text-foreground font-manrope overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-subtle">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-foreground leading-tight">
                  {TARGET_LABELS[activeTarget.targetType] || "Comment"}
                </div>
                {(activePopover.anchorTextOverride || activeTarget.text) && (
                  <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                    {activePopover.anchorTextOverride || activeTarget.text}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setActivePopover(null);
                  setEditingId(null);
                  setEditingText("");
                }}
                aria-label="Close comments"
                className="w-6 h-6 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {activeThread.length > 0 && (
              <div className="max-h-56 overflow-y-auto divide-y divide-border-subtle">
                {activeThread.map((comment) => {
                  const isEditing = editingId === comment.id;
                  return (
                    <div
                      key={comment.id}
                      className="px-3 py-2.5 group/cmt"
                    >
                      {isEditing ? (
                        <div className="space-y-1.5">
                          <textarea
                            value={editingText}
                            autoFocus
                            rows={2}
                            onChange={(e) => setEditingText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                handleSaveEdit(comment.id);
                              }
                            }}
                            className="w-full resize-none rounded-lg border border-border bg-subtle px-2 py-1.5 text-xs text-foreground outline-hidden font-manrope"
                          />
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditingText("");
                              }}
                              className="px-2 py-1 rounded-md text-[11px] text-muted-foreground hover:text-foreground hover:bg-subtle cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(comment.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-primary text-primary-foreground text-[11px] font-medium hover:bg-primary-hover cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Save</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs text-foreground whitespace-pre-wrap wrap-break-word leading-relaxed flex-1 m-0">
                              {comment.text}
                            </p>
                            {!isReadingMode && (
                              <div className="flex items-center gap-0.5 opacity-0 group-hover/cmt:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(comment.id);
                                    setEditingText(comment.text);
                                  }}
                                  aria-label="Edit comment"
                                  className="w-5 h-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-subtle cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteComment(comment.id)
                                  }
                                  aria-label="Delete comment"
                                  className="w-5 h-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-1">
                            {comment.updatedAt
                              ? `Edited ${comment.updatedAt}`
                              : comment.createdAt}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {!isReadingMode && (
              <div className="p-2.5 border-t border-border-subtle flex items-end gap-1.5">
                <textarea
                  ref={draftInputRef}
                  rows={1}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleAddComment();
                    }
                  }}
                  placeholder="Add a comment..."
                  className="flex-1 min-w-0 max-h-24 resize-none rounded-lg border border-border bg-subtle px-2.5 py-1.5 text-xs text-foreground placeholder-muted-foreground outline-hidden font-manrope"
                />
                <button
                  type="button"
                  disabled={!draftText.trim()}
                  onClick={handleAddComment}
                  aria-label="Post comment"
                  className={`w-7 h-7 inline-flex items-center justify-center rounded-lg shrink-0 transition-colors ${
                    draftText.trim()
                      ? "bg-primary text-primary-foreground hover:bg-primary-hover cursor-pointer"
                      : "bg-subtle text-muted-foreground/40 cursor-not-allowed"
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}

      {/* Unattached / orphaned comments pill + popover */}
      {orphans.length > 0 && (
        <div
          contentEditable={false}
          className="mt-6 flex justify-end select-none"
        >
          <button
            ref={orphansTriggerRef}
            type="button"
            data-comment-trigger="true"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (orphansPopoverCoords) {
                setOrphansPopoverCoords(null);
                return;
              }
              setActivePopover(null);
              const rect = e.currentTarget.getBoundingClientRect();
              setOrphansPopoverCoords(clampPopoverCoords(rect, 288, 240));
            }}
            className="h-6 px-2 inline-flex items-center gap-1.5 rounded-md bg-subtle border border-border text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-card transition-colors cursor-pointer font-manrope"
          >
            <MessageSquare className="w-3 h-3 shrink-0" />
            <span>{orphans.length} unattached</span>
          </button>
        </div>
      )}

      {orphansPopoverCoords &&
        orphans.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={orphansPopoverRef}
            data-floating-editor-ui="true"
            style={{
              position: "fixed",
              top: `${orphansPopoverCoords.top}px`,
              left: `${orphansPopoverCoords.left}px`,
              zIndex: 9999,
            }}
            className="w-72 max-w-[calc(100vw-1.5rem)] bg-card border border-border rounded-xl text-xs text-foreground font-manrope overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-subtle">
              <div className="text-[11px] font-semibold text-foreground leading-tight">
                Unattached comments
              </div>
              <button
                type="button"
                onClick={() => setOrphansPopoverCoords(null)}
                aria-label="Close unattached comments"
                className="w-6 h-6 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-border-subtle">
              {orphans.map((comment) => (
                <div key={comment.id} className="px-3 py-2.5 group/orphan">
                  <div className="text-[10px] text-muted-foreground truncate mb-1">
                    {comment.anchorText ||
                      TARGET_LABELS[comment.targetType] ||
                      "Comment"}
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-foreground whitespace-pre-wrap wrap-break-word leading-relaxed flex-1 m-0">
                      {comment.text}
                    </p>
                    {!isReadingMode && (
                      <button
                        type="button"
                        onClick={() => handleDeleteComment(comment.id)}
                        aria-label="Delete comment"
                        className="w-5 h-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0 opacity-0 group-hover/orphan:opacity-100 focus-within:opacity-100 transition-opacity"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1">
                    {comment.updatedAt
                      ? `Edited ${comment.updatedAt}`
                      : comment.createdAt}
                  </div>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
