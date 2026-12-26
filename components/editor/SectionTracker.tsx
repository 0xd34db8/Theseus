"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";

export interface EditorSection {
  id: string;
  pos: number;
  level: number;
  text: string;
}

export interface SectionTrackerProps {
  editor: Editor | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onSectionsCountChange?: (count: number) => void;
}

function extractSections(editor: Editor): EditorSection[] {
  if (!editor || editor.isDestroyed) return [];
  const items: EditorSection[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const text = node.textContent.trim();
      if (text) {
        items.push({
          id: `${pos}-${node.attrs.level}`,
          pos,
          level: Number(node.attrs.level) || 1,
          text,
        });
      }
      return false;
    }
    return true;
  });
  return items;
}

function resolveHeadingElement(editor: Editor, pos: number): HTMLElement | null {
  try {
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) return dom;
    const atPos = editor.view.domAtPos(pos + 1);
    const base =
      atPos.node instanceof HTMLElement
        ? atPos.node
        : atPos.node.parentElement;
    return base?.closest("h1, h2, h3, h4, h5, h6") || null;
  } catch {
    return null;
  }
}

export const SectionTracker: React.FC<SectionTrackerProps> = ({
  editor,
  scrollContainerRef,
  onSectionsCountChange,
}) => {
  const [sections, setSections] = useState<EditorSection[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);

  const railRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollLockIdRef = useRef<string | null>(null);
  const scrollLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sectionsRef = useRef<EditorSection[]>(sections);
  sectionsRef.current = sections;
  const onSectionsCountChangeRef = useRef(onSectionsCountChange);
  onSectionsCountChangeRef.current = onSectionsCountChange;

  const cancelScheduledClose = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelScheduledClose();
    closeTimerRef.current = setTimeout(() => {
      setIsOpen(false);
    }, 150);
  }, [cancelScheduledClose]);

  useEffect(() => {
    return () => {
      cancelScheduledClose();
      if (scrollLockTimerRef.current) {
        clearTimeout(scrollLockTimerRef.current);
        scrollLockTimerRef.current = null;
      }
    };
  }, [cancelScheduledClose]);

  const computeActiveSection = useCallback(() => {
    const currentSections = sectionsRef.current;
    const container = scrollContainerRef.current;
    if (!editor || editor.isDestroyed || !container || currentSections.length === 0) {
      setActiveId(null);
      return;
    }

    if (scrollLockIdRef.current) {
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const threshold = containerRect.top + 88;
    let nextActive = currentSections[0].id;

    for (const sec of currentSections) {
      const el = resolveHeadingElement(editor, sec.pos);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.top <= threshold) {
        nextActive = sec.id;
      } else {
        break;
      }
    }

    setActiveId(nextActive);
  }, [editor, scrollContainerRef]);

  // Sync sections whenever editor content changes
  useEffect(() => {
    if (!editor) {
      setSections([]);
      onSectionsCountChangeRef.current?.(0);
      return;
    }

    const syncSections = () => {
      if (editor.isDestroyed) return;
      const next = extractSections(editor);
      setSections((prev) => {
        if (
          prev.length === next.length &&
          prev.every(
            (p, idx) =>
              p.id === next[idx].id &&
              p.pos === next[idx].pos &&
              p.level === next[idx].level &&
              p.text === next[idx].text,
          )
        ) {
          return prev;
        }
        return next;
      });
      onSectionsCountChangeRef.current?.(next.length);
      requestAnimationFrame(computeActiveSection);
    };

    syncSections();
    editor.on("update", syncSections);
    editor.on("create", syncSections);
    editor.on("transaction", syncSections);

    return () => {
      editor.off("update", syncSections);
      editor.off("create", syncSections);
      editor.off("transaction", syncSections);
    };
  }, [editor, computeActiveSection]);

  // Track active section while scrolling the editor container
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        computeActiveSection();
      });
    };

    computeActiveSection();
    container.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      container.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, [scrollContainerRef, computeActiveSection, sections.length]);

  const updatePopoverCoords = useCallback(() => {
    if (!railRef.current) return;
    const railRect = railRef.current.getBoundingClientRect();
    const popoverWidth = popoverRef.current?.offsetWidth || 210;
    const popoverHeight = popoverRef.current?.offsetHeight || Math.min(sections.length * 32 + 24, 320);
    const viewportH = window.innerHeight;

    const left = Math.max(8, railRect.left - popoverWidth - 10);
    const centeredTop = railRect.top + railRect.height / 2 - popoverHeight / 2;
    const top = Math.max(12, Math.min(centeredTop, viewportH - popoverHeight - 12));

    setPopoverCoords({ top, left });
  }, [sections.length]);

  useEffect(() => {
    if (!isOpen) return;

    updatePopoverCoords();
    const rafId = requestAnimationFrame(updatePopoverCoords);

    const handlePointerDownOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        railRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsOpen(false);
      }
    };

    const handleResize = () => {
      updatePopoverCoords();
    };

    document.addEventListener("mousedown", handlePointerDownOutside);
    document.addEventListener("touchstart", handlePointerDownOutside);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("mousedown", handlePointerDownOutside);
      document.removeEventListener("touchstart", handlePointerDownOutside);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [isOpen, updatePopoverCoords]);

  const handleJumpToSection = useCallback(
    (sec: EditorSection) => {
      const container = scrollContainerRef.current;
      if (!editor || editor.isDestroyed || !container) return;

      editor.commands.expandSectionForPos(sec.pos);

      const el = resolveHeadingElement(editor, sec.pos);
      if (!el) return;

      const containerRect = container.getBoundingClientRect();
      const headingRect = el.getBoundingClientRect();
      const targetTop =
        container.scrollTop + (headingRect.top - containerRect.top) - 20;

      setActiveId(sec.id);
      scrollLockIdRef.current = sec.id;
      if (scrollLockTimerRef.current) {
        clearTimeout(scrollLockTimerRef.current);
      }
      scrollLockTimerRef.current = setTimeout(() => {
        scrollLockIdRef.current = null;
        computeActiveSection();
      }, 450);

      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: "smooth",
      });
    },
    [editor, scrollContainerRef, computeActiveSection],
  );

  if (!editor || sections.length === 0) {
    return null;
  }

  const minLevel = Math.min(...sections.map((s) => s.level));

  return (
    <>
      {/* Minimal right-edge section indicator rail */}
      <div
        ref={railRef}
        onMouseEnter={() => {
          cancelScheduledClose();
          setIsOpen(true);
        }}
        onMouseLeave={scheduleClose}
        onClick={(e) => {
          e.stopPropagation();
          cancelScheduledClose();
          setIsOpen((prev) => !prev);
        }}
        role="navigation"
        aria-label="Document sections"
        className="absolute right-2.5 sm:right-3.5 top-1/2 -translate-y-1/2 z-20 flex flex-col items-end gap-2.5 py-2 px-1.5 cursor-pointer select-none max-h-[60%] overflow-y-auto no-scrollbar"
      >
        {sections.map((sec) => {
          const isActive = sec.id === activeId;
          const RAIL_WIDTH_PX = [20, 15, 11, 8, 6, 4];
          const depth = Math.min(
            RAIL_WIDTH_PX.length - 1,
            Math.max(0, sec.level - minLevel),
          );

          return (
            <span
              key={sec.id}
              title={sec.text}
              style={{ width: `${RAIL_WIDTH_PX[depth]}px` }}
              className={`block rounded-full transition-all duration-150 ${
                isActive
                  ? "h-[3px] bg-foreground"
                  : "h-[2px] bg-muted-foreground/45 hover:bg-muted-foreground/80"
              }`}
            />
          );
        })}
      </div>

      {/* Expanded Section List Popover via Portal */}
      {isOpen &&
        popoverCoords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-floating-editor-ui="true"
            onMouseEnter={cancelScheduledClose}
            onMouseLeave={scheduleClose}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            style={{
              position: "fixed",
              top: `${popoverCoords.top}px`,
              left: `${popoverCoords.left}px`,
              zIndex: 9996,
            }}
            className="min-w-[180px] max-w-[240px] max-h-[60vh] overflow-y-auto no-scrollbar bg-card border border-border rounded-2xl px-2 py-2 font-manrope select-none animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex flex-col gap-0.5">
              {sections.map((sec) => {
                const isActive = sec.id === activeId;
                const indentPx = Math.min(5, Math.max(0, sec.level - minLevel)) * 10;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => handleJumpToSection(sec)}
                    title={sec.text}
                    style={{ paddingLeft: `${10 + indentPx}px` }}
                    className={`w-full text-left pr-2.5 py-1 rounded-lg text-[13px] leading-snug truncate transition-colors cursor-pointer ${
                      isActive
                        ? "text-accent font-medium"
                        : "text-foreground-subtle hover:text-foreground hover:bg-subtle"
                    }`}
                  >
                    {sec.text}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
