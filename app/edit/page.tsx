"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { TopBar } from "@/components/editor/TopBar";
import { SyllabusTree } from "@/components/editor/SyllabusTree";
import { NoteEditor } from "@/components/editor/NoteEditor";
import { EditorFooter } from "@/components/editor/EditorFooter";
import { SettingsSidebar } from "@/components/editor/SettingsSidebar";
import { FindReplacePanel } from "@/components/editor/FindReplacePanel";
import { SyllabusAssetProvider } from "@/components/editor/SyllabusAssetContext";
import { ApiKeyModal } from "@/components/modals/ApiKeyModal";
import { Toast } from "@/components/ui/Toast";
import { RotateCcw, AlertCircle, X } from "lucide-react";
import {
  getSavedSyllabi,
  getSyllabusById,
  saveSyllabusTree,
  getNoteForTopic,
  saveNoteForTopic,
  getActiveSyllabusId,
  getApiKey,
  cleanupUnusedDrafts,
  consumePendingToast,
} from "@/lib/storage";
import { revokeSyllabusAssetUrls } from "@/lib/assets";
import {
  initialSyllabusData,
  buildTopicNote,
  findItemById,
  findParentItem,
  updateItemInTree,
  deleteItemFromTree,
  addItemToTree,
  saveSyllabusToDevice,
  preloadSyllabusFileHandle,
} from "@/lib/syllabusUtils";
import { useTreeHistory } from "@/hooks/useTreeHistory";
import { useResizablePane } from "@/hooks/useResizablePane";
import {
  SyllabusData,
  SyllabusItem,
  TopicNote,
  TopicStatus,
} from "@/types/syllabus";

const MAX_NOTE_CACHE_SIZE = 20;

export default function EditPage() {
  const [syllabus, setSyllabus] = useState<SyllabusData>(initialSyllabusData);
  const syllabusRef = useRef<SyllabusData>(syllabus);
  syllabusRef.current = syllabus;

  const [selectedTopicId, setSelectedTopicId] = useState<string>("");
  const selectedTopicIdRef = useRef<string>(selectedTopicId);
  selectedTopicIdRef.current = selectedTopicId;

  const [activeNoteState, setActiveNoteState] = useState<{
    topicId: string;
    note: TopicNote;
  } | null>(null);
  const [isLoadingNote, setIsLoadingNote] = useState<boolean>(false);
  const noteCacheRef = useRef<Map<string, TopicNote>>(new Map());
  const pendingWriteRef = useRef<Promise<unknown>>(Promise.resolve());
  const isSavingRef = useRef<boolean>(false);

  const activeEditorFlushRef = useRef<(() => void) | null>(null);
  const [editorSearchQuery, setEditorSearchQuery] = useState<string>("");
  const [findReplaceQuery, setFindReplaceQuery] = useState<string>("");
  const [globalHighlightQuery, setGlobalHighlightQuery] = useState<string>("");
  const [searchMatchInfo, setSearchMatchInfo] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const searchActionsRef = useRef<{
    findNext: () => void;
    findPrev: () => void;
    setCaseSensitive: (caseSensitive: boolean) => void;
    replaceCurrent: (replacement: string, bypassReadingMode?: boolean) => void;
    replaceAll: (replacement: string, bypassReadingMode?: boolean) => void;
  } | null>(null);
  const aiActionsRef = useRef<{
    generate: () => void;
    copyPrompt: () => void;
  } | null>(null);
  const [aiUiState, setAiUiState] = useState<{
    isGenerating: boolean;
    hasCopiedPrompt: boolean;
  }>({ isGenerating: false, hasCopiedPrompt: false });
  const [apiKey, setApiKey] = useState<string>("");
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState<boolean>(false);
  const [isReadingMode, setIsReadingMode] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isFindReplaceOpen, setIsFindReplaceOpen] = useState<boolean>(false);
  const [isSearchCaseSensitive, setIsSearchCaseSensitive] =
    useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<"tree" | "editor">("tree");
  const [activePanel, setActivePanel] = useState<"tree" | "editor">("tree");
  const [storageError, setStorageError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    variant: "error" | "success";
  } | null>(null);

  const handleAiStateChange = useCallback(
    (next: { isGenerating: boolean; hasCopiedPrompt: boolean }) => {
      setAiUiState((prev) =>
        prev.isGenerating === next.isGenerating &&
        prev.hasCopiedPrompt === next.hasCopiedPrompt
          ? prev
          : next,
      );
    },
    [],
  );

  const handleRegisterAiActions = useCallback(
    (actions: { generate: () => void; copyPrompt: () => void } | null) => {
      aiActionsRef.current = actions;
    },
    [],
  );

  const handleToggleReadingMode = useCallback(() => {
    setIsReadingMode((prev) => !prev);
  }, []);

  const cacheNote = useCallback((topicId: string, note: TopicNote) => {
    const cache = noteCacheRef.current;
    if (cache.has(topicId)) {
      cache.delete(topicId);
    }
    cache.set(topicId, note);
    while (cache.size > MAX_NOTE_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      } else {
        break;
      }
    }
  }, []);

  const enqueueWrite = useCallback(
    <T,>(task: () => Promise<T>): Promise<T> => {
      const next = pendingWriteRef.current.then(task, task);
      pendingWriteRef.current = next.catch(() => {});
      return next;
    },
    [],
  );

  const handleStorageResult = useCallback(
    (result: { saved: boolean; error?: "quota" | "storage" }) => {
      if (!result.saved) {
        const msg =
          result.error === "quota"
            ? "Storage full: changes were not saved locally. Export a .theseus backup or remove large images."
            : "Changes could not be saved to browser storage. Export a .theseus backup to avoid losing work.";
        setStorageError(msg);
      } else {
        setStorageError((prev) => (prev ? null : prev));
      }
    },
    [],
  );

  const persistSyllabusTree = useCallback(
    (updated: SyllabusData) => {
      return enqueueWrite(async () => {
        const result = await saveSyllabusTree(updated);
        handleStorageResult(result);
        return result;
      });
    },
    [enqueueWrite, handleStorageResult],
  );

  const persistTopicNote = useCallback(
    (syllabusId: string, topicId: string, note: TopicNote) => {
      return enqueueWrite(async () => {
        const result = await saveNoteForTopic(syllabusId, topicId, note);
        handleStorageResult(result);
        return result;
      });
    },
    [enqueueWrite, handleStorageResult],
  );

  const {
    treeWidth,
    isResizing,
    containerRef,
    treePaneRef,
    handleResizeStart,
    handleResetWidth,
    nudgeWidth,
  } = useResizablePane();

  const applyRestoredItems = useCallback(
    (restoredItems: SyllabusItem[]) => {
      const current = syllabusRef.current;
      const updated = { ...current, isDraft: false, items: restoredItems };
      syllabusRef.current = updated;
      setSyllabus(updated);
      void persistSyllabusTree(updated);
    },
    [persistSyllabusTree],
  );

  const {
    canUndo,
    canRedo,
    pushTreeHistory,
    undo: undoTree,
    redo: redoTree,
  } = useTreeHistory(applyRestoredItems);

  const handleTreeUndo = useCallback(() => {
    undoTree(syllabusRef.current.items);
  }, [undoTree]);

  const handleTreeRedo = useCallback(() => {
    redoTree(syllabusRef.current.items);
  }, [redoTree]);

  // Keyboard shortcut listener: strictly respects whichever panel is clicked/active
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        if (
          document.querySelector(
            '[data-editor-fullscreen="true"], [data-code-fullscreen="true"]',
          )
        ) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        const target = e.target as HTMLElement | null;
        const isInsideTree = Boolean(
          target && target.closest("[data-tree-pane]"),
        );
        const isInsideEditor = Boolean(
          target &&
            (target.closest("[data-editor-pane]") ||
              target.isContentEditable ||
              target.closest(".ProseMirror")),
        );

        const targetPanel = isInsideTree
          ? "tree"
          : isInsideEditor
            ? "editor"
            : activePanel;

        const selector =
          targetPanel === "tree"
            ? '[data-tree-search-input="true"]'
            : '[data-editor-search-input="true"]';
        const input = document.querySelector<HTMLInputElement>(selector);
        if (input) {
          input.focus();
          input.select();
        }
        return;
      }

      const isUndo =
        (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey;
      const isRedo =
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && e.shiftKey);

      if (!isUndo && !isRedo) return;

      if (document.querySelector('[data-code-fullscreen="true"]')) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInsideEditor = Boolean(
        target &&
          (target.closest("[data-editor-pane]") ||
            target.closest("[data-subsections-drawer]") ||
            target.isContentEditable ||
            target.closest(".ProseMirror") ||
            target.tagName === "TEXTAREA" ||
            (target.tagName === "INPUT" && !target.closest("[data-tree-pane]"))),
      );

      if (activePanel === "editor" || isInsideEditor) {
        return;
      }

      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA") &&
        target.closest("[data-tree-pane]")
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      if (isUndo) {
        handleTreeUndo();
      } else {
        handleTreeRedo();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [activePanel, handleTreeUndo, handleTreeRedo]);

  // Load active syllabus and api key on client from IndexedDB
  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      const pendingToast = consumePendingToast();
      if (pendingToast && !cancelled) {
        setToast({
          id: Date.now(),
          message: pendingToast,
          variant: "error",
        });
      }

      const activeId = getActiveSyllabusId();
      let active: SyllabusData | null = activeId
        ? await getSyllabusById(activeId)
        : null;

      if (!active) {
        const list = await getSavedSyllabi(true);
        active = list[0] || initialSyllabusData;
      }

      if (cancelled) return;

      noteCacheRef.current.clear();
      setSyllabus(active);
      syllabusRef.current = active;
      if (active.id) {
        void preloadSyllabusFileHandle(active.id);
      }
      if (active.items && active.items.length > 0) {
        setSelectedTopicId(active.items[0].id);
      }
      setApiKey(getApiKey());
    };

    void loadInitial();

    return () => {
      cancelled = true;
      const currentId = syllabusRef.current?.id;
      if (currentId) {
        revokeSyllabusAssetUrls(currentId);
      }
      void cleanupUnusedDrafts();
    };
  }, []);

  const selectedTopic = findItemById(syllabus.items, selectedTopicId);
  const parentTopic = selectedTopicId
    ? findParentItem(syllabus.items, selectedTopicId)
    : null;

  const activeNote: TopicNote | null =
    selectedTopic && selectedTopic.hasNote
      ? activeNoteState?.topicId === selectedTopic.id
        ? activeNoteState.note
        : noteCacheRef.current.get(selectedTopic.id) ?? null
      : null;

  // Lazy-load only the active topic's note from IndexedDB (with LRU cache)
  useEffect(() => {
    const syllabusId = syllabus.id;
    const topicId = selectedTopic?.id;
    const hasNote = Boolean(selectedTopic?.hasNote);

    if (!syllabusId || !topicId || !hasNote) {
      setActiveNoteState(null);
      setIsLoadingNote(false);
      return;
    }

    const cached = noteCacheRef.current.get(topicId);
    if (cached) {
      setActiveNoteState({ topicId, note: cached });
      setIsLoadingNote(false);
      return;
    }

    let cancelled = false;
    setIsLoadingNote(true);

    getNoteForTopic(syllabusId, topicId).then((loaded) => {
      if (cancelled) return;
      const resolved =
        loaded ||
        buildTopicNote(
          { id: topicId, title: selectedTopic.title },
          { content: "" },
        );
      cacheNote(topicId, resolved);
      setActiveNoteState({ topicId, note: resolved });
      setIsLoadingNote(false);
    });

    return () => {
      cancelled = true;
    };
  }, [syllabus.id, selectedTopic?.id, selectedTopic?.hasNote, selectedTopic?.title, cacheNote]);

  // Update browser tab title like professional tools: "<Open File Name> - Theseus"
  useEffect(() => {
    const rawName = syllabus.fileName?.trim();
    const targetTitle = rawName
      ? `${rawName} - Theseus`
      : "Untitled Syllabus - Theseus";

    const syncTitle = () => {
      if (document.title !== targetTitle) {
        document.title = targetTitle;
      }
      const titleTag = document.querySelector("title");
      if (titleTag && titleTag.textContent !== targetTitle) {
        titleTag.textContent = targetTitle;
      }
    };

    syncTitle();

    const observer = new MutationObserver(() => {
      syncTitle();
    });

    const head = document.head;
    if (head) {
      observer.observe(head, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    window.addEventListener("focus", syncTitle);

    return () => {
      observer.disconnect();
      window.removeEventListener("focus", syncTitle);
    };
  }, [syllabus.fileName]);

  const handleExport = useCallback(async (forcePicker = false) => {
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    try {
      activeEditorFlushRef.current?.();
      const result = await saveSyllabusToDevice(syllabusRef.current, {
        forcePicker,
        beforeBuild: async () => {
          await pendingWriteRef.current;
        },
      });
      if (result.saved && result.fileName) {
        setToast({
          id: Date.now(),
          message: `Saved ${result.fileName}`,
          variant: "success",
        });
      }
    } finally {
      isSavingRef.current = false;
    }
  }, []);

  // Save directly on Ctrl+S / Cmd+S, or open Save As picker on Ctrl+Shift+S / Cmd+Shift+S
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        (e.key.toLowerCase() === "s" || e.code === "KeyS")
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        void handleExport(e.shiftKey);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [handleExport]);

  // Toggle item expanded state
  const handleToggleExpand = (itemId: string) => {
    const current = syllabusRef.current;
    const updated = {
      ...current,
      items: updateItemInTree(current.items, itemId, (item) => ({
        ...item,
        isExpanded: !item.isExpanded,
      })),
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
  };

  // Update item progress status (done, partial, barely, untouched)
  const handleUpdateStatus = (itemId: string, status: TopicStatus) => {
    const current = syllabusRef.current;
    pushTreeHistory(current.items);
    const updated = {
      ...current,
      isDraft: false,
      items: updateItemInTree(current.items, itemId, (item) => ({
        ...item,
        status,
      })),
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
  };

  // Save note for topic — writes only the single note record to IndexedDB
  // and avoids re-rendering/re-saving the syllabus tree unless hasNote changes.
  const handleSaveNote = useCallback(
    (
      topicId: string,
      note: TopicNote,
      options?: { createIfMissing?: boolean },
    ) => {
      const current = syllabusRef.current;
      const target = findItemById(current.items, topicId);
      if (!target) return;
      if (options?.createIfMissing === false && !target.hasNote) return;

      const existing = noteCacheRef.current.get(topicId);
      const mergedNote: TopicNote = {
        ...existing,
        ...note,
        id: note.id || existing?.id || `note-${topicId}`,
        title: note.title || target.title,
        content:
          note.content !== undefined ? note.content : existing?.content || "",
        subComments:
          note.subComments !== undefined
            ? note.subComments
            : existing?.subComments,
        anchoredComments:
          note.anchoredComments !== undefined
            ? note.anchoredComments
            : existing?.anchoredComments,
        updatedAt: note.updatedAt || existing?.updatedAt || "",
      };

      cacheNote(topicId, mergedNote);
      if (selectedTopicIdRef.current === topicId) {
        setActiveNoteState({ topicId, note: mergedNote });
      }

      void persistTopicNote(current.id, topicId, mergedNote);

      if (!target.hasNote || current.isDraft) {
        const updated = {
          ...current,
          isDraft: false,
          items: updateItemInTree(current.items, topicId, (item) => ({
            ...item,
            hasNote: true,
          })),
        };
        syllabusRef.current = updated;
        setSyllabus(updated);
        void persistSyllabusTree(updated);
      }
    },
    [cacheNote, persistTopicNote, persistSyllabusTree],
  );

  // Toggle note existence
  const handleToggleNote = (itemId: string) => {
    const current = syllabusRef.current;
    const target = findItemById(current.items, itemId);
    if (!target) return;

    pushTreeHistory(current.items);
    const nextHasNote = !target.hasNote;

    if (nextHasNote) {
      const starterNote = buildTopicNote(target, {
        content: "",
      });
      cacheNote(itemId, starterNote);
      if (selectedTopicIdRef.current === itemId) {
        setActiveNoteState({ topicId: itemId, note: starterNote });
      }
      void persistTopicNote(current.id, itemId, starterNote);
    } else if (selectedTopicIdRef.current === itemId) {
      setActiveNoteState(null);
    }

    const updated = {
      ...current,
      isDraft: false,
      items: updateItemInTree(current.items, itemId, (item) => ({
        ...item,
        hasNote: nextHasNote,
      })),
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
  };

  const handleFileNameChange = (name: string) => {
    const current = syllabusRef.current;
    const updated = { ...current, isDraft: false, fileName: name };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
  };

  const handleDeleteTopic = (itemId: string) => {
    const current = syllabusRef.current;
    pushTreeHistory(current.items);
    const updated = {
      ...current,
      isDraft: false,
      items: deleteItemFromTree(current.items, itemId),
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
    if (selectedTopicId === itemId) {
      setSelectedTopicId("");
      setActiveNoteState(null);
    }
  };

  const handleAddTopic = (parentId: string | null, title: string) => {
    const newItem: SyllabusItem = {
      id: `topic-${Date.now()}`,
      title: title.trim(),
      status: "untouched",
      hasNote: false,
    };
    const current = syllabusRef.current;
    pushTreeHistory(current.items);
    const updated = {
      ...current,
      isDraft: false,
      items: addItemToTree(current.items, parentId, newItem),
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
  };

  const handleRenameTopic = (itemId: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const current = syllabusRef.current;
    pushTreeHistory(current.items);
    const updated = {
      ...current,
      isDraft: false,
      items: updateItemInTree(current.items, itemId, (item) => ({
        ...item,
        title: trimmed,
      })),
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);

    const cached = noteCacheRef.current.get(itemId);
    if (cached) {
      const renamedNote = { ...cached, title: trimmed };
      cacheNote(itemId, renamedNote);
      if (selectedTopicIdRef.current === itemId) {
        setActiveNoteState({ topicId: itemId, note: renamedNote });
      }
      void persistTopicNote(current.id, itemId, renamedNote);
    }
  };

  const handleUpdateItems = (newItems: SyllabusItem[]) => {
    const current = syllabusRef.current;
    pushTreeHistory(current.items);
    const updated = {
      ...current,
      isDraft: false,
      items: newItems,
    };
    syllabusRef.current = updated;
    setSyllabus(updated);
    void persistSyllabusTree(updated);
  };

  return (
    <SyllabusAssetProvider syllabusId={syllabus.id}>
      <main className="h-screen w-full bg-background flex flex-col overflow-hidden font-manrope">
        <title>
          {syllabus.fileName?.trim()
            ? `${syllabus.fileName.trim()} - Theseus`
            : "Untitled Syllabus - Theseus"}
        </title>
        {/* Top Header Bar */}
        <TopBar
          fileName={syllabus.fileName}
          onFileNameChange={handleFileNameChange}
          searchQuery={editorSearchQuery}
          onSearchChange={(q) => {
            setEditorSearchQuery(q);
            if (globalHighlightQuery) {
              setGlobalHighlightQuery("");
            }
          }}
          searchPlaceholder="Search in note..."
          searchMatchInfo={
            isFindReplaceOpen || !editorSearchQuery ? null : searchMatchInfo
          }
          onFindNext={() => searchActionsRef.current?.findNext()}
          onFindPrev={() => searchActionsRef.current?.findPrev()}
          onExport={() => {
            void handleExport(true);
          }}
          aiTopicId={selectedTopic?.id}
          showAiNotes={Boolean(selectedTopic && !isReadingMode)}
          isAiGenerating={aiUiState.isGenerating}
          hasCopiedNotePrompt={aiUiState.hasCopiedPrompt}
          onAiGenerateNotes={() => aiActionsRef.current?.generate()}
          onCopyNotePrompt={() => aiActionsRef.current?.copyPrompt()}
          onSettingsClick={() => setIsSettingsOpen(true)}
          onHomeClick={() => activeEditorFlushRef.current?.()}
        />

        {/* Storage Error Banner */}
        {storageError && (
          <div
            role="alert"
            className="mx-3 sm:mx-4 md:mx-6 mt-1 px-3.5 py-2 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center justify-between gap-3 text-xs text-red-500 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{storageError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  void handleExport(true);
                }}
                className="px-2.5 py-1 rounded-md border border-red-500/30 hover:bg-red-500/10 text-red-500 font-medium transition-colors cursor-pointer"
              >
                Export .theseus
              </button>
              <button
                type="button"
                onClick={() => setStorageError(null)}
                className="p-1 text-red-500 hover:bg-red-500/10 rounded-md transition-colors cursor-pointer"
                aria-label="Dismiss storage warning"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Content Area with Split Panes taking full screen */}
        <div
          ref={containerRef}
          className="flex-1 flex px-3 sm:px-4 md:px-6 py-2 md:py-3 overflow-hidden min-h-0 relative"
        >
          {/* Left Pane: Syllabus Tree Card */}
          <div
            ref={treePaneRef}
            data-tree-pane="true"
            onClickCapture={() => setActivePanel("tree")}
            onFocusCapture={() => setActivePanel("tree")}
            style={treeWidth !== null ? { width: `${treeWidth}px` } : undefined}
            className={`w-full ${
              treeWidth !== null ? "" : "md:w-80 lg:w-96 xl:w-[380px]"
            } shrink-0 bg-card rounded-2xl md:rounded-[26px] border ${
              isResizing ? "transition-none" : "transition-all duration-200"
            } shadow-2xs flex flex-col overflow-hidden ${
              activePanel === "tree"
                ? "border-foreground/30 shadow-xs"
                : "border-border"
            } ${mobileTab === "tree" ? "flex" : "hidden md:flex"}`}
          >
            <SyllabusTree
              items={syllabus.items}
              courseTitle={syllabus.fileName}
              onUpdateTitle={handleFileNameChange}
              selectedTopicId={selectedTopicId}
              onSelectTopic={(topic) => {
                if (activeEditorFlushRef.current) {
                  activeEditorFlushRef.current();
                }
                setGlobalHighlightQuery("");
                setSelectedTopicId(topic.id);
                setMobileTab("editor");
              }}
              onToggleExpand={handleToggleExpand}
              onUpdateStatus={handleUpdateStatus}
              onDeleteTopic={handleDeleteTopic}
              onAddTopic={handleAddTopic}
              onRenameTopic={handleRenameTopic}
              onToggleNote={handleToggleNote}
              onUpdateItems={handleUpdateItems}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={handleTreeUndo}
              onRedo={handleTreeRedo}
            />
          </div>

          {/* Resizable Divider Handle (Desktop) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize syllabus tree and editor panes"
            tabIndex={0}
            onMouseDown={handleResizeStart}
            onDoubleClick={handleResetWidth}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                nudgeWidth(-20);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                nudgeWidth(20);
              } else if (
                e.key === "Enter" ||
                e.key === " " ||
                e.key === "Escape"
              ) {
                e.preventDefault();
                handleResetWidth();
              }
            }}
            className={`hidden md:flex w-3 md:w-5 shrink-0 relative items-center justify-center cursor-col-resize select-none group z-10 ${
              isResizing ? "pointer-events-auto" : ""
            }`}
          >
            {/* Subtle Vertical Divider Line */}
            <div
              className={`absolute top-14 bottom-8 left-1/2 -translate-x-1/2 w-[1.5px] rounded-full transition-opacity duration-150 ${
                isResizing
                  ? "bg-foreground/25 opacity-100"
                  : "bg-border opacity-0 group-hover:opacity-100"
              }`}
            />

            {/* Redo / Reset Button (positioned just below the top rounded corner) */}
            <button
              type="button"
              onClick={handleResetWidth}
              onMouseDown={(e) => e.stopPropagation()}
              title="Reset pane size"
              aria-label="Reset pane size"
              className={`absolute top-8 left-1/2 -translate-x-1/2 p-0.5 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all duration-150 cursor-pointer z-20 ${
                isResizing
                  ? "opacity-100"
                  : "opacity-0 group-hover:opacity-100"
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Right Pane: Main Note Editor Card */}
          <div
            data-editor-pane="true"
            onPointerDownCapture={() => {
              if (globalHighlightQuery) {
                setGlobalHighlightQuery("");
              }
            }}
            onClickCapture={() => setActivePanel("editor")}
            onFocusCapture={() => setActivePanel("editor")}
            className={`flex-1 bg-card rounded-2xl md:rounded-[26px] border ${
              isResizing ? "transition-none" : "transition-all duration-200"
            } shadow-2xs flex flex-col overflow-hidden ${
              activePanel === "editor"
                ? "border-foreground/30 shadow-xs"
                : "border-border"
            } ${mobileTab === "editor" ? "flex" : "hidden md:flex"}`}
          >
            <NoteEditor
              key={selectedTopic?.id || "empty"}
              syllabusId={syllabus.id}
              selectedTopic={selectedTopic}
              activeNote={activeNote}
              isLoadingNote={isLoadingNote || Boolean(selectedTopic?.hasNote && !activeNote)}
              onSaveNote={handleSaveNote}
              onUpdateStatus={handleUpdateStatus}
              onClose={() => {
                setGlobalHighlightQuery("");
                setSelectedTopicId("");
                setMobileTab("tree");
              }}
              courseTitle={syllabus.fileName}
              parentTitle={parentTopic?.title}
              onRenameTopic={handleRenameTopic}
              onBackToTree={() => setMobileTab("tree")}
              isActive={activePanel === "editor"}
              searchQuery={
                isFindReplaceOpen
                  ? findReplaceQuery
                  : editorSearchQuery || globalHighlightQuery
              }
              onSearchChange={(q) => {
                if (isFindReplaceOpen) {
                  setFindReplaceQuery(q);
                } else if (editorSearchQuery) {
                  setEditorSearchQuery(q);
                } else {
                  setGlobalHighlightQuery(q);
                }
              }}
              onSearchMatchChange={setSearchMatchInfo}
              onRegisterSearchActions={(actions) => {
                searchActionsRef.current = actions;
              }}
              onRegisterFlush={(flush) => {
                activeEditorFlushRef.current = flush;
              }}
              syllabusItems={syllabus.items}
              onSelectTopicById={(topicId) => {
                activeEditorFlushRef.current?.();
                setGlobalHighlightQuery("");
                setSelectedTopicId(topicId);
                setMobileTab("editor");
              }}
              isReadingMode={isReadingMode}
              onToggleReadingMode={handleToggleReadingMode}
              onRegisterAiActions={handleRegisterAiActions}
              onAiStateChange={handleAiStateChange}
            />
          </div>
        </div>

        {/* Full-screen invisible drag capture overlay while resizing */}
        {isResizing && (
          <div className="fixed inset-0 z-50 cursor-col-resize select-none bg-transparent" />
        )}

        {/* Editor Footer */}
        <EditorFooter
          items={syllabus.items}
          selectedTopic={selectedTopic}
          activeNote={activeNote}
          mobileTab={mobileTab}
          onSelectMobileTab={(tab) => {
            setMobileTab(tab);
            setActivePanel(tab);
          }}
          onSaveNote={handleSaveNote}
        />

        {/* Settings Sidebar */}
        <SettingsSidebar
          isOpen={isSettingsOpen}
          onClose={() => {
            setIsSettingsOpen(false);
            setGlobalHighlightQuery("");
          }}
          syllabusId={syllabus.id}
          syllabusItems={syllabus.items}
          getCachedNotes={() => noteCacheRef.current}
          onFlushActiveEditor={() => activeEditorFlushRef.current?.()}
          onSelectGlobalResult={(topicId, query) => {
            activeEditorFlushRef.current?.();
            setSelectedTopicId(topicId);
            setMobileTab("editor");
            setActivePanel("editor");
            setGlobalHighlightQuery(query);
            setIsSettingsOpen(false);
          }}
          onClearGlobalHighlight={() => setGlobalHighlightQuery("")}
          onOpenFindReplace={() => {
            setGlobalHighlightQuery("");
            setIsFindReplaceOpen(true);
          }}
          canFindReplace={Boolean(selectedTopic?.hasNote)}
          onOpenApiKey={() => setIsApiKeyModalOpen(true)}
          apiKeyConfigured={Boolean(apiKey)}
        />

        {/* Find & Replace Panel */}
        <FindReplacePanel
          isOpen={isFindReplaceOpen}
          onClose={() => {
            setIsFindReplaceOpen(false);
            setIsSearchCaseSensitive(false);
            searchActionsRef.current?.setCaseSensitive(false);
          }}
          findQuery={findReplaceQuery}
          onFindQueryChange={setFindReplaceQuery}
          searchMatchInfo={searchMatchInfo}
          onFindNext={() => searchActionsRef.current?.findNext()}
          onFindPrev={() => searchActionsRef.current?.findPrev()}
          caseSensitive={isSearchCaseSensitive}
          onToggleCaseSensitive={() => {
            const next = !isSearchCaseSensitive;
            setIsSearchCaseSensitive(next);
            searchActionsRef.current?.setCaseSensitive(next);
          }}
          onReplaceCurrent={(replacement, bypassReadingMode) =>
            searchActionsRef.current?.replaceCurrent(
              replacement,
              bypassReadingMode,
            )
          }
          onReplaceAll={(replacement, bypassReadingMode) =>
            searchActionsRef.current?.replaceAll(replacement, bypassReadingMode)
          }
          isReadingMode={isReadingMode}
          hasNote={Boolean(selectedTopic?.hasNote)}
        />

        {/* API Key Modal */}
        <ApiKeyModal
          isOpen={isApiKeyModalOpen}
          onClose={() => setIsApiKeyModalOpen(false)}
          onKeyUpdated={(key) => setApiKey(key)}
        />

        {/* Toast notification (e.g. save confirmation or error notice) */}
        {toast && (
          <Toast
            key={toast.id}
            message={toast.message}
            variant={toast.variant}
            duration={toast.variant === "success" ? 2600 : 5000}
            onClose={() => setToast(null)}
          />
        )}
      </main>
    </SyllabusAssetProvider>
  );
}
