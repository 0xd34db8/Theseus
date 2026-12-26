"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  NodeViewWrapper,
  NodeViewContent,
  type NodeViewProps,
} from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import {
  Copy,
  Check,
  IndentIncrease,
  Maximize2,
  Minimize2,
  Search,
  ChevronUp,
  ChevronDown,
  X,
} from "lucide-react";
import { lowlight, LANGUAGE_LABELS } from "./lowlight";
import { formatCode } from "@/lib/codeFormatter";
import {
  computeCodeEnterEdit,
  computeCodeIndentGuides,
  findMatchingBracket,
  moveLinesInText,
  wrapSelectionWithPair,
} from "@/lib/codeBrackets";
import {
  createCodeHistory,
  pushCodeHistory,
  undoCodeHistory,
  redoCodeHistory,
  type CodeHistoryStack,
} from "@/lib/codeHistory";

interface FindMatchRange {
  start: number;
  end: number;
}

function renderTextWithDecorations(
  text: string,
  cursor: { pos: number },
  matchedBrackets: [number, number] | null,
  findMatches: FindMatchRange[],
  activeMatchIdx: number,
  keyPrefix: string,
): React.ReactNode {
  const start = cursor.pos;
  const end = start + text.length;
  cursor.pos = end;

  if (!text) return text;

  const hasBracket =
    matchedBrackets !== null &&
    ((matchedBrackets[0] >= start && matchedBrackets[0] < end) ||
      (matchedBrackets[1] >= start && matchedBrackets[1] < end));

  const overlappingMatches: Array<{ idx: number; start: number; end: number }> =
    [];
  for (let i = 0; i < findMatches.length; i++) {
    const m = findMatches[i];
    if (m.end <= start) continue;
    if (m.start >= end) break;
    overlappingMatches.push({
      idx: i,
      start: Math.max(start, m.start),
      end: Math.min(end, m.end),
    });
  }

  if (!hasBracket && overlappingMatches.length === 0) {
    return text;
  }

  const cutSet = new Set<number>([start, end]);
  if (matchedBrackets) {
    const [b1, b2] = matchedBrackets;
    if (b1 >= start && b1 < end) {
      cutSet.add(b1);
      cutSet.add(b1 + 1);
    }
    if (b2 >= start && b2 < end) {
      cutSet.add(b2);
      cutSet.add(b2 + 1);
    }
  }
  for (const m of overlappingMatches) {
    cutSet.add(m.start);
    cutSet.add(m.end);
  }

  const cuts = Array.from(cutSet).sort((a, b) => a - b);
  const pieces: React.ReactNode[] = [];

  for (let i = 0; i < cuts.length - 1; i++) {
    const segStart = cuts[i];
    const segEnd = cuts[i + 1];
    if (segEnd <= segStart) continue;

    const slice = text.slice(segStart - start, segEnd - start);
    const isBracket =
      matchedBrackets !== null &&
      (segStart === matchedBrackets[0] || segStart === matchedBrackets[1]);
    const matchEntry = overlappingMatches.find(
      (m) => segStart >= m.start && segEnd <= m.end,
    );

    let node: React.ReactNode = slice;
    if (isBracket) {
      node = (
        <span key={`${keyPrefix}-b-${segStart}`} className="theseus-bracket-match">
          {node}
        </span>
      );
    }
    if (matchEntry) {
      const isActive = matchEntry.idx === activeMatchIdx;
      node = (
        <mark
          key={`${keyPrefix}-m-${segStart}`}
          data-code-find-active={isActive ? "true" : undefined}
          className={
            isActive
              ? "bg-amber-500/80 text-white rounded-[2px]"
              : "bg-amber-400/35 text-inherit rounded-[2px]"
          }
        >
          {node}
        </mark>
      );
    }
    pieces.push(node);
  }

  return pieces;
}

function renderHastNode(
  node: any,
  key: React.Key,
  cursor: { pos: number },
  matchedBrackets: [number, number] | null,
  findMatches: FindMatchRange[],
  activeMatchIdx: number,
): React.ReactNode {
  if (!node) return null;
  if (node.type === "text") {
    return renderTextWithDecorations(
      node.value || "",
      cursor,
      matchedBrackets,
      findMatches,
      activeMatchIdx,
      String(key),
    );
  }
  if (node.type === "element") {
    const classNames = Array.isArray(node.properties?.className)
      ? node.properties.className.join(" ")
      : typeof node.properties?.className === "string"
        ? node.properties.className
        : undefined;
    const children = Array.isArray(node.children)
      ? node.children.map((child: any, idx: number) =>
          renderHastNode(
            child,
            `${String(key)}-${idx}`,
            cursor,
            matchedBrackets,
            findMatches,
            activeMatchIdx,
          ),
        )
      : null;
    return (
      <span key={key} className={classNames}>
        {children}
      </span>
    );
  }
  if (Array.isArray(node.children)) {
    return node.children.map((child: any, idx: number) =>
      renderHastNode(
        child,
        `${String(key)}-${idx}`,
        cursor,
        matchedBrackets,
        findMatches,
        activeMatchIdx,
      ),
    );
  }
  return null;
}

function CodeIndentGuides({
  code,
  className,
}: {
  code: string;
  className: string;
}) {
  const { step, levels } = useMemo(() => computeCodeIndentGuides(code), [code]);

  if (!code || !levels.some((lvl) => lvl > 0)) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    >
      {levels.map((level, lineIdx) => (
        <div key={lineIdx} className="relative text-transparent">
          {"\u00a0"}
          {level > 0 &&
            Array.from({ length: level }, (_, guideIdx) => (
              <span
                key={guideIdx}
                data-depth={Math.min(guideIdx, 4)}
                className="theseus-code-indent-guide"
                style={{ left: `${guideIdx * step}ch` }}
              />
            ))}
        </div>
      ))}
    </div>
  );
}

export function CodeBlockComponent({
  node,
  editor,
  getPos,
}: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  const [formatted, setFormatted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isEditable, setIsEditable] = useState<boolean>(
    () => editor?.isEditable ?? true,
  );
  const [fullscreenCode, setFullscreenCode] = useState<string>(
    () => node.textContent || "",
  );
  const [cursorOffset, setCursorOffset] = useState<number>(0);
  const [isFindOpen, setIsFindOpen] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>("");
  const [activeMatchIdx, setActiveMatchIdx] = useState<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const fullscreenScrollRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<CodeHistoryStack>(
    createCodeHistory(node.textContent || ""),
  );

  useEffect(() => {
    if (!editor) return;
    const syncEditable = () => {
      setIsEditable(Boolean(editor.isEditable));
    };
    syncEditable();
    editor.on("update", syncEditable);
    editor.on("transaction", syncEditable);
    return () => {
      editor.off("update", syncEditable);
      editor.off("transaction", syncEditable);
    };
  }, [editor]);

  // Keep fullscreen buffer synced when node text changes externally (e.g. undo/redo or format)
  useEffect(() => {
    if (isFullscreen) {
      setFullscreenCode(node.textContent || "");
    }
  }, [isFullscreen, node.textContent]);

  // Focus fullscreen textarea on open
  useEffect(() => {
    if (isFullscreen && isEditable) {
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    }
  }, [isFullscreen, isEditable]);

  // Reset fullscreen find state when closing fullscreen
  useEffect(() => {
    if (!isFullscreen) {
      setIsFindOpen(false);
      setFindQuery("");
      setActiveMatchIdx(0);
    }
  }, [isFullscreen]);

  const applyCodeUpdate = useCallback(
    (nextCode: string) => {
      if (!editor || editor.isDestroyed || !editor.isEditable) return;
      const pos = typeof getPos === "function" ? getPos() : undefined;
      if (typeof pos !== "number") return;
      const currentNode = editor.state.doc.nodeAt(pos);
      if (!currentNode) return;
      const from = pos + 1;
      const to = pos + currentNode.nodeSize - 1;
      if (currentNode.textContent === nextCode) return;
      editor.view.dispatch(editor.state.tr.insertText(nextCode, from, to));
    },
    [editor, getPos],
  );

  const recordFullscreenHistory = useCallback(
    (nextCode: string, selStart: number, selEnd: number, forceNew = false) => {
      historyRef.current = pushCodeHistory(
        historyRef.current,
        nextCode,
        selStart,
        selEnd,
        { forceNew },
      );
    },
    [],
  );

  // Handle Ctrl+F, Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z, Ctrl+A, and Escape inside code-block fullscreen
  useEffect(() => {
    if (!isFullscreen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const inFindInput = e.target === findInputRef.current;

      if (mod && key === "f") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
        return;
      }

      if (mod && !e.altKey && !inFindInput) {
        const isUndo = key === "z" && !e.shiftKey;
        const isRedo = key === "y" || (key === "z" && e.shiftKey);
        if (isUndo || isRedo) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          if (!isEditable) return;
          const stepped = isUndo
            ? undoCodeHistory(historyRef.current)
            : redoCodeHistory(historyRef.current);
          if (!stepped.entry) return;
          historyRef.current = stepped.history;
          const { text, selStart, selEnd } = stepped.entry;
          setFullscreenCode(text);
          setCursorOffset(selStart);
          applyCodeUpdate(text);
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.selectionStart = Math.min(selStart, el.value.length);
              el.selectionEnd = Math.min(selEnd, el.value.length);
            }
          });
          return;
        }

        if (key === "a" && !e.shiftKey) {
          const el = textareaRef.current;
          if (el) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            el.focus();
            el.selectionStart = 0;
            el.selectionEnd = el.value.length;
          }
          return;
        }
      }

      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (isFindOpen) {
          setIsFindOpen(false);
          setFindQuery("");
          setActiveMatchIdx(0);
          if (isEditable) {
            requestAnimationFrame(() => textareaRef.current?.focus());
          }
          return;
        }
        setIsFullscreen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isFullscreen, isFindOpen, isEditable, applyCodeUpdate]);

  const rawLang = (node.attrs.language || "").trim().toLowerCase();
  const codeText = node.textContent || "";

  // Infer language if not explicitly provided
  const detectedLang = useMemo(() => {
    if (rawLang) return rawLang;
    if (!codeText || codeText.trim().length < 5) return "plaintext";
    try {
      const auto = lowlight.highlightAuto(codeText);
      return auto.data?.language || "plaintext";
    } catch {
      return "plaintext";
    }
  }, [rawLang, codeText]);

  const activeLang = rawLang || detectedLang;
  const badgeLabel =
    LANGUAGE_LABELS[activeLang] ||
    (activeLang ? activeLang.toUpperCase() : "CODE");

  const handleCopy = useCallback(async () => {
    try {
      const textToCopy = isFullscreen ? fullscreenCode : node.textContent || "";
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy code block content:", err);
    }
  }, [isFullscreen, fullscreenCode, node.textContent]);

  const handleFormat = useCallback(() => {
    if (!isEditable) return;
    const source = isFullscreen ? fullscreenCode : node.textContent || "";
    if (!source.trim()) return;
    const next = formatCode(source, activeLang);
    if (isFullscreen) {
      const sel = textareaRef.current?.selectionStart ?? next.length;
      const clampedSel = Math.min(sel, next.length);
      setFullscreenCode(next);
      recordFullscreenHistory(next, clampedSel, clampedSel, true);
    }
    applyCodeUpdate(next);
    setFormatted(true);
    setTimeout(() => setFormatted(false), 1600);
  }, [
    isEditable,
    isFullscreen,
    fullscreenCode,
    node.textContent,
    activeLang,
    applyCodeUpdate,
    recordFullscreenHistory,
  ]);

  const highlightedTree = useMemo(() => {
    if (!isFullscreen) return null;
    if (!fullscreenCode) return null;
    if (!activeLang || activeLang === "plaintext") return null;
    try {
      if (!lowlight.registered(activeLang)) return null;
      return lowlight.highlight(activeLang, fullscreenCode);
    } catch {
      return null;
    }
  }, [isFullscreen, fullscreenCode, activeLang]);

  const lineCount = useMemo(() => {
    if (!isFullscreen) return 1;
    return Math.max(1, fullscreenCode.split("\n").length);
  }, [isFullscreen, fullscreenCode]);

  const matchedBrackets = useMemo(() => {
    if (!isFullscreen) return null;
    return findMatchingBracket(fullscreenCode, cursorOffset);
  }, [isFullscreen, fullscreenCode, cursorOffset]);

  const findMatches = useMemo<FindMatchRange[]>(() => {
    if (!isFullscreen || !findQuery) return [];
    const haystack = fullscreenCode.toLowerCase();
    const needle = findQuery.toLowerCase();
    if (!needle) return [];
    const matches: FindMatchRange[] = [];
    let from = 0;
    while (from <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, from);
      if (idx === -1) break;
      matches.push({ start: idx, end: idx + needle.length });
      from = idx + Math.max(1, needle.length);
    }
    return matches;
  }, [isFullscreen, fullscreenCode, findQuery]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery]);

  useEffect(() => {
    if (findMatches.length === 0) {
      if (activeMatchIdx !== 0) setActiveMatchIdx(0);
    } else if (activeMatchIdx >= findMatches.length) {
      setActiveMatchIdx(0);
    }
  }, [findMatches.length, activeMatchIdx]);

  useEffect(() => {
    if (!isFullscreen || !isFindOpen || !findQuery || findMatches.length === 0) {
      return;
    }
    const activeEl = fullscreenScrollRef.current?.querySelector<HTMLElement>(
      '[data-code-find-active="true"]',
    );
    activeEl?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [isFullscreen, isFindOpen, findQuery, activeMatchIdx, findMatches.length]);

  const goToNextMatch = () => {
    if (findMatches.length === 0) return;
    setActiveMatchIdx((prev) => (prev + 1) % findMatches.length);
  };

  const goToPrevMatch = () => {
    if (findMatches.length === 0) return;
    setActiveMatchIdx(
      (prev) => (prev - 1 + findMatches.length) % findMatches.length,
    );
  };

  const handleFullscreenTextareaKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    const el = e.currentTarget;
    const isAltGraph = e.getModifierState?.("AltGraph") ?? false;

    if (
      !e.nativeEvent.isComposing &&
      (isAltGraph || (!e.ctrlKey && !e.metaKey && !e.altKey))
    ) {
      const wrapped = wrapSelectionWithPair(
        el.value,
        el.selectionStart,
        el.selectionEnd,
        e.key,
      );
      if (wrapped) {
        e.preventDefault();
        const direction = el.selectionDirection || "none";
        setFullscreenCode(wrapped.text);
        setCursorOffset(wrapped.selStart);
        recordFullscreenHistory(
          wrapped.text,
          wrapped.selStart,
          wrapped.selEnd,
          true,
        );
        applyCodeUpdate(wrapped.text);
        requestAnimationFrame(() => {
          el.setSelectionRange(wrapped.selStart, wrapped.selEnd, direction);
        });
        return;
      }
    }

    if (
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.key === "ArrowUp" || e.key === "ArrowDown")
    ) {
      e.preventDefault();
      const direction = e.key === "ArrowUp" ? -1 : 1;
      const moved = moveLinesInText(
        el.value,
        el.selectionStart,
        el.selectionEnd,
        direction,
      );
      if (!moved) return;
      setFullscreenCode(moved.text);
      setCursorOffset(moved.selStart);
      recordFullscreenHistory(moved.text, moved.selStart, moved.selEnd, true);
      applyCodeUpdate(moved.text);
      requestAnimationFrame(() => {
        el.selectionStart = moved.selStart;
        el.selectionEnd = moved.selEnd;
      });
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      const val = el.value;
      const start = el.selectionStart;
      const end = el.selectionEnd;

      if (!e.shiftKey && start === end) {
        const next = val.slice(0, start) + "  " + val.slice(end);
        const nextPos = start + 2;
        setFullscreenCode(next);
        recordFullscreenHistory(next, nextPos, nextPos, true);
        applyCodeUpdate(next);
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = nextPos;
        });
        return;
      }

      const lineStart = val.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const effectiveEnd = end > start && val[end - 1] === "\n" ? end - 1 : end;
      const nextNl = val.indexOf("\n", effectiveEnd);
      const lineEnd = nextNl === -1 ? val.length : nextNl;
      const segment = val.slice(lineStart, lineEnd);
      const lines = segment.split("\n");

      let firstDelta = 0;
      let totalDelta = 0;
      const updated = lines
        .map((line, idx) => {
          if (!e.shiftKey) {
            if (idx === 0) firstDelta = 2;
            totalDelta += 2;
            return "  " + line;
          }
          let removed = 0;
          if (line.startsWith("\t")) removed = 1;
          else if (line.startsWith("  ")) removed = 2;
          else if (line.startsWith(" ")) removed = 1;
          if (idx === 0) firstDelta = -removed;
          totalDelta -= removed;
          return line.slice(removed);
        })
        .join("\n");

      if (totalDelta === 0) return;
      const next = val.slice(0, lineStart) + updated + val.slice(lineEnd);
      const nextStart = Math.max(lineStart, start + firstDelta);
      const nextEnd = Math.max(nextStart, end + totalDelta);
      setFullscreenCode(next);
      recordFullscreenHistory(next, nextStart, nextEnd, true);
      applyCodeUpdate(next);
      requestAnimationFrame(() => {
        el.selectionStart = nextStart;
        el.selectionEnd = nextEnd;
      });
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      const val = el.value;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const edit = computeCodeEnterEdit(val, start, end);
      const next = val.slice(0, start) + edit.insert + val.slice(end);
      const nextPos = start + edit.cursorOffset;
      setFullscreenCode(next);
      setCursorOffset(nextPos);
      recordFullscreenHistory(next, nextPos, nextPos, true);
      applyCodeUpdate(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = nextPos;
      });
    }
  };

  const renderToolbarActions = (inFullscreen: boolean) => (
    <div
      className="flex items-center gap-1"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {inFullscreen && (
        <button
          type="button"
          onClick={() => {
            if (isFindOpen) {
              setIsFindOpen(false);
              setFindQuery("");
              setActiveMatchIdx(0);
              if (isEditable) {
                requestAnimationFrame(() => textareaRef.current?.focus());
              }
            } else {
              setIsFindOpen(true);
              requestAnimationFrame(() => {
                findInputRef.current?.focus();
                findInputRef.current?.select();
              });
            }
          }}
          className={`inline-flex items-center justify-center p-1.5 rounded-md transition-colors cursor-pointer ${
            isFindOpen
              ? "bg-subtle-active text-code-fg"
              : "text-muted-foreground hover:text-foreground hover:bg-subtle-hover active:bg-subtle-active"
          }`}
          title="Find in code (Ctrl+F)"
          aria-label="Find in code"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
      )}

      {isEditable && (
        <button
          type="button"
          onClick={handleFormat}
          disabled={!codeText.trim() && !(inFullscreen && fullscreenCode.trim())}
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-foreground-subtle hover:text-foreground hover:bg-subtle-hover active:bg-subtle-active transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          title="Format code"
        >
          {formatted ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400 font-medium text-[11px]">
                Formatted
              </span>
            </>
          ) : (
            <>
              <IndentIncrease className="w-3.5 h-3.5 text-muted-foreground" />
              <span className="text-[11px]">Format</span>
            </>
          )}
        </button>
      )}

      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-foreground-subtle hover:text-foreground hover:bg-subtle-hover active:bg-subtle-active transition-colors cursor-pointer"
        title="Copy code to clipboard"
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-emerald-400 font-medium text-[11px]">
              Copied
            </span>
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5 text-muted-foreground" />
            <span className="text-[11px]">Copy</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => {
          if (inFullscreen) {
            setIsFullscreen(false);
          } else {
            const currentText = node.textContent || "";
            historyRef.current = createCodeHistory(
              currentText,
              currentText.length,
              currentText.length,
            );
            setFullscreenCode(currentText);
            setIsFullscreen(true);
          }
        }}
        className="inline-flex items-center justify-center p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle-hover active:bg-subtle-active transition-colors cursor-pointer"
        title={inFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen"}
        aria-label={inFullscreen ? "Exit Fullscreen" : "Fullscreen"}
      >
        {inFullscreen ? (
          <Minimize2 className="w-3.5 h-3.5" />
        ) : (
          <Maximize2 className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );

  return (
    <NodeViewWrapper
      spellCheck={false}
      className="theseus-code-block-wrapper relative my-5 rounded-xl border border-code-border bg-code-bg text-code-fg overflow-hidden group font-sans"
    >
      {/* Code Block Header Toolbar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between px-3.5 py-1.5 bg-code-header border-b border-code-border text-xs select-none"
      >
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold tracking-wider text-foreground-subtle uppercase px-2 py-0.5 rounded bg-code-badge-bg border border-code-border">
            {badgeLabel}
          </span>
          {!rawLang && detectedLang && detectedLang !== "plaintext" && (
            <span className="text-[10px] text-muted-foreground/75 font-sans">
              (auto-detected)
            </span>
          )}
        </div>

        {renderToolbarActions(false)}
      </div>

      {/* Code Editor Surface */}
      <pre
        spellCheck={false}
        onMouseDown={(e) => {
          if (
            e.target !== e.currentTarget ||
            !editor ||
            editor.isDestroyed ||
            !editor.isEditable
          ) {
            return;
          }
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos !== "number") return;
          const blockStart = pos + 1;
          const blockEnd = pos + node.nodeSize - 1;
          const coords = editor.view.posAtCoords({
            left: e.clientX,
            top: e.clientY,
          });
          const targetPos =
            coords && coords.pos >= blockStart && coords.pos <= blockEnd
              ? coords.pos
              : blockEnd;
          e.preventDefault();
          editor.view.dispatch(
            editor.state.tr.setSelection(
              TextSelection.create(editor.state.doc, targetPos),
            ),
          );
          editor.view.focus();
        }}
        className="relative p-4 overflow-x-auto whitespace-pre text-xs sm:text-sm font-mono leading-relaxed selection:bg-accent/25"
      >
        <CodeIndentGuides
          code={codeText}
          className="absolute top-4 left-4 right-4 z-0 font-mono text-[0.8125rem] leading-[1.7] whitespace-pre"
        />
        <NodeViewContent
          as={"code" as any}
          spellCheck={false}
          className={`relative z-[1] block ${activeLang ? `language-${activeLang}` : ""}`}
        />
      </pre>

      {/* Fullscreen Code Editor / Viewer Portal */}
      {isFullscreen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-floating-editor-ui="true"
            data-code-fullscreen="true"
            className="fixed inset-0 z-[80] flex flex-col bg-code-bg text-code-fg font-sans"
          >
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5 bg-code-header border-b border-code-border text-xs select-none shrink-0">
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-foreground-subtle uppercase px-2 py-0.5 rounded bg-code-badge-bg border border-code-border">
                  {badgeLabel}
                </span>
                {!rawLang && detectedLang && detectedLang !== "plaintext" && (
                  <span className="text-[10px] text-muted-foreground/75 font-sans">
                    (auto-detected)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 min-w-0">
                {isFindOpen && (
                  <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-code-bg border border-code-border text-xs">
                    <Search className="w-3 h-3 text-muted-foreground shrink-0" />
                    <input
                      ref={findInputRef}
                      type="text"
                      value={findQuery}
                      onChange={(e) => setFindQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (e.shiftKey) goToPrevMatch();
                          else goToNextMatch();
                        } else if (e.key === "Escape") {
                          (e.nativeEvent as any).__theseusEscapeHandled = true;
                          e.preventDefault();
                          e.stopPropagation();
                          e.nativeEvent.stopImmediatePropagation();
                          setIsFindOpen(false);
                          setFindQuery("");
                          setActiveMatchIdx(0);
                          if (isEditable) {
                            requestAnimationFrame(() =>
                              textareaRef.current?.focus(),
                            );
                          }
                        }
                      }}
                      placeholder="Find in code..."
                      aria-label="Find in code"
                      className="w-32 sm:w-44 bg-transparent text-xs text-code-fg placeholder-muted-foreground outline-hidden font-sans"
                    />
                    {findQuery && (
                      <>
                        <span className="text-[10px] font-mono text-muted-foreground px-1 select-none">
                          {findMatches.length > 0
                            ? `${activeMatchIdx + 1}/${findMatches.length}`
                            : "0/0"}
                        </span>
                        {findMatches.length > 1 && (
                          <div className="flex items-center">
                            <button
                              type="button"
                              onClick={goToPrevMatch}
                              className="p-0.5 text-muted-foreground hover:text-code-fg rounded-xs hover:bg-subtle-hover cursor-pointer"
                              title="Previous match (Shift+Enter)"
                              aria-label="Previous match"
                            >
                              <ChevronUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={goToNextMatch}
                              className="p-0.5 text-muted-foreground hover:text-code-fg rounded-xs hover:bg-subtle-hover cursor-pointer"
                              title="Next match (Enter)"
                              aria-label="Next match"
                            >
                              <ChevronDown className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIsFindOpen(false);
                        setFindQuery("");
                        setActiveMatchIdx(0);
                        if (isEditable) {
                          requestAnimationFrame(() =>
                            textareaRef.current?.focus(),
                          );
                        }
                      }}
                      className="p-0.5 text-muted-foreground hover:text-code-fg rounded-full hover:bg-subtle-hover cursor-pointer"
                      title="Close find (Esc)"
                      aria-label="Close find"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {renderToolbarActions(true)}
              </div>
            </div>

            <div
              ref={fullscreenScrollRef}
              className="flex-1 min-h-0 overflow-auto flex items-stretch"
            >
              <div
                aria-hidden="true"
                className="select-none text-right pr-3 pl-4 py-5 font-mono text-xs sm:text-sm leading-relaxed text-muted-foreground/50 border-r border-code-border shrink-0"
              >
                {Array.from({ length: lineCount }, (_, idx) => (
                  <div key={idx}>{idx + 1}</div>
                ))}
              </div>

              <div className="relative flex-1 min-w-0 grid">
                <CodeIndentGuides
                  code={fullscreenCode}
                  className="col-start-1 row-start-1 m-0 px-5 py-5 font-mono text-xs sm:text-sm leading-relaxed whitespace-pre z-0"
                />
                <pre
                  aria-hidden="true"
                  className="relative z-[1] col-start-1 row-start-1 m-0 px-5 py-5 font-mono text-xs sm:text-sm leading-relaxed whitespace-pre pointer-events-none"
                  style={{ tabSize: 2 }}
                >
                  <code className={activeLang ? `language-${activeLang}` : ""}>
                    {highlightedTree
                      ? renderHastNode(
                          highlightedTree,
                          "root",
                          { pos: 0 },
                          matchedBrackets,
                          findMatches,
                          activeMatchIdx,
                        )
                      : renderTextWithDecorations(
                          fullscreenCode,
                          { pos: 0 },
                          matchedBrackets,
                          findMatches,
                          activeMatchIdx,
                          "plain",
                        )}
                    {"\n "}
                  </code>
                </pre>

                {isEditable && (
                  <textarea
                    ref={textareaRef}
                    value={fullscreenCode}
                    onChange={(e) => {
                      const next = e.target.value;
                      const selStart = e.target.selectionStart ?? next.length;
                      const selEnd = e.target.selectionEnd ?? selStart;
                      setFullscreenCode(next);
                      setCursorOffset(selStart);
                      recordFullscreenHistory(next, selStart, selEnd, false);
                      applyCodeUpdate(next);
                    }}
                    onSelect={(e) => {
                      setCursorOffset(e.currentTarget.selectionStart ?? 0);
                    }}
                    onKeyUp={(e) => {
                      setCursorOffset(e.currentTarget.selectionStart ?? 0);
                    }}
                    onClick={(e) => {
                      setCursorOffset(e.currentTarget.selectionStart ?? 0);
                    }}
                    onKeyDown={handleFullscreenTextareaKeyDown}
                    wrap="off"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    aria-label="Fullscreen code editor"
                    className="relative z-[2] col-start-1 row-start-1 w-full h-full m-0 px-5 py-5 font-mono text-xs sm:text-sm leading-relaxed whitespace-pre bg-transparent text-transparent caret-code-fg selection:bg-accent/25 outline-hidden resize-none overflow-hidden"
                    style={{ tabSize: 2 }}
                  />
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  );
}
