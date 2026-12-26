"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Search,
  X,
  Replace,
  Key,
  Check,
  Loader2,
  ChevronRight,
} from "lucide-react";
import type { SyllabusItem, TopicNote } from "@/types/syllabus";
import { getAllNotesForSyllabus } from "@/lib/storage";
import { searchSyllabusNotes } from "@/lib/globalSearch";
import { THEMES } from "@/lib/theme";
import { useTheme } from "@/hooks/useTheme";

export interface SettingsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  syllabusId: string;
  syllabusItems: SyllabusItem[];
  getCachedNotes: () => Map<string, TopicNote>;
  onFlushActiveEditor: () => void;
  onSelectGlobalResult: (topicId: string, query: string) => void;
  onClearGlobalHighlight?: () => void;
  onOpenFindReplace: () => void;
  canFindReplace: boolean;
  onOpenApiKey: () => void;
  apiKeyConfigured: boolean;
}

export const SettingsSidebar: React.FC<SettingsSidebarProps> = ({
  isOpen,
  onClose,
  syllabusId,
  syllabusItems,
  getCachedNotes,
  onFlushActiveEditor,
  onSelectGlobalResult,
  onClearGlobalHighlight,
  onOpenFindReplace,
  canFindReplace,
  onOpenApiKey,
  apiKeyConfigured,
}) => {
  const { theme: currentTheme, setTheme } = useTheme();
  const [globalQuery, setGlobalQuery] = useState("");
  const [notesMap, setNotesMap] = useState<Map<string, TopicNote>>(
    () => new Map(),
  );
  const [isLoadingNotes, setIsLoadingNotes] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    onFlushActiveEditor();
    setIsLoadingNotes(true);

    const loadNotes = async () => {
      try {
        const stored = await getAllNotesForSyllabus(syllabusId);
        if (cancelled) return;
        const merged = new Map<string, TopicNote>();
        for (const rec of stored) {
          if (rec?.topicId && rec.note) {
            merged.set(rec.topicId, rec.note);
          }
        }
        const cached = getCachedNotes();
        cached.forEach((note, topicId) => {
          merged.set(topicId, note);
        });
        setNotesMap(merged);
      } finally {
        if (!cancelled) {
          setIsLoadingNotes(false);
        }
      }
    };

    void loadNotes();
    requestAnimationFrame(() => searchInputRef.current?.focus());

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, syllabusId, getCachedNotes, onFlushActiveEditor, onClose]);

  const results = useMemo(() => {
    if (!globalQuery.trim()) return [];
    return searchSyllabusNotes(syllabusItems, notesMap, globalQuery);
  }, [syllabusItems, notesMap, globalQuery]);

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      data-floating-editor-ui="true"
      className="fixed inset-0 z-[70] flex justify-end font-manrope"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/30 animate-in fade-in duration-150"
      />

      {/* Flat Right-Edge Drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="relative z-10 w-80 sm:w-96 max-w-[92vw] h-full bg-card border-l border-border flex flex-col animate-in slide-in-from-right duration-150"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-border-subtle shrink-0">
          <h2 className="text-sm font-medium text-foreground m-0">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-7 h-7 flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-subtle transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-border-subtle">
          {/* 1. Global Search */}
          <section className="p-4 space-y-2.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Global search
            </div>
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={globalQuery}
                onChange={(e) => {
                  const next = e.target.value;
                  setGlobalQuery(next);
                  if (!next.trim()) {
                    onClearGlobalHighlight?.();
                  }
                }}
                placeholder="Search all notes..."
                aria-label="Search all notes"
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-subtle border border-border rounded-lg text-foreground placeholder-muted-foreground outline-hidden focus:border-accent font-manrope"
              />
              {globalQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setGlobalQuery("");
                    onClearGlobalHighlight?.();
                  }}
                  aria-label="Clear global search"
                  className="absolute right-2 p-0.5 text-muted-foreground hover:text-foreground rounded cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {globalQuery.trim() && (
              <div className="max-h-64 overflow-y-auto space-y-1 pt-0.5">
                {isLoadingNotes ? (
                  <div className="flex items-center gap-2 py-3 px-2 text-xs text-muted-foreground">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Searching...</span>
                  </div>
                ) : results.length === 0 ? (
                  <div className="py-3 px-2 text-xs text-muted-foreground">
                    No matches found
                  </div>
                ) : (
                  results.map((result) => (
                    <button
                      key={result.topicId}
                      type="button"
                      onClick={() => {
                        onSelectGlobalResult(
                          result.topicId,
                          globalQuery.trim(),
                        );
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg border border-transparent hover:border-border hover:bg-subtle transition-colors cursor-pointer space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="text-xs font-medium text-foreground truncate">
                          {result.topicTitle}
                        </span>
                        <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                          {result.matchCount}
                        </span>
                      </div>
                      {result.breadcrumb && (
                        <div className="text-[10px] text-muted-foreground truncate">
                          {result.breadcrumb}
                        </div>
                      )}
                      {result.snippet && (
                        <div className="text-[11px] text-foreground-subtle line-clamp-2 leading-snug">
                          {result.snippet}
                        </div>
                      )}
                    </button>
                  ))
                )}
              </div>
            )}
          </section>

          {/* 2. Find & Replace */}
          <section className="p-4 space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Editor
            </div>
            <button
              type="button"
              disabled={!canFindReplace}
              onClick={() => {
                onClose();
                onOpenFindReplace();
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border text-xs transition-colors ${
                canFindReplace
                  ? "bg-card text-foreground hover:bg-subtle cursor-pointer"
                  : "bg-subtle text-muted-foreground cursor-not-allowed opacity-60"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Replace className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="truncate">Find and replace</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            </button>
          </section>

          {/* 3. Appearance / Theme */}
          <section className="p-4 space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Appearance
            </div>
            <div className="space-y-0.5">
              {THEMES.map((option) => {
                const isSelected = currentTheme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setTheme(option.id)}
                    className={`w-full px-2.5 py-1.5 text-xs flex items-center justify-between rounded-lg transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-subtle text-foreground font-medium"
                        : "text-foreground-subtle hover:bg-subtle hover:text-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="flex items-center -space-x-1 shrink-0">
                        <span
                          className="w-3 h-3 rounded-full border border-border"
                          style={{ backgroundColor: option.swatch[0] }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-border"
                          style={{ backgroundColor: option.swatch[1] }}
                        />
                      </span>
                      <span className="truncate">{option.name}</span>
                    </span>
                    {isSelected && (
                      <Check className="w-3.5 h-3.5 text-accent shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. API */}
          <section className="p-4 space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              API
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenApiKey();
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border bg-card hover:bg-subtle text-xs text-foreground transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Key className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="truncate">API Key</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {apiKeyConfigured && (
                  <span className="text-[11px] text-muted-foreground">
                    Configured
                  </span>
                )}
                <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
              </span>
            </button>
          </section>
        </div>
      </aside>
    </div>,
    document.body,
  );
};
