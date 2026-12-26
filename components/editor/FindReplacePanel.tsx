"use client";

import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ChevronUp, ChevronDown, X } from "lucide-react";
import { ConfirmActionButtons } from "@/components/ui/ConfirmActionButtons";

export interface FindReplacePanelProps {
  isOpen: boolean;
  onClose: () => void;
  findQuery: string;
  onFindQueryChange: (query: string) => void;
  searchMatchInfo: { current: number; total: number } | null;
  onFindNext: () => void;
  onFindPrev: () => void;
  caseSensitive: boolean;
  onToggleCaseSensitive: () => void;
  onReplaceCurrent: (replacement: string, bypassReadingMode?: boolean) => void;
  onReplaceAll: (replacement: string, bypassReadingMode?: boolean) => void;
  isReadingMode: boolean;
  hasNote: boolean;
}

export const FindReplacePanel: React.FC<FindReplacePanelProps> = ({
  isOpen,
  onClose,
  findQuery,
  onFindQueryChange,
  searchMatchInfo,
  onFindNext,
  onFindPrev,
  caseSensitive,
  onToggleCaseSensitive,
  onReplaceCurrent,
  onReplaceAll,
  isReadingMode,
  hasNote,
}) => {
  const [replaceText, setReplaceText] = useState("");
  const [pendingBypassAction, setPendingBypassAction] = useState<
    "current" | "all" | null
  >(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pendingBypassRef = useRef<"current" | "all" | null>(null);
  pendingBypassRef.current = pendingBypassAction;

  useEffect(() => {
    if (!isOpen || !isReadingMode) {
      setPendingBypassAction(null);
    }
  }, [isOpen, isReadingMode, findQuery]);

  useEffect(() => {
    if (!isOpen) return;

    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (pendingBypassRef.current !== null) {
          setPendingBypassAction(null);
        } else {
          onCloseRef.current();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen]);

  if (!isOpen || typeof document === "undefined") return null;

  const canReplace =
    hasNote &&
    Boolean(findQuery.trim()) &&
    Boolean(searchMatchInfo && searchMatchInfo.total > 0);

  const handleReplaceClick = (kind: "current" | "all") => {
    if (!canReplace) return;
    if (isReadingMode) {
      setPendingBypassAction(kind);
      return;
    }
    if (kind === "current") {
      onReplaceCurrent(replaceText);
    } else {
      onReplaceAll(replaceText);
    }
  };

  const handleConfirmBypass = () => {
    const kind = pendingBypassAction;
    setPendingBypassAction(null);
    if (!kind || !canReplace) return;
    if (kind === "current") {
      onReplaceCurrent(replaceText, true);
    } else {
      onReplaceAll(replaceText, true);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-label="Find and replace"
      data-floating-editor-ui="true"
      className="fixed top-16 right-4 z-[65] w-80 max-w-[calc(100vw-1.5rem)] bg-card border border-border rounded-xl p-3 font-manrope space-y-2.5 animate-in fade-in zoom-in-95 duration-100"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-foreground">
          Find and replace
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close find and replace"
          className="w-6 h-6 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-subtle transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Find row */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0 flex items-center">
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => onFindQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) onFindPrev();
                else onFindNext();
              }
            }}
            placeholder="Find..."
            aria-label="Find"
            className="w-full pl-2.5 pr-14 py-1.5 text-xs bg-subtle border border-border rounded-lg text-foreground placeholder-muted-foreground outline-hidden focus:border-accent font-manrope"
          />
          <span className="absolute right-2 text-[10px] font-mono text-muted-foreground select-none pointer-events-none">
            {findQuery.trim() && searchMatchInfo
              ? searchMatchInfo.total > 0
                ? `${searchMatchInfo.current}/${searchMatchInfo.total}`
                : "0/0"
              : ""}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleCaseSensitive}
          aria-pressed={caseSensitive}
          title="Match case"
          aria-label="Match case"
          className={`w-7 h-7 flex items-center justify-center rounded-lg border text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
            caseSensitive
              ? "bg-primary text-primary-foreground border-primary"
              : "bg-subtle text-muted-foreground border-border hover:text-foreground"
          }`}
        >
          Aa
        </button>

        <button
          type="button"
          disabled={!searchMatchInfo || searchMatchInfo.total === 0}
          onClick={onFindPrev}
          title="Previous match (Shift+Enter)"
          aria-label="Previous match"
          className="w-7 h-7 flex items-center justify-center rounded-lg border border-border bg-subtle text-foreground-subtle hover:text-foreground hover:bg-subtle-hover transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          disabled={!searchMatchInfo || searchMatchInfo.total === 0}
          onClick={onFindNext}
          title="Next match (Enter)"
          aria-label="Next match"
          className="w-7 h-7 flex items-center justify-center rounded-lg border border-border bg-subtle text-foreground-subtle hover:text-foreground hover:bg-subtle-hover transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Replace row */}
      <input
        type="text"
        value={replaceText}
        onChange={(e) => setReplaceText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && canReplace) {
            e.preventDefault();
            handleReplaceClick("current");
          }
        }}
        placeholder="Replace with..."
        aria-label="Replace with"
        className="w-full px-2.5 py-1.5 text-xs bg-subtle border border-border rounded-lg text-foreground placeholder-muted-foreground outline-hidden focus:border-accent font-manrope"
      />

      {pendingBypassAction !== null ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-foreground-subtle">
            Bypass reading mode?
          </span>
          <ConfirmActionButtons
            onConfirm={handleConfirmBypass}
            onCancel={() => setPendingBypassAction(null)}
            confirmAriaLabel="Confirm bypass reading mode"
          />
        </div>
      ) : (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={!canReplace}
            onClick={() => handleReplaceClick("current")}
            className="px-2.5 py-1 rounded-lg border border-border bg-subtle hover:bg-subtle-hover text-xs text-foreground transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Replace
          </button>
          <button
            type="button"
            disabled={!canReplace}
            onClick={() => handleReplaceClick("all")}
            className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Replace all
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
};
