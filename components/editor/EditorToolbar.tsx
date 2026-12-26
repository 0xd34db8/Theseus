"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { type Editor } from "@tiptap/react";
import {
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Highlighter,
  Code,
  List,
  ListOrdered,
  CheckSquare,
  Quote,
  FileCode,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Minus,
  Sigma,
  RemoveFormatting,
  ChevronUp,
  ChevronDown,
  Check,
} from "lucide-react";
import {
  FONT_SIZE_OPTIONS,
  formatMediaSizeLabel,
  resolveMediaWidthFromSize,
} from "./mediaSizePresets";
import { TableSizePicker } from "./TableSizePicker";

export interface EditorToolbarProps {
  editor: Editor | null;
  compact?: boolean;
  className?: string;
  showHistory?: boolean;
  showClearFormatting?: boolean;
  onSlideUp?: () => void;
}

const DEFAULT_TEXT_FONT_SIZE = 14;

export function EditorToolbar({
  editor,
  compact = false,
  className = "",
  showHistory = true,
  showClearFormatting = true,
  onSlideUp,
}: EditorToolbarProps) {
  const btnClass = (isActive: boolean, isDisabled: boolean = false) =>
    `${compact ? "p-1" : "p-1.5"} rounded transition-colors cursor-pointer ${
      isDisabled
        ? "text-muted-foreground/40 cursor-not-allowed"
        : isActive
          ? "bg-card text-foreground font-semibold shadow-2xs"
          : "text-foreground-subtle hover:bg-card hover:text-foreground"
    }`;

  const iconClass = compact ? "w-3 h-3" : "w-3.5 h-3.5";
  const dividerClass = compact
    ? "w-px h-3.5 bg-border mx-0.5 shrink-0"
    : "w-px h-4 bg-border mx-1 shrink-0";

  // Force re-render when TipTap selection, marks, focus, or history state changes
  const [, setToolbarTick] = useState(0);

  // Font & Item Size Combobox state
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState(String(DEFAULT_TEXT_FONT_SIZE));
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const comboboxRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isTypingRef = useRef(false);
  const initialInputValueRef = useRef("");
  const skipNextBlurApplyRef = useRef(false);

  const updatePopoverCoords = useCallback(() => {
    if (comboboxRef.current) {
      const rect = comboboxRef.current.getBoundingClientRect();
      const popoverWidth = Math.max(rect.width, 116);
      const maxLeft =
        typeof window !== "undefined"
          ? window.innerWidth - popoverWidth - 8
          : rect.left;
      const left = Math.max(8, Math.min(rect.left, maxLeft));
      setPopoverCoords({
        top: rect.bottom + 4,
        left,
        width: popoverWidth,
      });
    }
  }, []);

  const toggleOpen = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) updatePopoverCoords();
      return next;
    });
  }, [updatePopoverCoords]);

  const getSelectedMediaNode = useCallback((): {
    type: "image" | "youtube";
    attrs: Record<string, any>;
  } | null => {
    if (!editor) return null;
    if (editor.isActive("image")) {
      return { type: "image", attrs: editor.getAttributes("image") };
    }
    if (editor.isActive("youtube")) {
      return { type: "youtube", attrs: editor.getAttributes("youtube") };
    }

    const { from, to } = editor.state.selection;
    let found: { type: "image" | "youtube"; attrs: Record<string, any> } | null =
      null;
    editor.state.doc.nodesBetween(from, to, (node) => {
      if (
        !found &&
        (node.type.name === "image" || node.type.name === "youtube")
      ) {
        found = {
          type: node.type.name as "image" | "youtube",
          attrs: node.attrs,
        };
      }
    });
    return found;
  }, [editor]);

  // Compute active size for text, image, or embed
  const getActiveSize = useCallback(() => {
    if (!editor || editor.isDestroyed) return String(DEFAULT_TEXT_FONT_SIZE);

    // 1. If an image or YouTube embed is selected
    const mediaNode = getSelectedMediaNode();
    if (mediaNode) {
      const parentEl =
        editor.view?.dom?.closest(".ProseMirror") || editor.view?.dom;
      const maxW = parentEl?.clientWidth || 700;
      return formatMediaSizeLabel(mediaNode.attrs.width, maxW);
    }

    // 2. Check storedMarks first (collapsed cursor with newly chosen size), then selection marks
    try {
      const marks =
        editor.state.storedMarks ?? editor.state.selection.$from.marks();
      const fontSizeMark = marks.find((m) => m.type.name === "fontSize");
      if (fontSizeMark?.attrs?.size) {
        const parsed = parseInt(String(fontSizeMark.attrs.size), 10);
        if (!isNaN(parsed) && parsed > 0) {
          return String(parsed);
        }
      }
    } catch {}

    // 3. Custom fontSize mark across range selections
    const customSize = editor.getAttributes("fontSize")?.size;
    if (customSize) {
      const parsed = parseInt(String(customSize), 10);
      if (!isNaN(parsed) && parsed > 0) {
        return String(parsed);
      }
    }

    // 4. Computed style at ProseMirror selection position (works even when focus is in toolbar input)
    try {
      const domAt = editor.view?.domAtPos(editor.state.selection.from);
      if (domAt?.node) {
        const el =
          domAt.node instanceof HTMLElement
            ? domAt.node
            : domAt.node.parentElement;
        if (el && editor.view?.dom?.contains(el)) {
          const computed = window.getComputedStyle(el).fontSize;
          if (computed) {
            const parsed = Math.round(parseFloat(computed));
            if (!isNaN(parsed) && parsed > 0) {
              return String(parsed);
            }
          }
        }
      }
    } catch {}

    // 5. Fallback to active window selection DOM node
    try {
      const sel = window.getSelection();
      if (sel && sel.anchorNode) {
        const el =
          sel.anchorNode instanceof HTMLElement
            ? sel.anchorNode
            : sel.anchorNode.parentElement;
        if (el && editor.view?.dom?.contains(el)) {
          const computed = window.getComputedStyle(el).fontSize;
          if (computed) {
            const parsed = Math.round(parseFloat(computed));
            if (!isNaN(parsed) && parsed > 0) {
              return String(parsed);
            }
          }
        }
      }
    } catch {}

    return String(DEFAULT_TEXT_FONT_SIZE);
  }, [editor, getSelectedMediaNode]);

  // Keep toolbar active states and size combobox in sync with editor state
  useEffect(() => {
    if (!editor) return;

    const syncToolbar = () => {
      setToolbarTick((t) => (t + 1) % 1_000_000);
      if (!isTypingRef.current) {
        setInputValue(getActiveSize());
      }
    };

    syncToolbar();

    editor.on("selectionUpdate", syncToolbar);
    editor.on("transaction", syncToolbar);
    editor.on("update", syncToolbar);
    editor.on("focus", syncToolbar);
    editor.on("blur", syncToolbar);

    return () => {
      editor.off("selectionUpdate", syncToolbar);
      editor.off("transaction", syncToolbar);
      editor.off("update", syncToolbar);
      editor.off("focus", syncToolbar);
      editor.off("blur", syncToolbar);
    };
  }, [editor, getActiveSize]);

  // Dismissal and repositioning listeners for dropdown popover
  useEffect(() => {
    if (!isOpen) return;

    updatePopoverCoords();

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (
        comboboxRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleScrollOrResize = (e: Event) => {
      if (popoverRef.current?.contains(e.target as Node)) {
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

  const applySize = (rawVal: string) => {
    if (!editor) return;
    const clean = rawVal.replace(/\(normal\)|\(default\)/gi, "").trim();
    const num = parseInt(clean, 10);

    const activeMediaType: "image" | "youtube" | null = editor.isActive("image")
      ? "image"
      : editor.isActive("youtube")
        ? "youtube"
        : null;

    const { from, to } = editor.state.selection;
    let hasMedia = false;
    editor.state.doc.nodesBetween(from, to, (node) => {
      if (node.type.name === "image" || node.type.name === "youtube") {
        hasMedia = true;
      }
    });

    let resolvedMediaDisplay: string | null = null;
    if (activeMediaType || hasMedia) {
      const parentEl =
        editor.view?.dom?.closest(".ProseMirror") || editor.view?.dom;
      const maxW = parentEl?.clientWidth || 700;
      const minW = activeMediaType === "youtube" ? 160 : 80;
      const { width: targetWidth, displayValue } = resolveMediaWidthFromSize(
        rawVal,
        maxW,
        minW,
      );
      resolvedMediaDisplay = displayValue;

      if (activeMediaType) {
        editor
          .chain()
          .focus()
          .updateAttributes(activeMediaType, { width: targetWidth })
          .run();
      } else if (hasMedia) {
        editor.state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type.name === "image" || node.type.name === "youtube") {
            editor.commands.command(({ tr }) => {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                width: targetWidth,
              });
              return true;
            });
          }
        });
      }
    }

    if (activeMediaType && resolvedMediaDisplay) {
      setInputValue(resolvedMediaDisplay);
      return;
    }

    const lowered = clean.toLowerCase();
    if (
      clean === "" ||
      lowered === "normal" ||
      lowered === "default" ||
      isNaN(num)
    ) {
      editor.chain().focus().unsetFontSize().run();
      setInputValue(String(DEFAULT_TEXT_FONT_SIZE));
      return;
    }

    const clamped = Math.max(8, Math.min(120, num));
    if (clamped === DEFAULT_TEXT_FONT_SIZE && !editor.isActive("heading")) {
      editor.chain().focus().unsetFontSize().run();
    } else {
      editor.chain().focus().setFontSize(`${clamped}px`).run();
    }
    setInputValue(String(clamped));
  };

  if (!editor) return null;

  const isMediaSelected = Boolean(getSelectedMediaNode());

  return (
    <div
      className={`w-full flex items-center gap-1 bg-subtle text-foreground-subtle overflow-x-auto no-scrollbar flex-nowrap sm:flex-wrap ${
        compact
          ? "px-2 py-1.5 text-[11px]"
          : "px-3 sm:px-6 md:px-8 py-2 text-xs"
      } ${className}`}
    >
      {/* Undo / Redo */}
      {showHistory && (
        <>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            className={btnClass(false, !editor.can().undo())}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className={iconClass} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            className={btnClass(false, !editor.can().redo())}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className={iconClass} />
          </button>
          <div className={dividerClass} />
        </>
      )}

      {/* Font & Item Size Combobox */}
      <div
        ref={comboboxRef}
        className={`relative inline-flex items-center bg-card border border-border rounded text-foreground outline-hidden transition-all duration-150 ${
          compact ? "text-[11px] h-6" : "text-xs h-7 rounded-md"
        }`}
      >
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onFocus={(e) => {
            initialInputValueRef.current = inputValue;
            isTypingRef.current = true;
            e.target.select();
          }}
          onBlur={() => {
            isTypingRef.current = false;
            if (skipNextBlurApplyRef.current) {
              skipNextBlurApplyRef.current = false;
              return;
            }
            if (inputValue.trim() !== initialInputValueRef.current.trim()) {
              applySize(inputValue);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              skipNextBlurApplyRef.current = true;
              isTypingRef.current = false;
              applySize(inputValue);
              setIsOpen(false);
              inputRef.current?.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              (e.nativeEvent as any).__theseusEscapeHandled = true;
              e.nativeEvent.stopImmediatePropagation();
              isTypingRef.current = false;
              skipNextBlurApplyRef.current = true;
              setIsOpen(false);
              setInputValue(getActiveSize());
              inputRef.current?.blur();
            }
          }}
          placeholder={String(DEFAULT_TEXT_FONT_SIZE)}
          style={{
            fieldSizing: "content",
            width: `${Math.max(2, (inputValue || "").length)}ch`,
          }}
          className="min-w-[2rem] max-w-[7.5rem] px-1.5 py-0.5 text-center bg-transparent outline-none font-medium text-foreground select-all box-content transition-all duration-150"
          title="Font & item size (type any number or select)"
          aria-label="Font and item size"
        />

        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={toggleOpen}
          className="h-full px-1 hover:bg-subtle text-muted-foreground hover:text-foreground transition-colors cursor-pointer border-l border-border flex items-center justify-center rounded-r shrink-0"
          title="Select size"
          aria-label="Select size preset"
        >
          <ChevronDown className="w-3 h-3" />
        </button>

        {/* Dropdown Popover via React Portal directly into document.body */}
        {isOpen &&
          popoverCoords &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={popoverRef}
              data-floating-editor-ui="true"
              style={{
                position: "fixed",
                top: `${popoverCoords.top}px`,
                left: `${popoverCoords.left}px`,
                minWidth: `${popoverCoords.width}px`,
                zIndex: 9999,
              }}
              className="bg-card border border-border rounded-xl shadow-xl py-1 animate-in fade-in zoom-in-95 duration-100 max-h-56 overflow-y-auto font-manrope text-xs"
            >
              {FONT_SIZE_OPTIONS.map((opt) => {
                const cleanInput = inputValue
                  .replace(/\(normal\)|\(default\)/gi, "")
                  .trim();
                const active = cleanInput === opt.value;
                const displayLabel = isMediaSelected
                  ? opt.label
                  : opt.value === String(DEFAULT_TEXT_FONT_SIZE)
                    ? `${opt.value} (default)`
                    : opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={() => {
                      skipNextBlurApplyRef.current = true;
                      isTypingRef.current = false;
                      setIsOpen(false);
                      applySize(opt.value);
                    }}
                    className={`w-full text-left px-2.5 py-1 hover:bg-subtle transition-colors cursor-pointer flex items-center justify-between ${
                      active
                        ? "bg-accent/15 text-accent font-semibold"
                        : "text-foreground"
                    }`}
                  >
                    <span>{displayLabel}</span>
                    {active && <Check className="w-3 h-3 text-accent shrink-0" />}
                  </button>
                );
              })}
            </div>,
            document.body,
          )}
      </div>

      <div className={dividerClass} />

      {/* Inline Marks: Bold, Italic, Underline, Strike, Highlight, Code */}
      {[
        {
          key: "bold",
          title: "Bold (Ctrl+B)",
          active: editor.isActive("bold"),
          onClick: () => editor.chain().focus().toggleBold().run(),
          Icon: Bold,
        },
        {
          key: "italic",
          title: "Italic (Ctrl+I)",
          active: editor.isActive("italic"),
          onClick: () => editor.chain().focus().toggleItalic().run(),
          Icon: Italic,
        },
        {
          key: "underline",
          title: "Underline (Ctrl+U)",
          active: editor.isActive("underline"),
          onClick: () => editor.chain().focus().toggleUnderline().run(),
          Icon: UnderlineIcon,
        },
        {
          key: "strike",
          title: "Strikethrough",
          active: editor.isActive("strike"),
          onClick: () => editor.chain().focus().toggleStrike().run(),
          Icon: Strikethrough,
        },
        {
          key: "highlight",
          title: "Highlight marker",
          active: editor.isActive("highlight"),
          onClick: () => editor.chain().focus().toggleHighlight().run(),
          Icon: Highlighter,
        },
        {
          key: "code",
          title: "Inline Code (Ctrl+E)",
          active: editor.isActive("code"),
          onClick: () => editor.chain().focus().toggleCode().run(),
          Icon: Code,
        },
      ].map(({ key, title, active, onClick, Icon }) => (
        <button
          key={key}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
          className={btnClass(active)}
          title={title}
        >
          <Icon className={iconClass} />
        </button>
      ))}

      <div className={dividerClass} />

      {/* Lists & Structural Elements */}
      {[
        {
          key: "bulletList",
          title: "Bullet list",
          active: editor.isActive("bulletList"),
          onClick: () => editor.chain().focus().toggleBulletList().run(),
          Icon: List,
        },
        {
          key: "orderedList",
          title: "Numbered list",
          active: editor.isActive("orderedList"),
          onClick: () => editor.chain().focus().toggleOrderedList().run(),
          Icon: ListOrdered,
        },
        {
          key: "taskList",
          title: "Checklist / Todo (Ctrl+Shift+9)",
          active: editor.isActive("taskList"),
          onClick: () => editor.chain().focus().toggleTaskList().run(),
          Icon: CheckSquare,
        },
        {
          key: "blockquote",
          title: "Quote block",
          active: editor.isActive("blockquote"),
          onClick: () => editor.chain().focus().toggleBlockquote().run(),
          Icon: Quote,
        },
        {
          key: "codeBlock",
          title: "Code block",
          active: editor.isActive("codeBlock"),
          onClick: () => editor.chain().focus().toggleCodeBlock().run(),
          Icon: FileCode,
        },
        {
          key: "hr",
          title: "Horizontal Divider",
          active: false,
          onClick: () => editor.chain().focus().setHorizontalRule().run(),
          Icon: Minus,
        },
      ].map(({ key, title, active, onClick, Icon }) => (
        <button
          key={key}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
          className={btnClass(active)}
          title={title}
        >
          <Icon className={iconClass} />
        </button>
      ))}

      <TableSizePicker
        editor={editor}
        buttonClassName={btnClass(editor.isActive("table"))}
        iconClassName={iconClass}
      />

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() =>
          editor
            .chain()
            .focus()
            .insertContent({
              type: "mathNode",
              attrs: { latex: "E = mc^2", display: "no" },
            })
            .run()
        }
        className={btnClass(editor.isActive("mathNode"))}
        title="Insert LaTeX Formula"
      >
        <Sigma className={iconClass} />
      </button>

      <div className={dividerClass} />

      {/* Alignment */}
      {[
        { align: "left", title: "Align Left (Ctrl+Shift+L)", Icon: AlignLeft },
        { align: "center", title: "Align Center (Ctrl+Shift+E)", Icon: AlignCenter },
        { align: "right", title: "Align Right (Ctrl+Shift+R)", Icon: AlignRight },
        { align: "justify", title: "Align Justify (Ctrl+Shift+J)", Icon: AlignJustify },
      ].map(({ align, title, Icon }) => (
        <button
          key={align}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().setTextAlign(align).run()}
          className={btnClass(editor.isActive({ textAlign: align }))}
          title={title}
        >
          <Icon className={iconClass} />
        </button>
      ))}

      {/* Clear Formatting */}
      {showClearFormatting && (
        <>
          <div className={dividerClass} />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              editor.chain().focus().unsetAllMarks().clearNodes().run()
            }
            className={btnClass(false)}
            title="Clear formatting"
          >
            <RemoveFormatting className={iconClass} />
          </button>
        </>
      )}

      {/* Slide Up Ribbon Button */}
      {onSlideUp && (
        <div className="ml-auto flex items-center pl-1 shrink-0">
          <div className={dividerClass} />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onSlideUp}
            className={btnClass(false)}
            title="Hide ribbon"
            aria-label="Hide ribbon"
          >
            <ChevronUp className={iconClass} />
          </button>
        </div>
      )}
    </div>
  );
}
