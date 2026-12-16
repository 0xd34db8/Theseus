"use client";

import React from "react";
import { type Editor } from "@tiptap/react";
import {
  Edit3,
  X,
  ArrowLeft,
  Loader2,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Search,
} from "lucide-react";
import { SyllabusItem, TopicStatus } from "@/types/syllabus";
import { TopicStatusMenu } from "./TopicStatusMenu";

export interface NoteEditorHeaderProps {
  selectedTopic: SyllabusItem;
  isEditingTitle: boolean;
  titleValue: string;
  titleInputRef: React.RefObject<HTMLInputElement | null>;
  onTitleValueChange: (value: string) => void;
  onStartEditTitle: () => void;
  onSaveTitle: () => void;
  onCancelEditTitle: () => void;
  onUpdateStatus: (topicId: string, status: TopicStatus) => void;
  isFullscreen: boolean;
  isFullscreenSearchOpen: boolean;
  fullscreenSearchInputRef: React.RefObject<HTMLInputElement | null>;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  localSearchMatchInfo: { current: number; total: number } | null;
  editor: Editor | null;
  onCloseFullscreenSearch: () => void;
  isReadingMode: boolean;
  isAiGenerating: boolean;
  hasCopiedNotePrompt: boolean;
  onAiGenerateNotes: () => void;
  onCopyNotePrompt: () => void;
  onToggleReadingMode: () => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
  onBackToTree?: () => void;
}

/**
 * Top bar of the active NoteEditor displaying status selector, editable topic title,
 * fullscreen search bar, AI actions, reading mode, fullscreen toggle, and close control.
 */
export const NoteEditorHeader: React.FC<NoteEditorHeaderProps> = ({
  selectedTopic,
  isEditingTitle,
  titleValue,
  titleInputRef,
  onTitleValueChange,
  onStartEditTitle,
  onSaveTitle,
  onCancelEditTitle,
  onUpdateStatus,
  isFullscreen,
  isFullscreenSearchOpen,
  fullscreenSearchInputRef,
  searchQuery,
  onSearchChange,
  localSearchMatchInfo,
  editor,
  onCloseFullscreenSearch,
  isReadingMode,
  isAiGenerating,
  hasCopiedNotePrompt,
  onAiGenerateNotes,
  onCopyNotePrompt,
  onToggleReadingMode,
  onToggleFullscreen,
  onClose,
  onBackToTree,
}) => (
  <div className="relative pt-4 sm:pt-5 pb-3 sm:pb-4 px-3 sm:px-6 md:px-8 border-b border-border-subtle flex items-center justify-between gap-2">
    {/* Left: Mobile Back Button + Status Selector Pill */}
    <div className="flex items-center  sm:gap-2 min-w-0 z-10">
      {onBackToTree && (
        <button
          type="button"
          onClick={onBackToTree}
          className="md:hidden flex items-center gap-1 px-2 py-1 text-xs text-foreground-subtle hover:text-foreground rounded-lg hover:bg-subtle transition-colors cursor-pointer"
          title="Back to Topics"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden xs:inline text-[11px] font-medium">
            Tree
          </span>
        </button>
      )}

      <span className="hidden sm:inline text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
        Status:
      </span>
      <TopicStatusMenu
        topicId={selectedTopic.id}
        status={selectedTopic.status}
        onUpdateStatus={onUpdateStatus}
      />
    </div>

    {/* Centered Topic Title: Click to Rename inline */}
    {isEditingTitle ? (
      <div className="absolute left-1/2 -translate-x-1/2 max-w-[50%] xs:max-w-[55%] w-full flex items-center justify-center z-10">
        <input
          ref={titleInputRef}
          type="text"
          value={titleValue}
          onChange={(e) => onTitleValueChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSaveTitle();
            else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              (e.nativeEvent as any).__theseusEscapeHandled = true;
              e.nativeEvent.stopImmediatePropagation();
              onCancelEditTitle();
            }
          }}
          onBlur={onSaveTitle}
          autoFocus
          className="text-lg sm:text-2xl font-light text-foreground tracking-tight text-center bg-transparent border-b-2 border-accent focus:outline-hidden px-2 py-0.5 w-full font-manrope"
        />
      </div>
    ) : (
      <div className="absolute left-1/2 -translate-x-1/2 max-w-[36%] xs:max-w-[42%] sm:max-w-[50%] flex items-center justify-center">
        <button
          type="button"
          onClick={onStartEditTitle}
          className="group flex items-center gap-1.5 px-2 sm:px-3 py-1 rounded-xl hover:bg-subtle transition-colors cursor-pointer max-w-full"
          title="Click to rename topic"
        >
          <h2 className="text-base sm:text-xl md:text-2xl font-light text-foreground tracking-tight truncate">
            {selectedTopic.title}
          </h2>
          <Edit3 className="w-3.5 h-3.5 text-neutral-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 hidden sm:block" />
        </button>
      </div>
    )}

    {/* Right Actions: AI Notes + Reading Mode + Fullscreen & Close */}
    <div className="flex items-center gap-1.5 sm:gap-2 z-10 shrink-0">
      {/* Fullscreen Search Bar: Kept hidden until Ctrl+F / Cmd+F is pressed */}
      {isFullscreen && isFullscreenSearchOpen && (
        <div className="flex items-center gap-1.5 px-3 py-1 bg-card border border-border rounded-full shadow-xs transition-all animate-in fade-in zoom-in-95 duration-150">
          <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            ref={fullscreenSearchInputRef}
            type="text"
            value={searchQuery || ""}
            onChange={(e) => onSearchChange?.(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) {
                  editor?.commands.prevSearchMatch();
                } else {
                  editor?.commands.nextSearchMatch();
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                (e.nativeEvent as any).__theseusEscapeHandled = true;
                e.nativeEvent.stopImmediatePropagation();
                onCloseFullscreenSearch();
                onSearchChange?.("");
                e.currentTarget.blur();
                editor?.commands.focus();
              }
            }}
            placeholder="Find in note..."
            aria-label="Find in note"
            className="w-32 xs:w-40 sm:w-48 lg:w-56 text-xs bg-transparent text-foreground placeholder-muted-foreground outline-hidden font-manrope"
          />

          {searchQuery ? (
            <div className="flex items-center gap-0.5 shrink-0">
              {localSearchMatchInfo && (
                <span className="text-[10px] text-muted-foreground font-mono select-none px-1">
                  {localSearchMatchInfo.total > 0
                    ? `${localSearchMatchInfo.current}/${localSearchMatchInfo.total}`
                    : "0/0"}
                </span>
              )}
              {localSearchMatchInfo && localSearchMatchInfo.total > 1 && (
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => editor?.commands.prevSearchMatch()}
                    className="p-0.5 text-muted-foreground hover:text-foreground rounded-xs hover:bg-subtle cursor-pointer"
                    title="Previous match (Shift+Enter)"
                  >
                    <ChevronUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => editor?.commands.nextSearchMatch()}
                    className="p-0.5 text-muted-foreground hover:text-foreground rounded-xs hover:bg-subtle cursor-pointer"
                    title="Next match (Enter)"
                  >
                    <ChevronDown className="w-3 h-3" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => onSearchChange?.("")}
                className="p-0.5 text-muted-foreground hover:text-foreground rounded-full hover:bg-subtle cursor-pointer transition-colors"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => {
              onCloseFullscreenSearch();
              onSearchChange?.("");
            }}
            className="p-1 text-muted-foreground hover:text-foreground rounded-full hover:bg-subtle cursor-pointer ml-0.5 shrink-0"
            title="Close search (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* AI Notes Button: Hidden in Reading Mode */}
      {!isReadingMode && (
        <div className="inline-flex items-center rounded-full bg-linear-to-r from-green-600 to-emerald-600 text-white shadow-2xs hover:shadow-2xs transition-all overflow-hidden text-xs font-medium whitespace-nowrap shrink-0">
          <button
            type="button"
            onClick={onAiGenerateNotes}
            disabled={isAiGenerating}
            className="flex items-center gap-1.5 pl-3 pr-2.5 py-1 hover:bg-black/10 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            title="Generate comprehensive study notes with AI"
          >
            {isAiGenerating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-white shrink-0" />
                <span className="hidden xs:inline">Generating...</span>
              </>
            ) : (
              <span className="whitespace-nowrap">AI Notes</span>
            )}
          </button>
          <div className="w-px h-3.5 bg-white/25 shrink-0" />
          <button
            type="button"
            onClick={onCopyNotePrompt}
            className="flex items-center justify-center px-2 py-1 hover:bg-black/10 transition-colors cursor-pointer shrink-0"
            title={
              hasCopiedNotePrompt ? "Prompt Copied" : "Copy study note prompt"
            }
          >
            {hasCopiedNotePrompt ? (
              <Check className="w-3.5 h-3.5 text-white" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-white" />
            )}
          </button>
        </div>
      )}

      {/* Reading Mode Toggle Button */}
      <button
        type="button"
        onClick={onToggleReadingMode}
        className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors cursor-pointer shrink-0 ${
          isReadingMode
            ? "bg-accent/20 text-accent hover:bg-accent/30"
            : "text-muted-foreground hover:text-foreground hover:bg-subtle"
        }`}
        title={isReadingMode ? "Exit reading mode" : "Reading mode"}
        aria-label={isReadingMode ? "Exit reading mode" : "Reading mode"}
      >
        <BookOpen className="w-4 h-4" />
      </button>

      {/* Fullscreen Toggle Button */}
      <button
        type="button"
        onClick={onToggleFullscreen}
        className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-subtle text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
        title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen"}
        aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
      >
        {isFullscreen ? (
          <Minimize2 className="w-4 h-4" />
        ) : (
          <Maximize2 className="w-4 h-4" />
        )}
      </button>

      {/* Close Note Button */}
      <button
        type="button"
        onClick={onClose}
        className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-subtle text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
        title="Close Note"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  </div>
);
