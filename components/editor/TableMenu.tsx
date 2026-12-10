"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";
import { Trash2 } from "lucide-react";

export interface TableMenuProps {
  editor: Editor | null;
  isReadingMode?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  visible: boolean;
}

function findActiveTableElement(editor: Editor): HTMLElement | null {
  try {
    const { state, view } = editor;
    if (!view || !view.dom) return null;
    const { $from } = state.selection;

    for (let depth = $from.depth; depth >= 1; depth--) {
      if ($from.node(depth).type.name === "table") {
        const tablePos = $from.before(depth);
        const dom = view.nodeDOM(tablePos);
        if (dom instanceof HTMLElement) {
          return dom.querySelector("table") || dom;
        }
      }
    }

    const domAtPos = view.domAtPos($from.pos);
    const baseNode =
      domAtPos.node instanceof HTMLElement
        ? domAtPos.node
        : domAtPos.node.parentElement;
    return baseNode?.closest("table") || null;
  } catch {
    return null;
  }
}

export const TableMenu: React.FC<TableMenuProps> = ({
  editor,
  isReadingMode = false,
}) => {
  const [isTableActive, setIsTableActive] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [, setTick] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    if (
      !editor ||
      editor.isDestroyed ||
      !editor.isEditable ||
      isReadingMode ||
      !editor.isActive("table")
    ) {
      setIsTableActive(false);
      setCoords(null);
      return;
    }

    const tableEl = findActiveTableElement(editor);
    if (!tableEl) {
      setIsTableActive(false);
      setCoords(null);
      return;
    }

    const rect = tableEl.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const menuWidth = menuRef.current?.offsetWidth || 380;
    const menuHeight = menuRef.current?.offsetHeight || 34;

    const visible = rect.bottom > 44 && rect.top < viewportH - 16;
    const isMediaSelected =
      editor.isActive("image") || editor.isActive("youtube");
    const aboveTop = rect.top - menuHeight - 6;
    const belowTop = rect.bottom + 6;
    const top =
      isMediaSelected && belowTop + menuHeight <= viewportH - 12
        ? belowTop
        : aboveTop >= 12
          ? aboveTop
          : Math.max(12, Math.min(rect.top + 6, viewportH - menuHeight - 12));

    const centeredLeft = rect.left + rect.width / 2 - menuWidth / 2;
    const left = Math.max(8, Math.min(centeredLeft, viewportW - menuWidth - 8));

    setIsTableActive(true);
    setCoords({ top, left, visible });
  }, [editor, isReadingMode]);

  useEffect(() => {
    if (!editor) return;

    const sync = () => {
      setTick((t) => t + 1);
      requestAnimationFrame(updatePosition);
    };

    sync();

    const handleScrollOrResize = () => {
      requestAnimationFrame(updatePosition);
    };

    const handlePointerDownOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (editor.view?.dom?.contains(target)) return;
      setIsTableActive(false);
      setCoords(null);
    };

    editor.on("selectionUpdate", sync);
    editor.on("transaction", sync);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    document.addEventListener("mousedown", handlePointerDownOutside);
    document.addEventListener("touchstart", handlePointerDownOutside);

    return () => {
      editor.off("selectionUpdate", sync);
      editor.off("transaction", sync);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      document.removeEventListener("mousedown", handlePointerDownOutside);
      document.removeEventListener("touchstart", handlePointerDownOutside);
    };
  }, [editor, updatePosition]);

  // Re-measure once menu mounts so exact width centers cleanly
  useEffect(() => {
    if (isTableActive) {
      const rafId = requestAnimationFrame(updatePosition);
      return () => cancelAnimationFrame(rafId);
    }
  }, [isTableActive, updatePosition]);

  if (
    !editor ||
    editor.isDestroyed ||
    !isTableActive ||
    !coords?.visible ||
    typeof document === "undefined"
  ) {
    return null;
  }

  const canAddRowBefore = editor.can().addRowBefore();
  const canAddRowAfter = editor.can().addRowAfter();
  const canDeleteRow = editor.can().deleteRow();
  const canAddColumnBefore = editor.can().addColumnBefore();
  const canAddColumnAfter = editor.can().addColumnAfter();
  const canDeleteColumn = editor.can().deleteColumn();
  const canDeleteTable = editor.can().deleteTable();

  const btnBase =
    "px-1.5 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap";
  const actionBtn = (disabled: boolean) =>
    `${btnBase} ${
      disabled
        ? "text-muted-foreground/40 cursor-not-allowed"
        : "text-foreground-subtle hover:text-foreground hover:bg-subtle cursor-pointer"
    }`;
  const dangerBtn = (disabled: boolean) =>
    `${btnBase} ${
      disabled
        ? "text-muted-foreground/40 cursor-not-allowed"
        : "text-foreground-subtle hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
    }`;

  return createPortal(
    <div
      ref={menuRef}
      data-floating-editor-ui="true"
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        zIndex: 9997,
      }}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="flex items-center gap-0.5 px-2 py-1 bg-card border border-border rounded-xl text-xs font-manrope select-none max-w-[calc(100vw-16px)] overflow-x-auto no-scrollbar animate-in fade-in zoom-in-95 duration-100"
    >
      <button
        type="button"
        disabled={!canAddRowBefore}
        onClick={() => editor.chain().focus().addRowBefore().run()}
        className={actionBtn(!canAddRowBefore)}
        title="Add row above"
      >
        + Row ↑
      </button>
      <button
        type="button"
        disabled={!canAddRowAfter}
        onClick={() => editor.chain().focus().addRowAfter().run()}
        className={actionBtn(!canAddRowAfter)}
        title="Add row below"
      >
        + Row ↓
      </button>
      <button
        type="button"
        disabled={!canDeleteRow}
        onClick={() => editor.chain().focus().deleteRow().run()}
        className={dangerBtn(!canDeleteRow)}
        title="Delete current row"
      >
        Del Row
      </button>

      <div className="w-px h-3.5 bg-border mx-1 shrink-0" />

      <button
        type="button"
        disabled={!canAddColumnBefore}
        onClick={() => editor.chain().focus().addColumnBefore().run()}
        className={actionBtn(!canAddColumnBefore)}
        title="Add column left"
      >
        + Col ←
      </button>
      <button
        type="button"
        disabled={!canAddColumnAfter}
        onClick={() => editor.chain().focus().addColumnAfter().run()}
        className={actionBtn(!canAddColumnAfter)}
        title="Add column right"
      >
        + Col →
      </button>
      <button
        type="button"
        disabled={!canDeleteColumn}
        onClick={() => editor.chain().focus().deleteColumn().run()}
        className={dangerBtn(!canDeleteColumn)}
        title="Delete current column"
      >
        Del Col
      </button>

      <div className="w-px h-3.5 bg-border mx-1 shrink-0" />

      <button
        type="button"
        disabled={!canDeleteTable}
        onClick={() => editor.chain().focus().deleteTable().run()}
        className={`p-1 rounded-md transition-colors shrink-0 ${
          !canDeleteTable
            ? "text-muted-foreground/40 cursor-not-allowed"
            : "text-muted-foreground hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
        }`}
        title="Delete table"
        aria-label="Delete table"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>,
    document.body,
  );
};
