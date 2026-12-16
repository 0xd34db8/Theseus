"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  NodeViewWrapper,
  NodeViewContent,
  type NodeViewProps,
} from "@tiptap/react";
import {
  Copy,
  Check,
  IndentIncrease,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { lowlight, LANGUAGE_LABELS } from "./lowlight";
import { formatCode } from "@/lib/codeFormatter";
import { findMatchingBracket, moveLinesInText } from "@/lib/codeBrackets";

function renderTextWithBrackets(
  text: string,
  cursor: { pos: number },
  matchedBrackets: [number, number] | null,
  keyPrefix: string,
): React.ReactNode {
  const start = cursor.pos;
  cursor.pos += text.length;
  if (!matchedBrackets || !text) {
    return text;
  }

  const [b1, b2] = matchedBrackets;
  const end = start + text.length;
  const hits: number[] = [];
  if (b1 >= start && b1 < end) hits.push(b1 - start);
  if (b2 >= start && b2 < end && b2 !== b1) hits.push(b2 - start);

  if (hits.length === 0) return text;

  const pieces: React.ReactNode[] = [];
  let prev = 0;
  for (const rel of hits) {
    if (rel > prev) {
      pieces.push(text.slice(prev, rel));
    }
    pieces.push(
      <span key={`${keyPrefix}-bm-${rel}`} className="theseus-bracket-match">
        {text[rel]}
      </span>,
    );
    prev = rel + 1;
  }
  if (prev < text.length) {
    pieces.push(text.slice(prev));
  }
  return pieces;
}

function renderHastNode(
  node: any,
  key: React.Key,
  cursor: { pos: number },
  matchedBrackets: [number, number] | null,
): React.ReactNode {
  if (!node) return null;
  if (node.type === "text") {
    return renderTextWithBrackets(
      node.value || "",
      cursor,
      matchedBrackets,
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
          renderHastNode(child, `${String(key)}-${idx}`, cursor, matchedBrackets),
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
      renderHastNode(child, `${String(key)}-${idx}`, cursor, matchedBrackets),
    );
  }
  return null;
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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

  // Escape exits code-block fullscreen without dismissing outer NoteEditor fullscreen
  useEffect(() => {
    if (!isFullscreen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsFullscreen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isFullscreen]);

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
      setFullscreenCode(next);
    }
    applyCodeUpdate(next);
    setFormatted(true);
    setTimeout(() => setFormatted(false), 1600);
  }, [isEditable, isFullscreen, fullscreenCode, node.textContent, activeLang, applyCodeUpdate]);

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

  const handleFullscreenTextareaKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    const el = e.currentTarget;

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
        setFullscreenCode(next);
        applyCodeUpdate(next);
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = start + 2;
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
      setFullscreenCode(next);
      applyCodeUpdate(next);
      requestAnimationFrame(() => {
        el.selectionStart = Math.max(lineStart, start + firstDelta);
        el.selectionEnd = Math.max(el.selectionStart, end + totalDelta);
      });
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      const val = el.value;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const lineStart = val.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const linePrefix = val.slice(lineStart, start);
      const indentMatch = linePrefix.match(/^[ \t]*/);
      const indent = indentMatch ? indentMatch[0] : "";
      const insertStr = `\n${indent}`;
      const next = val.slice(0, start) + insertStr + val.slice(end);
      setFullscreenCode(next);
      applyCodeUpdate(next);
      requestAnimationFrame(() => {
        const nextPos = start + insertStr.length;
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
      {isEditable && (
        <button
          type="button"
          onClick={handleFormat}
          disabled={!codeText.trim() && !(inFullscreen && fullscreenCode.trim())}
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-foreground-subtle hover:text-foreground hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-foreground-subtle hover:text-foreground hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer"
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
            setFullscreenCode(node.textContent || "");
            setIsFullscreen(true);
          }
        }}
        className="inline-flex items-center justify-center p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer"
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
      className="theseus-code-block-wrapper relative my-5 rounded-xl border border-border bg-[#0d1117] dark:bg-[#090d16] text-[#e6edf3] overflow-hidden group font-sans"
    >
      {/* Code Block Header Toolbar */}
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-[#161b22] dark:bg-[#0d131f] border-b border-border-subtle text-xs select-none">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase px-2 py-0.5 rounded bg-black/30 border border-white/5">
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
        className="p-4 overflow-x-auto text-xs sm:text-sm font-mono leading-relaxed selection:bg-accent/30 selection:text-white"
      >
        <NodeViewContent
          as={"code" as any}
          spellCheck={false}
          className={activeLang ? `language-${activeLang}` : ""}
        />
      </pre>

      {/* Fullscreen Code Editor / Viewer Portal */}
      {isFullscreen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-floating-editor-ui="true"
            className="fixed inset-0 z-[80] flex flex-col bg-[#0d1117] dark:bg-[#090d16] text-[#e6edf3] font-sans"
          >
            <div className="flex items-center justify-between px-4 sm:px-6 py-2.5 bg-[#161b22] dark:bg-[#0d131f] border-b border-white/10 text-xs select-none shrink-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-muted-foreground uppercase px-2 py-0.5 rounded bg-black/30 border border-white/5">
                  {badgeLabel}
                </span>
                {!rawLang && detectedLang && detectedLang !== "plaintext" && (
                  <span className="text-[10px] text-muted-foreground/75 font-sans">
                    (auto-detected)
                  </span>
                )}
              </div>

              {renderToolbarActions(true)}
            </div>

            <div className="flex-1 min-h-0 overflow-auto flex items-stretch">
              <div
                aria-hidden="true"
                className="select-none text-right pr-3 pl-4 py-5 font-mono text-xs sm:text-sm leading-relaxed text-muted-foreground/50 border-r border-white/10 shrink-0"
              >
                {Array.from({ length: lineCount }, (_, idx) => (
                  <div key={idx}>{idx + 1}</div>
                ))}
              </div>

              <div className="relative flex-1 min-w-0 grid">
                <pre
                  aria-hidden="true"
                  className="col-start-1 row-start-1 m-0 px-5 py-5 font-mono text-xs sm:text-sm leading-relaxed whitespace-pre pointer-events-none"
                  style={{ tabSize: 2 }}
                >
                  <code className={activeLang ? `language-${activeLang}` : ""}>
                    {highlightedTree
                      ? renderHastNode(
                          highlightedTree,
                          "root",
                          { pos: 0 },
                          matchedBrackets,
                        )
                      : renderTextWithBrackets(
                          fullscreenCode,
                          { pos: 0 },
                          matchedBrackets,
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
                      setFullscreenCode(next);
                      setCursorOffset(e.target.selectionStart ?? 0);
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
                    className="col-start-1 row-start-1 w-full h-full m-0 px-5 py-5 font-mono text-xs sm:text-sm leading-relaxed whitespace-pre bg-transparent text-transparent caret-[#e6edf3] selection:bg-accent/35 outline-hidden resize-none overflow-hidden"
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
