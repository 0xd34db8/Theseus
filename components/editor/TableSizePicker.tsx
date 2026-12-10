"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";
import { Table as TableIcon } from "lucide-react";

const MAX_GRID_COLS = 8;
const MAX_GRID_ROWS = 8;

export interface TableSizePickerProps {
  editor: Editor;
  buttonClassName: string;
  iconClassName: string;
}

export const TableSizePicker: React.FC<TableSizePickerProps> = ({
  editor,
  buttonClassName,
  iconClassName,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hovered, setHovered] = useState<{ rows: number; cols: number } | null>(
    null,
  );
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updatePopoverCoords = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popoverWidth = 188;
    const popoverHeight = 210;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    const left = Math.max(8, Math.min(rect.left, viewportW - popoverWidth - 8));
    const belowTop = rect.bottom + 4;
    const top =
      belowTop + popoverHeight <= viewportH - 8
        ? belowTop
        : Math.max(8, rect.top - popoverHeight - 4);

    setPopoverCoords({ top, left });
  }, []);

  const toggleOpen = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        setHovered(null);
        updatePopoverCoords();
      }
      return next;
    });
  }, [updatePopoverCoords]);

  useEffect(() => {
    if (!isOpen) return;

    updatePopoverCoords();

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleScrollOrResize = (event: Event) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        (event as any).__theseusEscapeHandled = true;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        setIsOpen(false);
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
  }, [isOpen, updatePopoverCoords]);

  const handleInsertTable = (rows: number, cols: number) => {
    setIsOpen(false);
    setHovered(null);
    (editor.chain().focus() as any)
      .insertTable({ rows, cols, withHeaderRow: true })
      .run();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={toggleOpen}
        className={buttonClassName}
        title="Insert Table"
        aria-label="Insert Table"
        aria-expanded={isOpen}
      >
        <TableIcon className={iconClassName} />
      </button>

      {isOpen &&
        popoverCoords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-floating-editor-ui="true"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseLeave={() => setHovered(null)}
            style={{
              position: "fixed",
              top: `${popoverCoords.top}px`,
              left: `${popoverCoords.left}px`,
              zIndex: 9999,
            }}
            className="bg-card border border-border rounded-xl p-2.5 font-manrope select-none animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="text-[11px] font-medium text-foreground mb-2 px-0.5">
              {hovered
                ? `${hovered.cols} x ${hovered.rows} Table`
                : "Insert Table"}
            </div>

            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: `repeat(${MAX_GRID_COLS}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: MAX_GRID_ROWS }, (_, rowIdx) =>
                Array.from({ length: MAX_GRID_COLS }, (_, colIdx) => {
                  const r = rowIdx + 1;
                  const c = colIdx + 1;
                  const isHighlighted =
                    hovered !== null && r <= hovered.rows && c <= hovered.cols;

                  return (
                    <button
                      key={`${r}-${c}`}
                      type="button"
                      onMouseEnter={() => setHovered({ rows: r, cols: c })}
                      onFocus={() => setHovered({ rows: r, cols: c })}
                      onClick={() => handleInsertTable(r, c)}
                      aria-label={`Insert ${c} by ${r} table`}
                      className={`w-4 h-4 rounded-[3px] border transition-colors cursor-pointer ${
                        isHighlighted
                          ? "border-accent bg-accent-subtle"
                          : "border-border bg-subtle/50 hover:border-accent"
                      }`}
                    />
                  );
                }),
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
