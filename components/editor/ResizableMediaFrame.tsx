"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { NodeViewWrapper, NodeViewProps } from "@tiptap/react";
import { AlignLeft, AlignCenter, AlignRight, Trash2, ChevronDown, Check } from "lucide-react";
import {
  MediaAlign,
  normalizeMediaAlign,
  parseMediaWidth,
} from "@/lib/youtube";
import {
  FONT_SIZE_OPTIONS,
  formatMediaSizeLabel,
  resolveMediaWidthFromSize,
} from "./mediaSizePresets";

export interface ResizableMediaFrameProps {
  editor: NodeViewProps["editor"];
  node: NodeViewProps["node"];
  updateAttributes: NodeViewProps["updateAttributes"];
  selected: boolean;
  getPos: NodeViewProps["getPos"];
  deleteNode: NodeViewProps["deleteNode"];
  minWidth?: number;
  defaultFillWidth?: boolean;
  dataType?: string;
  deleteLabel?: string;
  extraToolbarActions?: React.ReactNode;
  children: (state: {
    isResizing: boolean;
    isHovered: boolean;
    handleSelect: (e: React.MouseEvent) => void;
  }) => React.ReactNode;
}

/**
 * Shared alignable & drag-resizable wrapper with floating context controls for images and embeds.
 */
export const ResizableMediaFrame: React.FC<ResizableMediaFrameProps> = ({
  editor,
  node,
  updateAttributes,
  selected,
  getPos,
  deleteNode,
  minWidth = 80,
  defaultFillWidth = false,
  dataType,
  deleteLabel = "Delete",
  extraToolbarActions,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const sizeComboboxRef = useRef<HTMLDivElement>(null);
  const sizePopoverRef = useRef<HTMLDivElement>(null);
  const sizeInputRef = useRef<HTMLInputElement>(null);
  const isTypingSizeRef = useRef(false);
  const skipNextSizeBlurApplyRef = useRef(false);
  const latestWidthRef = useRef<number | null>(parseMediaWidth(node.attrs.width));
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const [isHovered, setIsHovered] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [liveWidth, setLiveWidth] = useState<number | null>(() =>
    parseMediaWidth(node.attrs.width),
  );
  const [toolbarCoords, setToolbarCoords] = useState<{
    top: number;
    left: number;
    visible: boolean;
  } | null>(null);
  const [isSizeMenuOpen, setIsSizeMenuOpen] = useState(false);
  const [sizeInputValue, setSizeInputValue] = useState("16 (normal)");
  const [sizePopoverCoords, setSizePopoverCoords] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const isEditable = editor?.isEditable ?? false;
  const textAlign = normalizeMediaAlign(node.attrs.textAlign);

  useEffect(() => {
    if (!isResizing) {
      const parsed = parseMediaWidth(node.attrs.width);
      latestWidthRef.current = parsed;
      setLiveWidth(parsed);
    }
  }, [node.attrs.width, isResizing]);

  const selectNode = useCallback(() => {
    if (!editor || typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos === "number") {
      editor.commands.setNodeSelection(pos);
    }
  }, [editor, getPos]);

  const handleSelect = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      selectNode();
    },
    [selectNode],
  );

  const handleAlign = useCallback(
    (alignment: MediaAlign) => {
      updateAttributes({ textAlign: alignment });
      if (editor && typeof getPos === "function") {
        const pos = getPos();
        if (typeof pos === "number") {
          editor.chain().setNodeSelection(pos).setTextAlign(alignment).run();
        }
      }
    },
    [editor, getPos, updateAttributes],
  );

  const getMaxContainerWidth = useCallback(() => {
    const container = containerRef.current;
    const parentElement =
      container?.closest(".ProseMirror") ||
      editor?.view?.dom?.closest(".ProseMirror") ||
      editor?.view?.dom ||
      container?.parentElement;
    return parentElement ? parentElement.clientWidth : 700;
  }, [editor]);

  const getCurrentSizeLabel = useCallback(() => {
    return formatMediaSizeLabel(liveWidth, getMaxContainerWidth());
  }, [liveWidth, getMaxContainerWidth]);

  useEffect(() => {
    if (!isTypingSizeRef.current) {
      setSizeInputValue(getCurrentSizeLabel());
    }
  }, [getCurrentSizeLabel]);

  useEffect(() => {
    if (!selected || !isEditable) {
      setIsSizeMenuOpen(false);
    }
  }, [selected, isEditable]);

  const updateSizePopoverCoords = useCallback(() => {
    if (!sizeComboboxRef.current) return;
    const rect = sizeComboboxRef.current.getBoundingClientRect();
    const popoverWidth = Math.max(rect.width, 116);
    const maxLeft =
      typeof window !== "undefined"
        ? window.innerWidth - popoverWidth - 8
        : rect.left;
    const left = Math.max(8, Math.min(rect.left, maxLeft));
    setSizePopoverCoords({
      top: rect.bottom + 4,
      left,
      width: popoverWidth,
    });
  }, []);

  const toggleSizeMenu = useCallback(() => {
    setIsSizeMenuOpen((prev) => {
      const next = !prev;
      if (next) updateSizePopoverCoords();
      return next;
    });
  }, [updateSizePopoverCoords]);

  useEffect(() => {
    if (!isSizeMenuOpen) return;

    updateSizePopoverCoords();

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (
        sizeComboboxRef.current?.contains(target) ||
        sizePopoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsSizeMenuOpen(false);
    };

    const handleScrollOrResize = (e: Event) => {
      if (sizePopoverRef.current?.contains(e.target as Node)) {
        return;
      }
      setIsSizeMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsSizeMenuOpen(false);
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
  }, [isSizeMenuOpen, updateSizePopoverCoords]);

  const applyMediaSize = useCallback(
    (rawVal: string) => {
      const { width: targetWidth, displayValue } = resolveMediaWidthFromSize(
        rawVal,
        getMaxContainerWidth(),
        minWidth,
      );
      latestWidthRef.current = targetWidth;
      setLiveWidth(targetWidth);
      setSizeInputValue(displayValue);
      updateAttributes({ width: targetWidth });
    },
    [getMaxContainerWidth, minWidth, updateAttributes],
  );

  const startResize = useCallback(
    (e: React.MouseEvent, direction: "se" | "sw" | "e" | "w") => {
      if (!isEditable) return;
      e.preventDefault();
      e.stopPropagation();

      const container = containerRef.current;
      if (!container) return;

      selectNode();

      resizeCleanupRef.current?.();

      const startX = e.clientX;
      const startWidth = container.getBoundingClientRect().width;
      const maxWidth = Math.max(minWidth, getMaxContainerWidth());

      setIsResizing(true);

      const onMouseMove = (moveEvent: MouseEvent) => {
        moveEvent.preventDefault();
        const deltaX = moveEvent.clientX - startX;
        const multiplier = textAlign === "center" ? 2 : 1;
        const rawWidth =
          direction === "se" || direction === "e"
            ? startWidth + deltaX * multiplier
            : startWidth - deltaX * multiplier;

        const clamped = Math.max(
          minWidth,
          Math.min(Math.round(rawWidth), maxWidth),
        );
        latestWidthRef.current = clamped;
        setLiveWidth(clamped);
      };

      const cleanup = () => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      const onMouseUp = (upEvent: MouseEvent) => {
        upEvent.preventDefault();
        cleanup();
        resizeCleanupRef.current = null;
        setIsResizing(false);

        const measured = containerRef.current
          ? Math.round(containerRef.current.getBoundingClientRect().width)
          : null;
        const finalWidth = latestWidthRef.current ?? measured;
        if (finalWidth) {
          updateAttributes({ width: finalWidth });
        }
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [isEditable, minWidth, textAlign, selectNode, getMaxContainerWidth, updateAttributes],
  );

  const updateToolbarPosition = useCallback(() => {
    if (!selected || !isEditable || !containerRef.current) {
      setToolbarCoords(null);
      return;
    }

    const rect = containerRef.current.getBoundingClientRect();
    const toolbarHeight = toolbarRef.current?.offsetHeight || 36;
    const toolbarWidth = toolbarRef.current?.offsetWidth || 320;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    const visible = rect.bottom > 44 && rect.top < viewportH - 16;
    const aboveTop = rect.top - toolbarHeight - 8;
    const top =
      aboveTop >= 12 ? aboveTop : Math.max(12, Math.min(rect.top + 8, viewportH - toolbarHeight - 12));

    const centeredLeft = rect.left + rect.width / 2 - toolbarWidth / 2;
    const left = Math.max(8, Math.min(centeredLeft, viewportW - toolbarWidth - 8));

    setToolbarCoords({ top, left, visible });
  }, [selected, isEditable]);

  useEffect(() => {
    if (!selected || !isEditable) {
      setToolbarCoords(null);
      return;
    }

    updateToolbarPosition();
    const rafId = requestAnimationFrame(updateToolbarPosition);

    window.addEventListener("scroll", updateToolbarPosition, true);
    window.addEventListener("resize", updateToolbarPosition);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", updateToolbarPosition, true);
      window.removeEventListener("resize", updateToolbarPosition);
    };
  }, [selected, isEditable, liveWidth, textAlign, updateToolbarPosition]);

  const justifyClass =
    textAlign === "center"
      ? "justify-center"
      : textAlign === "right"
        ? "justify-end"
        : "justify-start";

  const containerStyle: React.CSSProperties = liveWidth
    ? { width: `${liveWidth}px`, maxWidth: "100%" }
    : defaultFillWidth
      ? { width: "100%", maxWidth: "42rem" }
      : { width: "auto", maxWidth: "100%" };

  return (
    <NodeViewWrapper
      className={`w-full flex my-3.5 first:mt-0 last:mb-0 select-none ${justifyClass}`}
      data-align={textAlign}
      data-type={dataType}
    >
      <div
        ref={containerRef}
        onClick={handleSelect}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className="relative inline-block group max-w-full"
        style={containerStyle}
      >
        {children({ isResizing, isHovered, handleSelect })}

        {/* Prevent iframes from swallowing pointer events mid-drag */}
        {isResizing && (
          <div
            className="fixed inset-0 z-50 cursor-ew-resize"
            aria-hidden="true"
          />
        )}

        {/* Resize Handles (editable only) */}
        {isEditable && (selected || isHovered) && (
          <>
            <div
              onMouseDown={(e) => startResize(e, "se")}
              className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-accent border-2 border-card rounded-full z-20 cursor-nwse-resize hover:scale-125 transition-transform"
              title="Drag to resize"
            />
            <div
              onMouseDown={(e) => startResize(e, "sw")}
              className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-accent border-2 border-card rounded-full z-20 cursor-nesw-resize hover:scale-125 transition-transform"
              title="Drag to resize"
            />
            <div
              onMouseDown={(e) => startResize(e, "e")}
              className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-2 h-7 bg-accent border border-card rounded-full z-20 cursor-ew-resize hover:scale-110 transition-transform"
              title="Drag to resize horizontally"
            />
            <div
              onMouseDown={(e) => startResize(e, "w")}
              className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-2 h-7 bg-accent border border-card rounded-full z-20 cursor-ew-resize hover:scale-110 transition-transform"
              title="Drag to resize horizontally"
            />
          </>
        )}

        {/* Live Size Tooltip while dragging */}
        {isResizing && liveWidth && (
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 bg-black/80 text-white text-[10px] rounded-md pointer-events-none select-none z-30 font-mono">
            {liveWidth}px
          </div>
        )}
      </div>

      {/* Floating Context Toolbar via Portal */}
      {selected &&
        isEditable &&
        toolbarCoords?.visible &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={toolbarRef}
            data-floating-editor-ui="true"
            style={{
              position: "fixed",
              top: `${toolbarCoords.top}px`,
              left: `${toolbarCoords.left}px`,
              zIndex: 9998,
            }}
            onMouseDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.tagName !== "INPUT") {
                e.preventDefault();
              }
              e.stopPropagation();
            }}
            className="flex items-center gap-1 px-2 py-1 bg-card border border-border rounded-xl text-xs animate-in fade-in zoom-in-95 duration-100"
          >
            {(
              [
                { align: "left", title: "Align Left", Icon: AlignLeft },
                { align: "center", title: "Align Center", Icon: AlignCenter },
                { align: "right", title: "Align Right", Icon: AlignRight },
              ] as const
            ).map(({ align, title, Icon }) => (
              <button
                key={align}
                type="button"
                title={title}
                onClick={() => handleAlign(align)}
                className={`p-1 rounded-md transition-colors cursor-pointer ${
                  textAlign === align
                    ? "text-accent bg-accent-subtle"
                    : "text-foreground-subtle hover:bg-subtle"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}

            <div className="w-px h-3.5 bg-border mx-0.5" />

            {/* Size Dropdown Combobox (matching editor ribbon) */}
            <div
              ref={sizeComboboxRef}
              className="relative inline-flex items-center bg-subtle border border-border rounded-md text-foreground text-xs h-6 outline-hidden transition-all duration-150"
            >
              <input
                ref={sizeInputRef}
                type="text"
                value={sizeInputValue}
                onChange={(e) => setSizeInputValue(e.target.value)}
                onFocus={(e) => {
                  isTypingSizeRef.current = true;
                  e.target.select();
                }}
                onBlur={() => {
                  isTypingSizeRef.current = false;
                  if (skipNextSizeBlurApplyRef.current) {
                    skipNextSizeBlurApplyRef.current = false;
                    return;
                  }
                  applyMediaSize(sizeInputValue);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    isTypingSizeRef.current = false;
                    applyMediaSize(sizeInputValue);
                    setIsSizeMenuOpen(false);
                    sizeInputRef.current?.blur();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    (e.nativeEvent as any).__theseusEscapeHandled = true;
                    e.nativeEvent.stopImmediatePropagation();
                    isTypingSizeRef.current = false;
                    skipNextSizeBlurApplyRef.current = true;
                    setIsSizeMenuOpen(false);
                    setSizeInputValue(getCurrentSizeLabel());
                    sizeInputRef.current?.blur();
                  }
                }}
                placeholder="16"
                style={{
                  fieldSizing: "content",
                  width: `${Math.max(2, (sizeInputValue || "").length)}ch`,
                }}
                className="min-w-[2rem] max-w-[7rem] px-1.5 py-0.5 text-center bg-transparent outline-none font-medium text-foreground select-all box-content transition-all duration-150"
                title="Item size (type any number or select)"
                aria-label="Item size"
              />
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={toggleSizeMenu}
                className="h-full px-1 hover:bg-card text-muted-foreground hover:text-foreground transition-colors cursor-pointer border-l border-border flex items-center justify-center rounded-r-md shrink-0"
                title="Select size"
                aria-label="Select size preset"
              >
                <ChevronDown className="w-3 h-3" />
              </button>

              {isSizeMenuOpen &&
                sizePopoverCoords &&
                typeof document !== "undefined" &&
                createPortal(
                  <div
                    ref={sizePopoverRef}
                    data-floating-editor-ui="true"
                    style={{
                      position: "fixed",
                      top: `${sizePopoverCoords.top}px`,
                      left: `${sizePopoverCoords.left}px`,
                      minWidth: `${sizePopoverCoords.width}px`,
                      zIndex: 9999,
                    }}
                    className="bg-card border border-border rounded-xl py-1 animate-in fade-in zoom-in-95 duration-100 max-h-56 overflow-y-auto font-manrope text-xs"
                  >
                    {FONT_SIZE_OPTIONS.map((opt) => {
                      const cleanInput = sizeInputValue
                        .replace(/\(normal\)/gi, "")
                        .trim();
                      const active = cleanInput === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={() => {
                            setIsSizeMenuOpen(false);
                            applyMediaSize(opt.value);
                          }}
                          className={`w-full text-left px-2.5 py-1 hover:bg-subtle transition-colors cursor-pointer flex items-center justify-between ${
                            active
                              ? "bg-accent/15 text-accent font-semibold"
                              : "text-foreground"
                          }`}
                        >
                          <span>{opt.label}</span>
                          {active && (
                            <Check className="w-3 h-3 text-accent shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>,
                  document.body,
                )}
            </div>

            {extraToolbarActions}

            <div className="w-px h-3.5 bg-border mx-0.5" />

            <button
              type="button"
              title={deleteLabel}
              onClick={() => deleteNode()}
              className="p-1 rounded-md text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  );
};
