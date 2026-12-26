import { useState, useEffect } from "react";
import { type Editor } from "@tiptap/react";
import { SearchHighlightPluginKey } from "../extensions";

export interface UseNoteSearchParams {
  editor: Editor | null;
  searchQuery?: string;
  selectedTopicId?: string;
  hasNote?: boolean;
  onSearchMatchChange?: (
    info: { current: number; total: number } | null,
  ) => void;
  onRegisterSearchActions?: (actions: {
    findNext: () => void;
    findPrev: () => void;
    setCaseSensitive: (caseSensitive: boolean) => void;
    replaceCurrent: (replacement: string, bypassReadingMode?: boolean) => void;
    replaceAll: (replacement: string, bypassReadingMode?: boolean) => void;
  }) => void;
}

/**
 * Synchronizes the active Find query with TipTap search highlights, match counts,
 * parent navigation callbacks, and active match scroll-into-view.
 */
export function useNoteSearch({
  editor,
  searchQuery,
  selectedTopicId,
  hasNote,
  onSearchMatchChange,
  onRegisterSearchActions,
}: UseNoteSearchParams) {
  const [localSearchMatchInfo, setLocalSearchMatchInfo] = useState<{
    current: number;
    total: number;
  } | null>(null);

  // Synchronize search query with TipTap search highlighting
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    queueMicrotask(() => {
      if (!editor.isDestroyed) {
        editor.commands.setSearchTerm(searchQuery || "");
      }
    });
  }, [searchQuery, editor, selectedTopicId]);

  // Synchronize match count and active index with parent and local state
  useEffect(() => {
    if (!editor || editor.isDestroyed || !hasNote) {
      if (searchQuery && searchQuery.trim()) {
        const info = { current: 0, total: 0 };
        setLocalSearchMatchInfo(info);
        onSearchMatchChange?.(info);
      } else {
        setLocalSearchMatchInfo(null);
        onSearchMatchChange?.(null);
      }
      return;
    }

    if (searchQuery && searchQuery.trim()) {
      const pluginState = SearchHighlightPluginKey.getState(editor.state);
      if (pluginState && pluginState.matches.length > 0) {
        const info = {
          current: pluginState.currentIndex + 1,
          total: pluginState.matches.length,
        };
        setLocalSearchMatchInfo(info);
        onSearchMatchChange?.(info);
      } else {
        const info = { current: 0, total: 0 };
        setLocalSearchMatchInfo(info);
        onSearchMatchChange?.(info);
      }
    } else {
      setLocalSearchMatchInfo(null);
      onSearchMatchChange?.(null);
    }
  }, [
    searchQuery,
    editor,
    editor?.state,
    selectedTopicId,
    hasNote,
    onSearchMatchChange,
  ]);

  // Register search and replace actions
  useEffect(() => {
    if (!editor || !onRegisterSearchActions) return;
    onRegisterSearchActions({
      findNext: () => {
        if (!editor.isDestroyed) {
          editor.commands.nextSearchMatch();
        }
      },
      findPrev: () => {
        if (!editor.isDestroyed) {
          editor.commands.prevSearchMatch();
        }
      },
      setCaseSensitive: (caseSensitive: boolean) => {
        if (!editor.isDestroyed) {
          editor.commands.setSearchCaseSensitive(caseSensitive);
        }
      },
      replaceCurrent: (replacement: string, bypassReadingMode?: boolean) => {
        if (!editor.isDestroyed && (editor.isEditable || bypassReadingMode)) {
          editor.commands.replaceCurrentMatch(replacement);
        }
      },
      replaceAll: (replacement: string, bypassReadingMode?: boolean) => {
        if (!editor.isDestroyed && (editor.isEditable || bypassReadingMode)) {
          editor.commands.replaceAllMatches(replacement);
        }
      },
    });
  }, [editor, onRegisterSearchActions]);

  // Auto-scroll active match into view
  useEffect(() => {
    if (!searchQuery?.trim()) return;
    const timeout = setTimeout(() => {
      if (editor && !editor.isDestroyed) {
        const pluginState = SearchHighlightPluginKey.getState(editor.state);
        const activeMatch =
          pluginState && pluginState.matches[pluginState.currentIndex];
        if (activeMatch) {
          editor.commands.expandSectionForPos(activeMatch.from);
        }
      }
      const activeEl = editor?.view?.dom?.querySelector(
        ".editor-search-match-active",
      );
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 40);
    return () => clearTimeout(timeout);
  }, [searchQuery, editor, editor?.state]);

  return { localSearchMatchInfo };
}
