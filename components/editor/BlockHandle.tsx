"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";
import { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import {
  Plus,
  GripVertical,
  Type,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  CheckSquare,
  Quote,
  FileCode,
  ArrowUp,
  ArrowDown,
  Copy,
  Trash2,
} from "lucide-react";
import {
  SectionCollapsePluginKey,
  computeTopLevelBlocks,
  getSectionRange,
} from "./extensions/sectionCollapse";

export interface BlockHandleProps {
  editor: Editor | null;
  wrapperRef: React.RefObject<HTMLDivElement | null>;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

interface AddressableBlock {
  pos: number;
  end: number;
  sectionEnd: number;
  node: PMNode;
  kind: "topLevel" | "listItem" | "taskItem";
  parentPos: number | null;
  parentEnd: number | null;
  parentListType: "bulletList" | "orderedList" | "taskList" | null;
  itemIndex: number;
  siblingCount: number;
  dom: HTMLElement;
  rect: DOMRect;
}

interface DropBoundary {
  kind: "topLevel" | "listItem";
  insertPos: number;
  y: number;
  parentPos: number | null;
  parentListType: "bulletList" | "orderedList" | "taskList" | null;
}

interface DragSelectionGroup {
  blocks: AddressableBlock[];
  kind: "topLevel" | "listItem";
  moveFrom: number;
  moveTo: number;
  parentPos: number | null;
  parentEnd: number | null;
  parentListType: "bulletList" | "orderedList" | "taskList" | null;
  allSiblingsSelected: boolean;
}

interface DragState extends DragSelectionGroup {
  startX: number;
  startY: number;
  active: boolean;
  targetBoundary: DropBoundary | null;
}

function resolveDragBlocks(
  editor: Editor,
  startBlock: AddressableBlock,
): DragSelectionGroup {
  const { selection, doc } = editor.state;
  const fallback: DragSelectionGroup = {
    blocks: [startBlock],
    kind: startBlock.kind === "topLevel" ? "topLevel" : "listItem",
    moveFrom: startBlock.pos,
    moveTo: startBlock.kind === "topLevel" ? startBlock.sectionEnd : startBlock.end,
    parentPos: startBlock.parentPos,
    parentEnd: startBlock.parentEnd,
    parentListType: startBlock.parentListType,
    allSiblingsSelected:
      startBlock.kind !== "topLevel" && startBlock.siblingCount === 1,
  };

  if (selection.empty) return fallback;

  const { from, to } = selection;

  // Case 1: List item selection contained within the same parent list
  if (
    (startBlock.kind === "listItem" || startBlock.kind === "taskItem") &&
    startBlock.parentPos !== null &&
    startBlock.parentEnd !== null &&
    from >= startBlock.parentPos &&
    to <= startBlock.parentEnd
  ) {
    const siblings = collectAddressableBlocks(editor).filter(
      (b) => b.parentPos === startBlock.parentPos,
    );
    const selected = siblings.filter((b) => b.end > from && b.pos < to);
    if (
      selected.length >= 2 &&
      selected.some((b) => b.pos === startBlock.pos)
    ) {
      return {
        blocks: selected,
        kind: "listItem",
        moveFrom: selected[0].pos,
        moveTo: selected[selected.length - 1].end,
        parentPos: startBlock.parentPos,
        parentEnd: startBlock.parentEnd,
        parentListType: startBlock.parentListType,
        allSiblingsSelected: selected.length === startBlock.siblingCount,
      };
    }
    return fallback;
  }

  // Case 2: Selection spans multiple visible top-level blocks
  const topBlocks = computeTopLevelBlocks(doc);
  const collapseState = SectionCollapsePluginKey.getState(editor.state);
  const collapsed = collapseState?.collapsed;
  const visibleTop: AddressableBlock[] = [];
  for (let i = 0; i < topBlocks.length; i++) {
    const top = topBlocks[i];
    const dom = resolveBlockDom(editor, top.pos);
    if (!dom || dom.classList.contains("theseus-section-hidden")) continue;
    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    let sectionEnd = top.end;
    if (top.node.type.name === "heading" && collapsed?.has(top.pos)) {
      sectionEnd = getSectionRange(topBlocks, i).endPos;
    }
    visibleTop.push({
      pos: top.pos,
      end: top.end,
      sectionEnd,
      node: top.node,
      kind: "topLevel",
      parentPos: null,
      parentEnd: null,
      parentListType: null,
      itemIndex: i,
      siblingCount: topBlocks.length,
      dom,
      rect,
    });
  }

  const startTopPos =
    startBlock.kind === "topLevel" ? startBlock.pos : startBlock.parentPos;
  const selectedTop = visibleTop.filter(
    (b) => b.sectionEnd > from && b.pos < to,
  );
  if (
    selectedTop.length >= 2 &&
    startTopPos !== null &&
    selectedTop.some((b) => b.pos === startTopPos)
  ) {
    return {
      blocks: selectedTop,
      kind: "topLevel",
      moveFrom: selectedTop[0].pos,
      moveTo: selectedTop[selectedTop.length - 1].sectionEnd,
      parentPos: null,
      parentEnd: null,
      parentListType: null,
      allSiblingsSelected: false,
    };
  }

  return fallback;
}

function selectMovedRange(
  tr: Editor["state"]["tr"],
  newStart: number,
  newEnd: number,
) {
  const max = tr.doc.content.size;
  const clampedStart = Math.max(0, Math.min(max, newStart));
  const clampedEnd = Math.max(clampedStart, Math.min(max, newEnd));
  const anchor = TextSelection.near(tr.doc.resolve(clampedStart), 1);
  const head = TextSelection.near(tr.doc.resolve(clampedEnd), -1);
  tr.setSelection(TextSelection.create(tr.doc, anchor.from, head.to));
}

type TurnIntoBlockKey =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "codeBlock";

interface TurnIntoOption {
  key: TurnIntoBlockKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TURN_INTO_OPTIONS: TurnIntoOption[] = [
  { key: "paragraph", label: "Text", icon: Type },
  { key: "heading1", label: "Heading 1", icon: Heading1 },
  { key: "heading2", label: "Heading 2", icon: Heading2 },
  { key: "heading3", label: "Heading 3", icon: Heading3 },
  { key: "bulletList", label: "Bullet List", icon: List },
  { key: "orderedList", label: "Numbered List", icon: ListOrdered },
  { key: "taskList", label: "To-do List", icon: CheckSquare },
  { key: "blockquote", label: "Quote", icon: Quote },
  { key: "codeBlock", label: "Code Block", icon: FileCode },
];

const CONVERTIBLE_TYPES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "listItem",
  "taskItem",
]);

function resolveBlockDom(editor: Editor, pos: number): HTMLElement | null {
  try {
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) {
      return dom;
    }
  } catch {}
  return null;
}

function collectAddressableBlocks(editor: Editor): AddressableBlock[] {
  if (!editor || editor.isDestroyed) return [];
  const { doc } = editor.state;
  const collapseState = SectionCollapsePluginKey.getState(editor.state);
  const collapsed = collapseState?.collapsed;
  const topBlocks = computeTopLevelBlocks(doc);
  const result: AddressableBlock[] = [];

  for (let i = 0; i < topBlocks.length; i++) {
    const top = topBlocks[i];
    const dom = resolveBlockDom(editor, top.pos);
    if (!dom) continue;
    if (dom.classList.contains("theseus-section-hidden")) continue;

    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;

    let sectionEnd = top.end;
    if (top.node.type.name === "heading" && collapsed?.has(top.pos)) {
      sectionEnd = getSectionRange(topBlocks, i).endPos;
    }

    const typeName = top.node.type.name;
    if (
      typeName === "bulletList" ||
      typeName === "orderedList" ||
      typeName === "taskList"
    ) {
      let itemOffset = top.pos + 1;
      const siblingCount = top.node.childCount;
      for (let j = 0; j < siblingCount; j++) {
        const child = top.node.child(j);
        const childPos = itemOffset;
        const childEnd = childPos + child.nodeSize;
        itemOffset = childEnd;
        const childDom = resolveBlockDom(editor, childPos);
        if (!childDom) continue;
        const childRect = childDom.getBoundingClientRect();
        if (childRect.width === 0 && childRect.height === 0) continue;

        result.push({
          pos: childPos,
          end: childEnd,
          sectionEnd: childEnd,
          node: child,
          kind: child.type.name === "taskItem" ? "taskItem" : "listItem",
          parentPos: top.pos,
          parentEnd: top.end,
          parentListType: typeName,
          itemIndex: j,
          siblingCount,
          dom: childDom,
          rect: childRect,
        });
      }
      continue;
    }

    result.push({
      pos: top.pos,
      end: top.end,
      sectionEnd,
      node: top.node,
      kind: "topLevel",
      parentPos: null,
      parentEnd: null,
      parentListType: null,
      itemIndex: i,
      siblingCount: topBlocks.length,
      dom,
      rect,
    });
  }

  return result;
}

function collectTopLevelBoundaries(editor: Editor): DropBoundary[] {
  const { doc } = editor.state;
  const topBlocks = computeTopLevelBlocks(doc);
  const collapseState = SectionCollapsePluginKey.getState(editor.state);
  const collapsed = collapseState?.collapsed;
  const visibleTop: Array<{
    pos: number;
    end: number;
    sectionEnd: number;
    rect: DOMRect;
  }> = [];

  for (let i = 0; i < topBlocks.length; i++) {
    const top = topBlocks[i];
    const dom = resolveBlockDom(editor, top.pos);
    if (!dom || dom.classList.contains("theseus-section-hidden")) continue;
    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    let sectionEnd = top.end;
    if (top.node.type.name === "heading" && collapsed?.has(top.pos)) {
      sectionEnd = getSectionRange(topBlocks, i).endPos;
    }
    visibleTop.push({ pos: top.pos, end: top.end, sectionEnd, rect });
  }

  if (visibleTop.length === 0) return [];
  const boundaries: DropBoundary[] = [
    {
      kind: "topLevel",
      insertPos: visibleTop[0].pos,
      y: visibleTop[0].rect.top - 2,
      parentPos: null,
      parentListType: null,
    },
  ];
  for (let i = 0; i < visibleTop.length; i++) {
    const curr = visibleTop[i];
    const next = visibleTop[i + 1];
    const y = next ? (curr.rect.bottom + next.rect.top) / 2 : curr.rect.bottom + 2;
    boundaries.push({
      kind: "topLevel",
      insertPos: curr.sectionEnd,
      y,
      parentPos: null,
      parentListType: null,
    });
  }
  return boundaries;
}

function getHandleAnchorY(block: AddressableBlock): number {
  const style = window.getComputedStyle(block.dom);
  const lineHeight = parseFloat(style.lineHeight);
  const fontSize = parseFloat(style.fontSize) || 14;
  const firstLineH = Number.isFinite(lineHeight) ? lineHeight : fontSize * 1.45;
  const clampedLineH = Math.min(block.rect.height, Math.max(20, firstLineH));
  return block.rect.top + clampedLineH / 2;
}

function clampPopoverPosition(
  triggerRect: DOMRect,
  popoverWidth: number,
  popoverHeight: number,
): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = triggerRect.right + 6;
  if (left + popoverWidth > vw - 8) {
    left = Math.max(8, triggerRect.left - popoverWidth - 6);
  }
  const top = Math.max(
    8,
    Math.min(triggerRect.top, vh - popoverHeight - 8),
  );
  return { top, left };
}

function extractInlineContent(node: PMNode): Fragment {
  if (node.type.name === "paragraph" || node.type.name === "heading") {
    return node.content;
  }
  if (node.type.name === "codeBlock") {
    const text = node.textContent;
    return text ? Fragment.from(node.type.schema.text(text)) : Fragment.empty;
  }
  if (
    node.type.name === "blockquote" ||
    node.type.name === "listItem" ||
    node.type.name === "taskItem"
  ) {
    const first = node.firstChild;
    if (first && (first.type.name === "paragraph" || first.type.name === "heading")) {
      return first.content;
    }
    const text = node.textContent;
    return text ? Fragment.from(node.type.schema.text(text)) : Fragment.empty;
  }
  return Fragment.empty;
}

function buildConvertedNode(
  editor: Editor,
  key: TurnIntoBlockKey,
  inlineContent: Fragment,
  plainText: string,
): PMNode | null {
  const { schema } = editor.state;
  const makeParagraph = () =>
    schema.nodes.paragraph?.create(null, inlineContent) || null;

  switch (key) {
    case "paragraph":
      return makeParagraph();
    case "heading1":
      return schema.nodes.heading?.create({ level: 1 }, inlineContent) || null;
    case "heading2":
      return schema.nodes.heading?.create({ level: 2 }, inlineContent) || null;
    case "heading3":
      return schema.nodes.heading?.create({ level: 3 }, inlineContent) || null;
    case "bulletList": {
      const p = makeParagraph();
      const li = p && schema.nodes.listItem?.create(null, p);
      return li ? schema.nodes.bulletList?.create(null, li) || null : null;
    }
    case "orderedList": {
      const p = makeParagraph();
      const li = p && schema.nodes.listItem?.create(null, p);
      return li ? schema.nodes.orderedList?.create(null, li) || null : null;
    }
    case "taskList": {
      const p = makeParagraph();
      const ti = p && schema.nodes.taskItem?.create({ checked: false }, p);
      return ti ? schema.nodes.taskList?.create(null, ti) || null : null;
    }
    case "blockquote": {
      const p = makeParagraph();
      return p ? schema.nodes.blockquote?.create(null, p) || null : null;
    }
    case "codeBlock":
      return (
        schema.nodes.codeBlock?.create(
          null,
          plainText ? schema.text(plainText) : undefined,
        ) || null
      );
  }
}

export const BlockHandle: React.FC<BlockHandleProps> = ({
  editor,
  wrapperRef,
  scrollContainerRef,
}) => {
  const [hoveredBlock, setHoveredBlock] = useState<AddressableBlock | null>(null);
  const [handleTop, setHandleTop] = useState<number>(0);
  const [isBlockMenuOpen, setIsBlockMenuOpen] = useState<boolean>(false);
  const [menuTarget, setMenuTarget] = useState<AddressableBlock | null>(null);
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number } | null>(
    null,
  );
  const [tooltipCoords, setTooltipCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [dropLineTop, setDropLineTop] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleBarRef = useRef<HTMLDivElement>(null);
  const gripBtnRef = useRef<HTMLButtonElement>(null);
  const menuPopoverRef = useRef<HTMLDivElement>(null);

  const hoveredBlockRef = useRef<AddressableBlock | null>(null);
  hoveredBlockRef.current = hoveredBlock;
  const isBlockMenuOpenRef = useRef<boolean>(false);
  isBlockMenuOpenRef.current = isBlockMenuOpen;
  const dragStateRef = useRef<DragState | null>(null);

  const closeMenu = useCallback(() => {
    setIsBlockMenuOpen(false);
    setMenuTarget(null);
    setMenuCoords(null);
  }, []);

  const syncHandleTop = useCallback(
    (block: AddressableBlock | null) => {
      if (!block || !wrapperRef.current) return;
      const wrapperRect = wrapperRef.current.getBoundingClientRect();
      const freshRect = block.dom.getBoundingClientRect();
      const updatedBlock = { ...block, rect: freshRect };
      const anchorY = getHandleAnchorY(updatedBlock);
      setHandleTop(Math.max(0, anchorY - wrapperRect.top - 14));
    },
    [wrapperRef],
  );

  // Track mouse movement across the editor wrapper to highlight the hovered block line
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!editor || !wrapper) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (dragStateRef.current || isBlockMenuOpenRef.current) return;
      if (!editor.isEditable || editor.isDestroyed) {
        setHoveredBlock(null);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-block-handle]")) {
        return;
      }

      const blocks = collectAddressableBlocks(editor);
      if (blocks.length === 0) {
        setHoveredBlock(null);
        return;
      }

      let matched: AddressableBlock | null = null;
      for (const b of blocks) {
        if (e.clientY >= b.rect.top && e.clientY <= b.rect.bottom) {
          matched = b;
          break;
        }
      }

      if (!matched) {
        let bestDist = 28;
        for (const b of blocks) {
          const dist =
            e.clientY < b.rect.top
              ? b.rect.top - e.clientY
              : e.clientY - b.rect.bottom;
          if (dist < bestDist) {
            bestDist = dist;
            matched = b;
          }
        }
      }

      if (matched) {
        setHoveredBlock(matched);
        syncHandleTop(matched);
      } else {
        setHoveredBlock(null);
      }
    };

    const handleMouseLeave = (e: MouseEvent) => {
      if (dragStateRef.current || isBlockMenuOpenRef.current) return;
      const next = e.relatedTarget as HTMLElement | null;
      if (next?.closest?.("[data-floating-editor-ui]")) return;
      setHoveredBlock(null);
      setTooltipCoords(null);
    };

    wrapper.addEventListener("mousemove", handleMouseMove);
    wrapper.addEventListener("mouseleave", handleMouseLeave);
    return () => {
      wrapper.removeEventListener("mousemove", handleMouseMove);
      wrapper.removeEventListener("mouseleave", handleMouseLeave);
    };
  }, [editor, wrapperRef, syncHandleTop]);

  // Reposition handle on scroll or editor update
  useEffect(() => {
    const scrollEl = scrollContainerRef.current;
    if (!editor) return;

    const handleReposition = () => {
      if (hoveredBlockRef.current) {
        const blocks = collectAddressableBlocks(editor);
        const match = blocks.find((b) => b.pos === hoveredBlockRef.current?.pos);
        if (match) {
          setHoveredBlock(match);
          syncHandleTop(match);
        } else if (!isBlockMenuOpenRef.current && !dragStateRef.current) {
          setHoveredBlock(null);
        }
      }
    };

    editor.on("update", handleReposition);
    scrollEl?.addEventListener("scroll", handleReposition, { passive: true });
    return () => {
      editor.off("update", handleReposition);
      scrollEl?.removeEventListener("scroll", handleReposition);
    };
  }, [editor, scrollContainerRef, syncHandleTop]);

  // Ctrl+/ (Cmd+/) opens the block menu for the currently focused block
  useEffect(() => {
    if (!editor) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== "/" || e.shiftKey || e.altKey) {
        return;
      }
      if (!editor.isEditable || !editor.isFocused || editor.isDestroyed) return;

      const blocks = collectAddressableBlocks(editor);
      if (blocks.length === 0) return;

      const selFrom = editor.state.selection.from;
      const target =
        blocks.find((b) => selFrom >= b.pos && selFrom <= b.end) || blocks[0];
      if (!target) return;

      e.preventDefault();
      e.stopPropagation();

      setHoveredBlock(target);
      syncHandleTop(target);
      setTooltipCoords(null);
      setMenuTarget(target);
      setIsBlockMenuOpen(true);

      const anchorRect = new DOMRect(
        Math.max(8, target.rect.left - 36),
        target.rect.top,
        28,
        28,
      );
      setMenuCoords(clampPopoverPosition(anchorRect, 208, 360));
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editor, syncHandleTop]);

  // Dismissal handlers for open block menu
  useEffect(() => {
    if (!isBlockMenuOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        menuPopoverRef.current?.contains(target) ||
        handleBarRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu();
    };

    const handleScrollOrResize = (e: Event) => {
      if (menuPopoverRef.current?.contains(e.target as Node)) return;
      closeMenu();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeMenu();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isBlockMenuOpen, closeMenu]);

  // Re-clamp menu after render once real dimensions are known
  useEffect(() => {
    if (!isBlockMenuOpen || !menuPopoverRef.current || !menuTarget) return;
    const rafId = requestAnimationFrame(() => {
      const popover = menuPopoverRef.current;
      if (!popover) return;
      const triggerRect =
        gripBtnRef.current?.getBoundingClientRect() ||
        new DOMRect(Math.max(8, menuTarget.rect.left - 36), menuTarget.rect.top, 28, 28);
      setMenuCoords(
        clampPopoverPosition(triggerRect, popover.offsetWidth, popover.offsetHeight),
      );
    });
    return () => cancelAnimationFrame(rafId);
  }, [isBlockMenuOpen, menuTarget]);

  // Direct "+" click action: insert an empty paragraph line below the hovered block
  const handleInsertEmptyLine = (target: AddressableBlock) => {
    if (!editor || editor.isDestroyed) return;
    closeMenu();
    setTooltipCoords(null);

    const { state, view } = editor;
    const emptyPara = state.schema.nodes.paragraph?.createAndFill();
    if (!emptyPara) return;

    const tr = state.tr;

    if (
      (target.kind === "listItem" || target.kind === "taskItem") &&
      target.parentPos !== null &&
      target.parentEnd !== null
    ) {
      const parentNode = state.doc.nodeAt(target.parentPos);
      if (parentNode && target.itemIndex < target.siblingCount - 1) {
        const trailingItems: PMNode[] = [];
        for (let i = target.itemIndex + 1; i < parentNode.childCount; i++) {
          trailingItems.push(parentNode.child(i));
        }
        const trailingList = parentNode.type.createChecked(
          parentNode.attrs,
          trailingItems,
        );
        tr.replaceWith(
          target.end,
          target.parentEnd,
          Fragment.from([emptyPara, trailingList]),
        );
        tr.setSelection(
          TextSelection.near(
            tr.doc.resolve(Math.min(tr.doc.content.size, target.end + 1)),
          ),
        );
        view.dispatch(tr);
        view.focus();
        return;
      }

      const insertAt = target.parentEnd;
      tr.insert(insertAt, emptyPara);
      tr.setSelection(
        TextSelection.near(
          tr.doc.resolve(Math.min(tr.doc.content.size, insertAt + 1)),
        ),
      );
      view.dispatch(tr);
      view.focus();
      return;
    }

    const insertPos = target.sectionEnd;
    tr.insert(insertPos, emptyPara);
    tr.setSelection(
      TextSelection.near(
        tr.doc.resolve(Math.min(tr.doc.content.size, insertPos + 1)),
      ),
    );
    view.dispatch(tr);
    view.focus();
  };

  // Block menu actions
  const handleTurnInto = (key: TurnIntoBlockKey) => {
    if (!editor || editor.isDestroyed || !menuTarget) return;
    const target = menuTarget;
    closeMenu();

    const inlineContent = extractInlineContent(target.node);
    const plainText = target.node.textContent;
    const { state, view } = editor;
    const tr = state.tr;

    if (
      (target.kind === "listItem" || target.kind === "taskItem") &&
      target.parentPos !== null &&
      target.parentEnd !== null
    ) {
      const parentNode = state.doc.nodeAt(target.parentPos);
      if (!parentNode) return;

      const targetListMatch =
        (target.parentListType === "bulletList" && key === "bulletList") ||
        (target.parentListType === "orderedList" && key === "orderedList") ||
        (target.parentListType === "taskList" && key === "taskList");
      if (targetListMatch) return;

      const isOtherList =
        key === "bulletList" || key === "orderedList" || key === "taskList";

      const converted = buildConvertedNode(editor, key, inlineContent, plainText);
      if (!converted) return;

      if (target.siblingCount === 1) {
        tr.replaceWith(target.parentPos, target.parentEnd, converted);
        tr.setSelection(
          TextSelection.near(
            tr.doc.resolve(Math.min(tr.doc.content.size, target.parentPos + 1)),
          ),
        );
        view.dispatch(tr);
        view.focus();
        return;
      }

      const beforeItems: PMNode[] = [];
      const afterItems: PMNode[] = [];
      for (let i = 0; i < parentNode.childCount; i++) {
        if (i < target.itemIndex) beforeItems.push(parentNode.child(i));
        else if (i > target.itemIndex) afterItems.push(parentNode.child(i));
      }

      const replacementNodes: PMNode[] = [];
      if (beforeItems.length > 0) {
        replacementNodes.push(
          parentNode.type.createChecked(parentNode.attrs, beforeItems),
        );
      }
      replacementNodes.push(converted);
      const beforeOffset =
        beforeItems.length > 0 ? replacementNodes[0].nodeSize : 0;
      if (afterItems.length > 0) {
        replacementNodes.push(
          parentNode.type.createChecked(parentNode.attrs, afterItems),
        );
      }

      tr.replaceWith(
        target.parentPos,
        target.parentEnd,
        Fragment.fromArray(replacementNodes),
      );
      const focusPos = target.parentPos + beforeOffset + (isOtherList ? 2 : 1);
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, focusPos))),
      );
      view.dispatch(tr);
      view.focus();
      return;
    }

    const converted = buildConvertedNode(editor, key, inlineContent, plainText);
    if (!converted) return;
    tr.replaceWith(target.pos, target.end, converted);
    tr.setSelection(
      TextSelection.near(
        tr.doc.resolve(Math.min(tr.doc.content.size, target.pos + 1)),
      ),
    );
    view.dispatch(tr);
    view.focus();
  };

  const handleMoveStep = (direction: -1 | 1) => {
    if (!editor || editor.isDestroyed || !menuTarget) return;
    const target = menuTarget;
    closeMenu();

    const { state, view } = editor;
    const blocks = collectAddressableBlocks(editor);
    const tr = state.tr;

    if (target.kind === "listItem" || target.kind === "taskItem") {
      const siblings = blocks.filter((b) => b.parentPos === target.parentPos);
      const idx = siblings.findIndex((b) => b.pos === target.pos);
      const swapWith = idx !== -1 ? siblings[idx + direction] : undefined;
      if (!swapWith) return;

      const slice = state.doc.slice(target.pos, target.end).content;
      if (direction === -1) {
        tr.delete(target.pos, target.end);
        tr.insert(swapWith.pos, slice);
        tr.setSelection(
          TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, swapWith.pos + 1))),
        );
      } else {
        const dest = tr.mapping.map(swapWith.end);
        tr.insert(dest, slice);
        tr.delete(target.pos, target.end);
        const mappedFocus = tr.mapping.map(swapWith.end - target.node.nodeSize + 1);
        tr.setSelection(
          TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, mappedFocus))),
        );
      }
      view.dispatch(tr);
      view.focus();
      return;
    }

    const topBlocks = computeTopLevelBlocks(state.doc);
    const collapseState = SectionCollapsePluginKey.getState(state);
    const collapsed = collapseState?.collapsed;
    const visibleTop: Array<{ pos: number; end: number; sectionEnd: number }> = [];
    for (let i = 0; i < topBlocks.length; i++) {
      const b = topBlocks[i];
      const dom = resolveBlockDom(editor, b.pos);
      if (!dom || dom.classList.contains("theseus-section-hidden")) continue;
      let sectionEnd = b.end;
      if (b.node.type.name === "heading" && collapsed?.has(b.pos)) {
        sectionEnd = getSectionRange(topBlocks, i).endPos;
      }
      visibleTop.push({ pos: b.pos, end: b.end, sectionEnd });
    }

    const idx = visibleTop.findIndex((b) => b.pos === target.pos);
    const swapWith = idx !== -1 ? visibleTop[idx + direction] : undefined;
    if (!swapWith) return;

    const movingSlice = state.doc.slice(target.pos, target.sectionEnd).content;
    if (direction === -1) {
      tr.delete(target.pos, target.sectionEnd);
      tr.insert(swapWith.pos, movingSlice);
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, swapWith.pos + 1))),
      );
    } else {
      tr.insert(swapWith.sectionEnd, movingSlice);
      tr.delete(target.pos, target.sectionEnd);
      const newPos = swapWith.sectionEnd - (target.sectionEnd - target.pos);
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, newPos + 1))),
      );
    }
    view.dispatch(tr);
    view.focus();
  };

  const handleDuplicate = () => {
    if (!editor || editor.isDestroyed || !menuTarget) return;
    const target = menuTarget;
    closeMenu();

    const { state, view } = editor;
    const slice = state.doc.slice(target.pos, target.sectionEnd).content;
    const tr = state.tr.insert(target.sectionEnd, slice);
    tr.setSelection(
      TextSelection.near(
        tr.doc.resolve(Math.min(tr.doc.content.size, target.sectionEnd + 1)),
      ),
    );
    view.dispatch(tr);
    view.focus();
  };

  const handleDelete = () => {
    if (!editor || editor.isDestroyed || !menuTarget) return;
    const target = menuTarget;
    closeMenu();

    const { state, view } = editor;
    const tr = state.tr;

    if (
      (target.kind === "listItem" || target.kind === "taskItem") &&
      target.siblingCount === 1 &&
      target.parentPos !== null &&
      target.parentEnd !== null
    ) {
      if (state.doc.childCount === 1) {
        const emptyPara = state.schema.nodes.paragraph?.createAndFill();
        if (emptyPara) {
          tr.replaceWith(target.parentPos, target.parentEnd, emptyPara);
          tr.setSelection(TextSelection.near(tr.doc.resolve(1)));
        }
      } else {
        tr.delete(target.parentPos, target.parentEnd);
      }
      view.dispatch(tr);
      view.focus();
      return;
    }

    if (target.kind === "topLevel" && target.pos === 0 && target.sectionEnd === state.doc.content.size) {
      const emptyPara = state.schema.nodes.paragraph?.createAndFill();
      if (emptyPara) {
        tr.replaceWith(0, state.doc.content.size, emptyPara);
        tr.setSelection(TextSelection.near(tr.doc.resolve(1)));
        view.dispatch(tr);
        view.focus();
      }
      return;
    }

    tr.delete(target.pos, target.sectionEnd);
    const nextCursor = Math.min(tr.doc.content.size, Math.max(0, target.pos));
    tr.setSelection(TextSelection.near(tr.doc.resolve(nextCursor)));
    view.dispatch(tr);
    view.focus();
  };

  // Drag-and-drop block reordering via pointer events
  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !editor || editor.isDestroyed || !hoveredBlock) return;
    e.preventDefault();
    e.stopPropagation();

    const startBlock = hoveredBlock;
    const dragGroup = resolveDragBlocks(editor, startBlock);
    const startX = e.clientX;
    const startY = e.clientY;

    dragStateRef.current = {
      ...dragGroup,
      startX,
      startY,
      active: false,
      targetBoundary: null,
    };

    const computeBestBoundary = (clientY: number): DropBoundary | null => {
      const boundaries: DropBoundary[] = [];

      const topBounds = collectTopLevelBoundaries(editor);
      for (const b of topBounds) {
        if (dragGroup.kind === "topLevel") {
          if (b.insertPos >= dragGroup.moveFrom && b.insertPos <= dragGroup.moveTo) {
            continue;
          }
        } else if (
          dragGroup.allSiblingsSelected &&
          (b.insertPos === dragGroup.parentPos ||
            b.insertPos === dragGroup.parentEnd)
        ) {
          continue;
        }
        boundaries.push(b);
      }

      if (
        dragGroup.kind === "listItem" &&
        dragGroup.parentPos !== null &&
        dragGroup.parentListType
      ) {
        const blocks = collectAddressableBlocks(editor).filter(
          (b) => b.parentPos === dragGroup.parentPos,
        );
        if (blocks.length > 0) {
          const itemBounds: DropBoundary[] = [
            {
              kind: "listItem",
              insertPos: blocks[0].pos,
              y: blocks[0].rect.top - 1,
              parentPos: dragGroup.parentPos,
              parentListType: dragGroup.parentListType,
            },
          ];
          for (let i = 0; i < blocks.length; i++) {
            const curr = blocks[i];
            const next = blocks[i + 1];
            itemBounds.push({
              kind: "listItem",
              insertPos: curr.end,
              y: next ? (curr.rect.bottom + next.rect.top) / 2 : curr.rect.bottom + 1,
              parentPos: dragGroup.parentPos,
              parentListType: dragGroup.parentListType,
            });
          }
          for (const b of itemBounds) {
            if (b.insertPos >= dragGroup.moveFrom && b.insertPos <= dragGroup.moveTo) {
              continue;
            }
            boundaries.push(b);
          }
        }
      }

      let best: DropBoundary | null = null;
      let bestDist = Infinity;
      for (const b of boundaries) {
        const d = Math.abs(clientY - b.y);
        if (d < bestDist) {
          bestDist = d;
          best = b;
        }
      }
      return best;
    };

    const cleanup = () => {
      for (const b of dragGroup.blocks) {
        b.dom.classList.remove("theseus-block-dragging");
      }
      document.body.style.userSelect = "";
      setIsDragging(false);
      setDropLineTop(null);
      dragStateRef.current = null;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown, true);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;

      const dist = Math.hypot(moveEvent.clientX - ds.startX, moveEvent.clientY - ds.startY);
      if (!ds.active && dist >= 5) {
        ds.active = true;
        setIsDragging(true);
        setTooltipCoords(null);
        closeMenu();
        for (const b of ds.blocks) {
          b.dom.classList.add("theseus-block-dragging");
        }
        document.body.style.userSelect = "none";
      }

      if (!ds.active) return;

      const scrollEl = scrollContainerRef.current;
      if (scrollEl) {
        const scrollRect = scrollEl.getBoundingClientRect();
        if (moveEvent.clientY < scrollRect.top + 48) {
          scrollEl.scrollBy({ top: -14 });
        } else if (moveEvent.clientY > scrollRect.bottom - 48) {
          scrollEl.scrollBy({ top: 14 });
        }
      }

      const boundary = computeBestBoundary(moveEvent.clientY);
      ds.targetBoundary = boundary;
      if (boundary && wrapperRef.current) {
        const wrapperRect = wrapperRef.current.getBoundingClientRect();
        setDropLineTop(boundary.y - wrapperRect.top);
      } else {
        setDropLineTop(null);
      }
    };

    const onPointerUp = () => {
      const ds = dragStateRef.current;
      if (!ds) {
        cleanup();
        return;
      }

      if (!ds.active) {
        cleanup();
        // Treat as click: toggle block menu
        if (isBlockMenuOpenRef.current && menuTarget?.pos === startBlock.pos) {
          closeMenu();
          return;
        }
        setTooltipCoords(null);
        setMenuTarget(startBlock);
        setIsBlockMenuOpen(true);
        const rect =
          gripBtnRef.current?.getBoundingClientRect() ||
          new DOMRect(Math.max(8, startBlock.rect.left - 36), startBlock.rect.top, 28, 28);
        setMenuCoords(clampPopoverPosition(rect, 208, 360));
        return;
      }

      const boundary = ds.targetBoundary;
      cleanup();
      if (!boundary || editor.isDestroyed) return;

      const { state, view } = editor;
      const tr = state.tr;
      const movingSize = ds.moveTo - ds.moveFrom;
      const isMulti = ds.blocks.length > 1;

      if (ds.kind === "topLevel") {
        const movingSlice = state.doc.slice(ds.moveFrom, ds.moveTo).content;
        let newStart: number;
        if (boundary.insertPos < ds.moveFrom) {
          tr.delete(ds.moveFrom, ds.moveTo);
          tr.insert(boundary.insertPos, movingSlice);
          newStart = boundary.insertPos;
        } else {
          tr.insert(boundary.insertPos, movingSlice);
          tr.delete(ds.moveFrom, ds.moveTo);
          newStart = boundary.insertPos - movingSize;
        }
        if (isMulti) {
          selectMovedRange(tr, newStart, newStart + movingSize);
        }
        view.dispatch(tr);
        view.focus();
        return;
      }

      // Dragging listItem / taskItem block(s) within the same list
      if (boundary.kind === "listItem" && boundary.parentPos === ds.parentPos) {
        const movingSlice = state.doc.slice(ds.moveFrom, ds.moveTo).content;
        let newStart: number;
        if (boundary.insertPos < ds.moveFrom) {
          tr.delete(ds.moveFrom, ds.moveTo);
          tr.insert(boundary.insertPos, movingSlice);
          newStart = boundary.insertPos;
        } else {
          tr.insert(boundary.insertPos, movingSlice);
          tr.delete(ds.moveFrom, ds.moveTo);
          newStart = boundary.insertPos - movingSize;
        }
        if (isMulti) {
          selectMovedRange(tr, newStart, newStart + movingSize);
        }
        view.dispatch(tr);
        view.focus();
        return;
      }

      // Lifting listItem / taskItem block(s) out to a top-level boundary
      if (
        boundary.kind === "topLevel" &&
        ds.parentPos !== null &&
        ds.parentEnd !== null &&
        ds.parentListType
      ) {
        const listType = state.schema.nodes[ds.parentListType];
        if (!listType) return;
        const movingContent = state.doc.slice(ds.moveFrom, ds.moveTo).content;
        const wrappedList = listType.createChecked(null, movingContent);

        const removeStart = ds.allSiblingsSelected ? ds.parentPos : ds.moveFrom;
        const removeEnd = ds.allSiblingsSelected ? ds.parentEnd : ds.moveTo;
        let newStart: number;

        if (boundary.insertPos <= removeStart) {
          tr.delete(removeStart, removeEnd);
          tr.insert(boundary.insertPos, wrappedList);
          newStart = boundary.insertPos;
        } else {
          tr.insert(boundary.insertPos, wrappedList);
          tr.delete(removeStart, removeEnd);
          newStart = boundary.insertPos - (removeEnd - removeStart);
        }
        if (isMulti) {
          selectMovedRange(tr, newStart, newStart + wrappedList.nodeSize);
        }
        view.dispatch(tr);
        view.focus();
      }
    };

    const onPointerCancel = () => {
      cleanup();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        (keyEvent as any).__theseusEscapeHandled = true;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        keyEvent.stopImmediatePropagation();
        cleanup();
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown, true);
  };

  if (!editor || editor.isDestroyed || !editor.isEditable) {
    return null;
  }

  const showHandle = Boolean(hoveredBlock || isBlockMenuOpen || isDragging);
  const canMoveUp = menuTarget ? menuTarget.itemIndex > 0 : false;
  const canMoveDown = menuTarget
    ? menuTarget.itemIndex < menuTarget.siblingCount - 1
    : false;
  const canConvert = menuTarget
    ? CONVERTIBLE_TYPES.has(menuTarget.node.type.name)
    : false;

  return (
    <>
      {showHandle && (
        <div
          ref={handleBarRef}
          data-block-handle="true"
          contentEditable={false}
          style={{
            position: "absolute",
            left: "0.25rem",
            top: `${handleTop}px`,
            zIndex: 20,
          }}
          className="flex items-center gap-1 select-none"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!hoveredBlock) return;
              handleInsertEmptyLine(hoveredBlock);
            }}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-subtle transition-colors cursor-pointer"
            title="Add empty line below"
            aria-label="Add empty line below"
          >
            <Plus className="w-4 h-4" />
          </button>

          <button
            ref={gripBtnRef}
            type="button"
            onPointerDown={handleGripPointerDown}
            onMouseEnter={() => {
              if (dragStateRef.current || isBlockMenuOpen) return;
              const rect = gripBtnRef.current?.getBoundingClientRect();
              if (!rect) return;
              setTooltipCoords({
                top: Math.max(8, rect.bottom + 6),
                left: Math.max(8, rect.left),
              });
            }}
            onMouseLeave={() => setTooltipCoords(null)}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-subtle transition-colors cursor-grab active:cursor-grabbing"
            aria-label="Drag to move or click for block menu"
          >
            <GripVertical className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Horizontal Drop Indicator Line during Drag */}
      {isDragging && dropLineTop !== null && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            left: "4.25rem",
            right: "0.25rem",
            top: `${dropLineTop}px`,
            zIndex: 30,
          }}
          className="h-0.5 bg-accent rounded-full pointer-events-none"
        />
      )}

      {/* Hover Tooltip on Block Placement Grip (Portal, Flat) */}
      {tooltipCoords &&
        !isBlockMenuOpen &&
        !isDragging &&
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
            className="px-2.5 py-1.5 rounded-lg bg-card border border-border text-[11px] leading-snug text-foreground-subtle font-manrope pointer-events-none select-none"
          >
            <div>
              <span className="font-medium text-foreground">Drag</span> to move
            </div>
            <div>
              <span className="font-medium text-foreground">Click</span> or{" "}
              <span className="font-medium text-foreground">Ctrl+/</span> to open menu
            </div>
          </div>,
          document.body,
        )}

      {/* Block Placement & Turn-Into Menu (Portal, Flat) */}
      {isBlockMenuOpen &&
        menuCoords &&
        menuTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuPopoverRef}
            data-floating-editor-ui="true"
            style={{
              position: "fixed",
              top: `${menuCoords.top}px`,
              left: `${menuCoords.left}px`,
              zIndex: 9999,
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="w-52 max-h-96 overflow-y-auto no-scrollbar bg-card border border-border rounded-xl p-1 font-manrope text-xs select-none"
          >
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => handleMoveStep(-1)}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                canMoveUp
                  ? "text-foreground-subtle hover:text-foreground hover:bg-subtle cursor-pointer"
                  : "text-muted-foreground/40 cursor-not-allowed"
              }`}
            >
              <ArrowUp className="w-3.5 h-3.5 shrink-0" />
              <span>Move up</span>
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => handleMoveStep(1)}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                canMoveDown
                  ? "text-foreground-subtle hover:text-foreground hover:bg-subtle cursor-pointer"
                  : "text-muted-foreground/40 cursor-not-allowed"
              }`}
            >
              <ArrowDown className="w-3.5 h-3.5 shrink-0" />
              <span>Move down</span>
            </button>
            <button
              type="button"
              onClick={handleDuplicate}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer text-left"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-foreground-subtle hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer text-left"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Delete</span>
            </button>

            {canConvert && (
              <>
                <div className="my-1 border-t border-border-subtle" />
                <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Turn into
                </div>
                {TURN_INTO_OPTIONS.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleTurnInto(key)}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer text-left"
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{label}</span>
                  </button>
                ))}
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
};
