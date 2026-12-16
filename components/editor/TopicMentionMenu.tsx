"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";
import { Search } from "lucide-react";
import { SyllabusItem } from "@/types/syllabus";

export interface TopicMentionMenuProps {
  editor: Editor | null;
  syllabusItems: SyllabusItem[];
  isReadingMode?: boolean;
}

interface FlattenedTopic {
  id: string;
  title: string;
  path: string;
}

function flattenTopics(
  items: SyllabusItem[],
  ancestors: string[] = [],
): FlattenedTopic[] {
  const result: FlattenedTopic[] = [];
  for (const item of items) {
    result.push({
      id: item.id,
      title: item.title,
      path: ancestors.join(" / "),
    });
    if (item.children && item.children.length > 0) {
      result.push(...flattenTopics(item.children, [...ancestors, item.title]));
    }
  }
  return result;
}

function clampMenuCoords(
  caret: { left: number; bottom: number; top: number },
  width = 256,
  height = 248,
): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(8, Math.min(caret.left, vw - width - 8));
  const belowTop = caret.bottom + 6;
  const top =
    belowTop + height <= vh - 8
      ? belowTop
      : Math.max(8, caret.top - height - 6);
  return { top, left };
}

export const TopicMentionMenu: React.FC<TopicMentionMenuProps> = ({
  editor,
  syllabusItems,
  isReadingMode = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [triggerPos, setTriggerPos] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );

  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const shouldScrollActiveRef = useRef(false);
  const isOpenRef = useRef(false);
  isOpenRef.current = isOpen;

  const flatTopics = useMemo(
    () => flattenTopics(syllabusItems || []),
    [syllabusItems],
  );

  const filteredTopics = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flatTopics;
    return flatTopics.filter(
      (t) =>
        t.title.toLowerCase().includes(q) || t.path.toLowerCase().includes(q),
    );
  }, [flatTopics, query]);

  const closeMenu = useCallback(() => {
    setIsOpen(false);
    setTriggerPos(null);
    setQuery("");
    setActiveIndex(0);
    setCoords(null);
  }, []);

  // Detect typing `@` in editable prose blocks (not codeBlock or inline code)
  useEffect(() => {
    if (!editor || editor.isDestroyed || isReadingMode) {
      closeMenu();
      return;
    }

    const handleUpdate = ({ transaction }: { transaction: any }) => {
      if (!editor.isEditable || !editor.isFocused || !transaction?.docChanged) {
        return;
      }
      if (isOpenRef.current) return;

      const { state, view } = editor;
      const { selection } = state;
      if (!selection.empty) return;

      const { $from } = selection;
      if ($from.parent.type.name === "codeBlock") return;
      if ($from.marks().some((m) => m.type.name === "code")) return;
      if ($from.parentOffset < 1) return;

      const offset = $from.parentOffset;
      const charBefore = $from.parent.textBetween(
        offset - 1,
        offset,
        undefined,
        "\ufffc",
      );
      if (charBefore !== "@") return;

      const prevChar =
        offset >= 2
          ? $from.parent.textBetween(offset - 2, offset - 1, undefined, "\ufffc")
          : "";
      if (prevChar && !/[\s(\[,]/.test(prevChar)) return;

      const atPos = selection.from - 1;
      try {
        const caret = view.coordsAtPos(selection.from);
        setTriggerPos(atPos);
        setQuery("");
        setActiveIndex(0);
        setCoords(clampMenuCoords(caret));
        setIsOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
        });
      } catch {}
    };

    editor.on("update", handleUpdate);
    return () => {
      editor.off("update", handleUpdate);
    };
  }, [editor, isReadingMode, closeMenu]);

  // Dismissal listeners (outside pointerdown, scroll, resize)
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      closeMenu();
    };

    const handleScrollOrResize = (e: Event) => {
      if (popoverRef.current?.contains(e.target as Node)) return;
      closeMenu();
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [isOpen, closeMenu]);

  useEffect(() => {
    shouldScrollActiveRef.current = true;
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (filteredTopics.length > 0 && activeIndex >= filteredTopics.length) {
      shouldScrollActiveRef.current = true;
      setActiveIndex(0);
    }
  }, [filteredTopics.length, activeIndex]);

  useEffect(() => {
    if (!isOpen || !shouldScrollActiveRef.current) return;
    shouldScrollActiveRef.current = false;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      '[data-mention-active="true"]',
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isOpen, query]);

  const selectTopic = useCallback(
    (topic: FlattenedTopic) => {
      if (!editor || editor.isDestroyed || triggerPos === null) {
        closeMenu();
        return;
      }
      const from = triggerPos;
      const to = Math.min(editor.state.doc.content.size, triggerPos + 1);
      closeMenu();
      editor
        .chain()
        .focus()
        .insertContentAt({ from, to }, [
          {
            type: "topicMention",
            attrs: { topicId: topic.id, label: topic.title },
          },
          { type: "text", text: " " },
        ])
        .run();
    },
    [editor, triggerPos, closeMenu],
  );

  if (
    !isOpen ||
    !coords ||
    isReadingMode ||
    typeof document === "undefined"
  ) {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      data-floating-editor-ui="true"
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        zIndex: 9999,
      }}
      className="w-64 bg-card border border-border rounded-xl overflow-hidden font-manrope text-xs select-none animate-in fade-in zoom-in-95 duration-100"
    >
      <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-border-subtle">
        <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (filteredTopics.length > 0) {
                shouldScrollActiveRef.current = true;
                setActiveIndex((prev) => (prev + 1) % filteredTopics.length);
              }
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (filteredTopics.length > 0) {
                shouldScrollActiveRef.current = true;
                setActiveIndex(
                  (prev) =>
                    (prev - 1 + filteredTopics.length) % filteredTopics.length,
                );
              }
            } else if (e.key === "Enter") {
              e.preventDefault();
              const chosen = filteredTopics[activeIndex];
              if (chosen) selectTopic(chosen);
            } else if (e.key === "Escape") {
              (e.nativeEvent as any).__theseusEscapeHandled = true;
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              closeMenu();
              editor?.commands.focus();
            }
          }}
          placeholder="Search topics..."
          aria-label="Search topics to mention"
          className="w-full bg-transparent text-xs text-foreground placeholder-muted-foreground outline-hidden font-manrope"
        />
      </div>

      <div ref={listRef} className="max-h-52 overflow-y-auto p-1">
        {filteredTopics.length === 0 ? (
          <div className="px-2.5 py-3 text-center text-[11px] text-muted-foreground">
            No matching topics
          </div>
        ) : (
          filteredTopics.map((topic, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={topic.id}
                type="button"
                data-mention-active={isActive ? "true" : undefined}
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={() => selectTopic(topic)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer flex flex-col ${
                  isActive
                    ? "bg-subtle text-foreground"
                    : "text-foreground-subtle hover:bg-subtle hover:text-foreground"
                }`}
              >
                <span className="truncate font-medium">{topic.title}</span>
                {topic.path && (
                  <span className="truncate text-[10px] text-muted-foreground">
                    {topic.path}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>,
    document.body,
  );
};
