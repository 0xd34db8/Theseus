"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { SyllabusItem, TopicNote, TopicStatus } from "@/types/syllabus";
import { ApiKeyModal } from "@/components/modals/ApiKeyModal";
import { getApiKey } from "@/lib/storage";
import { generateNotesWithAI, getNoteGenerationPrompt } from "@/lib/ai";
import { buildTopicNote } from "@/lib/syllabusUtils";
import {
  ingestImageForSyllabus,
  copyImageToClipboard,
  matchCopiedImageMeta,
} from "@/lib/assets";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import { NodeSelection } from "@tiptap/pm/state";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { dropPoint } from "@tiptap/pm/transform";
import {
  Edit3,
  X,
  ArrowLeft,
  Loader2,
  AlertCircle,
  MessageSquare,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  ImageIcon,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Search,
} from "lucide-react";
import {
  createTipTapExtensions,
  getEditorMarkdown,
  SearchHighlightPluginKey,
} from "./extensions";
import { EditorToolbar } from "./EditorToolbar";
import { FloatingTextMenu } from "./FloatingTextMenu";
import { TableMenu } from "./TableMenu";
import { BlockHandle } from "./BlockHandle";
import { TopicMentionMenu } from "./TopicMentionMenu";
import { SectionTracker } from "./SectionTracker";
import { TopicStatusMenu } from "./TopicStatusMenu";
import { EmptyNoteView } from "./EmptyNoteView";
import {
  DEFAULT_PASTED_IMAGE_ALIGN,
  DEFAULT_PASTED_IMAGE_SIZE,
  resolveMediaWidthFromSize,
} from "./mediaSizePresets";

function getSingleSelectedImage(
  view: EditorView,
): { node: PMNode; pos: number } | null {
  const { selection, doc } = view.state;
  if (
    selection instanceof NodeSelection &&
    selection.node.type.name === "image"
  ) {
    return { node: selection.node, pos: selection.from };
  }
  if (selection.empty) return null;

  const sliceContent = selection.content().content;
  if (sliceContent.textBetween(0, sliceContent.size, "", "").trim().length > 0) {
    return null;
  }

  let found: { node: PMNode; pos: number } | null = null;
  let count = 0;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (node.type.name === "image") {
      count++;
      if (count === 1) {
        found = { node, pos };
      }
      return false;
    }
    return true;
  });

  return count === 1 ? found : null;
}

async function insertImageFile(
  view: EditorView,
  file: File,
  syllabusId: string,
  insertPos?: number,
) {
  if (!syllabusId) return;
  try {
    const { uri } = await ingestImageForSyllabus(syllabusId, file);
    if (view.isDestroyed) return;
    const { schema } = view.state;
    const parentEl = view.dom.closest(".ProseMirror") || view.dom;
    const maxW = parentEl?.clientWidth || 700;
    const { width: defaultWidth } = resolveMediaWidthFromSize(
      DEFAULT_PASTED_IMAGE_SIZE,
      maxW,
      80,
    );
    const node = schema.nodes.image.create({
      src: uri,
      width: defaultWidth,
      textAlign: DEFAULT_PASTED_IMAGE_ALIGN,
    });
    if (
      typeof insertPos === "number" &&
      insertPos >= 0 &&
      insertPos <= view.state.doc.content.size
    ) {
      const slice = new Slice(Fragment.from(node), 0, 0);
      const validPos = dropPoint(view.state.doc, insertPos, slice) ?? insertPos;
      view.dispatch(view.state.tr.replaceRangeWith(validPos, validPos, node));
    } else {
      view.dispatch(view.state.tr.replaceSelectionWith(node));
    }
  } catch (err) {
    console.error("Failed to compress and store image:", err);
  }
}

interface NoteEditorProps {
  syllabusId: string;
  selectedTopic: SyllabusItem | null;
  activeNote: TopicNote | null;
  isLoadingNote?: boolean;
  onSaveNote: (
    topicId: string,
    note: TopicNote,
    options?: { createIfMissing?: boolean },
  ) => void;
  onUpdateStatus: (topicId: string, status: TopicStatus) => void;
  onClose: () => void;
  courseTitle?: string;
  parentTitle?: string;
  onRenameTopic?: (topicId: string, newTitle: string) => void;
  onBackToTree?: () => void;
  isActive?: boolean;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onSearchMatchChange?: (
    info: { current: number; total: number } | null,
  ) => void;
  onRegisterSearchActions?: (actions: {
    findNext: () => void;
    findPrev: () => void;
  }) => void;
  onRegisterFlush?: (flush: () => void) => void;
  syllabusItems?: SyllabusItem[];
  onSelectTopicById?: (topicId: string) => void;
}

const MARKDOWN_SHORTCUT_HINTS: Array<{
  chips: string[];
  label: string;
}> = [
  { chips: ["#", "##", "###"], label: "Headings 1–6" },
  { chips: ["-", "*"], label: "Bullet list" },
  { chips: ["1."], label: "Numbered list" },
  { chips: ["[ ]"], label: "To-do checklist" },
  { chips: [">"], label: "Quote" },
  { chips: ["```"], label: "Code block" },
  { chips: ["---"], label: "Divider" },
  { chips: ["**text**"], label: "Bold" },
  { chips: ["*text*"], label: "Italic" },
  { chips: ["~~text~~"], label: "Strikethrough" },
  { chips: ["==text=="], label: "Highlight" },
  { chips: ["`code`"], label: "Inline code" },
  { chips: ["$x$"], label: "Inline math" },
  { chips: ["$$"], label: "Block formula" },
  { chips: ["[^1]", "[^1]:"], label: "Footnotes" },
  { chips: ["[text](url)"], label: "Link" },
  { chips: ["![alt](url)"], label: "Image" },
];

export const NoteEditor: React.FC<NoteEditorProps> = ({
  syllabusId,
  selectedTopic,
  activeNote,
  isLoadingNote = false,
  onSaveNote,
  onUpdateStatus,
  onClose,
  courseTitle,
  parentTitle,
  onRenameTopic,
  onBackToTree,
  isActive = false,
  searchQuery,
  onSearchChange,
  onSearchMatchChange,
  onRegisterSearchActions,
  onRegisterFlush,
  syllabusItems,
  onSelectTopicById,
}) => {
  const [hasCopiedNotePrompt, setHasCopiedNotePrompt] =
    useState<boolean>(false);

  // Topic Inline Renaming
  const [isEditingTitle, setIsEditingTitle] = useState<boolean>(false);
  const [titleValue, setTitleValue] = useState<string>("");
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Notion-style Image URL Embed Pill
  const [pendingEmbedUrl, setPendingEmbedUrl] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isReadingMode, setIsReadingMode] = useState<boolean>(false);
  const [isRibbonCollapsed, setIsRibbonCollapsed] = useState<boolean>(false);
  const [isFullscreenSearchOpen, setIsFullscreenSearchOpen] =
    useState<boolean>(false);
  const [localSearchMatchInfo, setLocalSearchMatchInfo] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const fullscreenSearchInputRef = useRef<HTMLInputElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const editorWrapperRef = useRef<HTMLDivElement>(null);
  const [hasSections, setHasSections] = useState<boolean>(false);
  const [isEditorEmpty, setIsEditorEmpty] = useState<boolean>(
    !(activeNote?.content && activeNote.content.trim().length > 0),
  );
  const [isComposing, setIsComposing] = useState<boolean>(false);

  // Fullscreen toggle & Escape key listener
  const toggleFullscreen = () => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (!next) {
        setIsFullscreenSearchOpen(false);
      }
      return next;
    });
  };

  const toggleReadingMode = () => {
    setIsReadingMode((prev) => !prev);
  };

  // Stable references for autosave without closure lag
  const syllabusIdRef = useRef(syllabusId);
  syllabusIdRef.current = syllabusId;

  const selectedTopicRef = useRef(selectedTopic);
  selectedTopicRef.current = selectedTopic;

  const activeNoteRef = useRef(activeNote);
  activeNoteRef.current = activeNote;

  const isLoadingNoteRef = useRef(isLoadingNote);
  isLoadingNoteRef.current = isLoadingNote;

  const onSaveNoteRef = useRef(onSaveNote);
  onSaveNoteRef.current = onSaveNote;

  const editorRef = useRef<Editor | null>(null);
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isProgrammaticUpdateRef = useRef<boolean>(false);
  const latestMarkdownRef = useRef<string>(activeNote?.content || "");
  const isDirtyRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const aiAbortControllerRef = useRef<AbortController | null>(null);

  // Synchronous flush of any pending autosave changes
  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const topic = selectedTopicRef.current;
    if (
      !topic ||
      !topic.hasNote ||
      !isDirtyRef.current ||
      isLoadingNoteRef.current ||
      !activeNoteRef.current
    ) {
      return;
    }

    const ed = editorRef.current;
    const markdown =
      ed && !ed.isDestroyed ? getEditorMarkdown(ed) : latestMarkdownRef.current;
    latestMarkdownRef.current = markdown;
    isDirtyRef.current = false;

    onSaveNoteRef.current(
      topic.id,
      buildTopicNote(
        { id: topic.id, title: topic.title, note: activeNoteRef.current || undefined },
        {
          content: markdown,
          subComments: undefined,
        },
      ),
      { createIfMissing: false },
    );
  }, []);

  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;

  // Flush pending changes and abort in-flight AI generation on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (aiAbortControllerRef.current) {
        aiAbortControllerRef.current.abort();
        aiAbortControllerRef.current = null;
      }
      flushSaveRef.current();
    };
  }, []);

  // Flush pending changes if the browser window or tab is closed/navigated
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushSaveRef.current();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Clear debounce timer and dirty state if a note is toggled off externally
  useEffect(() => {
    if (selectedTopic && !selectedTopic.hasNote) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      isDirtyRef.current = false;
    }
  }, [selectedTopic?.hasNote]);

  // Expose flush handler to parent (EditPage) for save-before-export, save-before-switch, and save-before-home
  useEffect(() => {
    onRegisterFlush?.(() => {
      flushSaveRef.current();
    });
  }, [onRegisterFlush]);

  const handleClose = () => {
    flushSaveRef.current();
    setIsFullscreen(false);
    setIsFullscreenSearchOpen(false);
    setIsReadingMode(false);
    onClose();
  };

  // Keyboard shortcut listener for Fullscreen Ctrl+F / Cmd+F and Escape
  useEffect(() => {
    if (!isFullscreen) {
      setIsFullscreenSearchOpen(false);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+F or Cmd+F: Reveal and focus editor search bar in fullscreen
      if ((e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        e.stopPropagation();
        setIsFullscreenSearchOpen(true);
        setTimeout(() => {
          fullscreenSearchInputRef.current?.focus();
          fullscreenSearchInputRef.current?.select();
        }, 30);
        return;
      }

      // Escape key: respect inner modals/inputs/drawers that already handled Escape
      if (e.key === "Escape") {
        if ((e as any).__theseusEscapeHandled) return;
        (e as any).__theseusEscapeHandled = true;
        if (isFullscreenSearchOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsFullscreenSearchOpen(false);
          onSearchChange?.("");
          return;
        }
        e.preventDefault();
        setIsFullscreen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, isFullscreenSearchOpen, onSearchChange]);

  // Escape outside fullscreen clears & unfocuses active Find query in the editor
  useEffect(() => {
    if (isFullscreen || !searchQuery) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if ((e as any).__theseusEscapeHandled) return;
      (e as any).__theseusEscapeHandled = true;
      e.preventDefault();
      e.stopPropagation();
      onSearchChange?.("");
      const searchInputs = document.querySelectorAll<HTMLInputElement>(
        '[data-editor-search-input="true"]',
      );
      searchInputs.forEach((input) => input.blur());
      if (editorRef.current && !editorRef.current.isDestroyed && !editorRef.current.isFocused) {
        editorRef.current.commands.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, searchQuery, onSearchChange]);

  // Ctrl+ArrowUp toggles note fullscreen when a note is active
  useEffect(() => {
    if (!selectedTopic?.hasNote) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === "ArrowUp" &&
        !e.defaultPrevented
      ) {
        e.preventDefault();
        e.stopPropagation();
        setIsFullscreen((prev) => {
          const next = !prev;
          if (!next) {
            setIsFullscreenSearchOpen(false);
          }
          return next;
        });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedTopic?.hasNote]);

  // AI Generation State
  const [isAiGenerating, setIsAiGenerating] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState<boolean>(false);

  const scheduleDebouncedSave = () => {
    // Never dirty or save while the note is still loading from IndexedDB
    if (isLoadingNoteRef.current || !activeNoteRef.current) return;

    // Only autosave for an active topic that already has a note
    const currentTopic = selectedTopicRef.current;
    if (!currentTopic || !currentTopic.hasNote) return;

    isDirtyRef.current = true;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const targetTopicId = currentTopic.id;

    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      // Guard against topic change, loading state, or topic having no note while debouncing
      if (
        isLoadingNoteRef.current ||
        !activeNoteRef.current ||
        !selectedTopicRef.current ||
        selectedTopicRef.current.id !== targetTopicId ||
        !selectedTopicRef.current.hasNote
      ) {
        return;
      }

      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;

      const updatedMarkdown = getEditorMarkdown(ed);
      latestMarkdownRef.current = updatedMarkdown;
      isDirtyRef.current = false;
      const topic = selectedTopicRef.current;
      onSaveNoteRef.current(
        topic.id,
        buildTopicNote(
          { id: topic.id, title: topic.title, note: activeNoteRef.current || undefined },
          {
            content: updatedMarkdown,
            subComments: undefined,
          },
        ),
        { createIfMissing: false },
      );
    }, 350);
  };

  // TipTap Rich Live Markdown Editor
  const editor = useEditor({
    extensions: createTipTapExtensions({
      withImages: true,
      withSearchHighlight: true,
      placeholder: "Start writing notes...",
    }),
    content: activeNote?.content || "",
    editable: !isReadingMode && !isLoadingNote,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class:
          "prose max-w-none focus:outline-hidden min-h-[350px] text-sm leading-relaxed text-foreground",
      },
      handleDOMEvents: {
        blur: () => {
          flushSaveRef.current();
          return false;
        },
        copy: (view, event) => {
          const selectedImage = getSingleSelectedImage(view);
          if (!selectedImage) return false;
          const src = String(selectedImage.node.attrs.src || "");
          if (!src) return false;

          event.preventDefault();
          const nodeDom = view.nodeDOM(selectedImage.pos) as HTMLElement | null;
          const imgElement =
            nodeDom instanceof HTMLImageElement
              ? nodeDom
              : (nodeDom?.querySelector("img") ?? null);

          void copyImageToClipboard({
            src,
            syllabusId: syllabusIdRef.current,
            imgElement,
            width: selectedImage.node.attrs.width,
            textAlign: selectedImage.node.attrs.textAlign,
            alt: selectedImage.node.attrs.alt,
            title: selectedImage.node.attrs.title,
          });
          return true;
        },
        cut: (view, event) => {
          const selectedImage = getSingleSelectedImage(view);
          if (!selectedImage) return false;
          const src = String(selectedImage.node.attrs.src || "");
          if (!src) return false;

          event.preventDefault();
          const nodeDom = view.nodeDOM(selectedImage.pos) as HTMLElement | null;
          const imgElement =
            nodeDom instanceof HTMLImageElement
              ? nodeDom
              : (nodeDom?.querySelector("img") ?? null);

          void copyImageToClipboard({
            src,
            syllabusId: syllabusIdRef.current,
            imgElement,
            width: selectedImage.node.attrs.width,
            textAlign: selectedImage.node.attrs.textAlign,
            alt: selectedImage.node.attrs.alt,
            title: selectedImage.node.attrs.title,
          });
          if (view.editable) {
            view.dispatch(view.state.tr.deleteSelection());
          }
          return true;
        },
      },
      handlePaste: (view, event) => {
        const items = Array.from(event.clipboardData?.items || []);
        const imageItem = items.find((item) => item.type.startsWith("image/"));
        if (imageItem) {
          event.preventDefault();
          const file = imageItem.getAsFile();
          if (file) {
            const matchedMeta = matchCopiedImageMeta(file.size);
            if (matchedMeta && view.state.schema.nodes.image) {
              const node = view.state.schema.nodes.image.create({
                src: matchedMeta.src,
                width: matchedMeta.width ?? null,
                textAlign:
                  matchedMeta.textAlign || DEFAULT_PASTED_IMAGE_ALIGN,
                alt: matchedMeta.alt || "",
                title: matchedMeta.title || null,
              });
              view.dispatch(view.state.tr.replaceSelectionWith(node));
              return true;
            }
            void insertImageFile(view, file, syllabusIdRef.current);
            return true;
          }
        }

        // Notion-style image URL embed detection
        const pastedText = event.clipboardData?.getData("text/plain")?.trim();
        if (
          pastedText &&
          /^https?:\/\/.+\.(png|jpe?g|gif|webp|svg|bmp|avif)(\?.*)?$/i.test(
            pastedText,
          )
        ) {
          setPendingEmbedUrl(pastedText);
        }

        return false;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (!moved && event.dataTransfer?.files?.length) {
          const file = event.dataTransfer.files[0];
          if (file.type.startsWith("image/")) {
            event.preventDefault();
            const coords = view.posAtCoords({
              left: event.clientX,
              top: event.clientY,
            });
            void insertImageFile(view, file, syllabusIdRef.current, coords?.pos);
            return true;
          }
        }
        return false;
      },
    },
    onUpdate: () => {
      if (
        isProgrammaticUpdateRef.current ||
        isLoadingNoteRef.current ||
        !activeNoteRef.current
      ) {
        return;
      }
      scheduleDebouncedSave();
    },
  });

  editorRef.current = editor;

  // Synchronize reading mode & loading state with TipTap editable state (emitUpdate: false avoids false dirty saves)
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!isReadingMode && !isLoadingNote, false);
  }, [isReadingMode, isLoadingNote, editor]);

  // Track empty editor & IME composition state for the empty-note Markdown shortcuts overlay
  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setIsEditorEmpty(true);
      return;
    }

    const syncEmpty = () => {
      if (!editor.isDestroyed) {
        setIsEditorEmpty(editor.isEmpty);
      }
    };

    syncEmpty();
    editor.on("create", syncEmpty);
    editor.on("update", syncEmpty);
    editor.on("transaction", syncEmpty);

    const dom = editor.view?.dom;
    const handleCompositionStart = () => setIsComposing(true);
    const handleCompositionEnd = () => {
      setIsComposing(false);
      syncEmpty();
    };

    dom?.addEventListener("compositionstart", handleCompositionStart);
    dom?.addEventListener("compositionend", handleCompositionEnd);

    return () => {
      editor.off("create", syncEmpty);
      editor.off("update", syncEmpty);
      editor.off("transaction", syncEmpty);
      dom?.removeEventListener("compositionstart", handleCompositionStart);
      dom?.removeEventListener("compositionend", handleCompositionEnd);
    };
  }, [editor]);

  // Handle editor-scoped Undo/Redo shortcuts when this panel is active/highlighted
  useEffect(() => {
    if (!isActive || !editor) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const isUndo =
        (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey;
      const isRedo =
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && e.shiftKey);

      if (!isUndo && !isRedo) return;
      if (e.defaultPrevented) return;

      const target = e.target as HTMLElement | null;
      // Ignore native inputs, textareas, other contenteditable editors (e.g. SubsectionsDrawer), or the subsections drawer itself
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          Boolean(target.closest(".ProseMirror")) ||
          Boolean(target.closest("[data-subsections-drawer]")))
      ) {
        return;
      }

      // If TipTap editor is already focused, TipTap's own ProseMirror keydown listener will handle it natively
      if (editor.isFocused) {
        return;
      }

      // Otherwise (user clicked editor pane toolbar, comments, or outer card), route to TipTap history
      e.preventDefault();
      e.stopPropagation();
      if (isUndo && editor.can().undo()) {
        editor.chain().focus().undo().run();
      } else if (isRedo && editor.can().redo()) {
        editor.chain().focus().redo().run();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isActive, editor]);

  // Synchronize search query with TipTap search highlighting
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    queueMicrotask(() => {
      if (!editor.isDestroyed) {
        editor.commands.setSearchTerm(searchQuery || "");
      }
    });
  }, [searchQuery, editor, selectedTopic?.id]);

  // Synchronize match count and active index with parent and local state
  useEffect(() => {
    if (!editor || editor.isDestroyed || !selectedTopic?.hasNote) {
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
    selectedTopic?.id,
    selectedTopic?.hasNote,
    onSearchMatchChange,
  ]);

  // Register search actions for next/previous match navigation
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

  // Sync state and editor content when selected topic or loaded activeNote changes
  useEffect(() => {
    let cancelled = false;

    if (selectedTopic) {
      setTitleValue(selectedTopic.title);
      setIsEditingTitle(false);
      if (isLoadingNote) return;
      const noteContent = activeNote?.content || "";
      if (!isDirtyRef.current) {
        latestMarkdownRef.current = noteContent;
        if (editor && !editor.isDestroyed) {
          const currentMd = getEditorMarkdown(editor);
          if (currentMd !== noteContent) {
            queueMicrotask(() => {
              if (cancelled || editor.isDestroyed || isDirtyRef.current) return;
              isProgrammaticUpdateRef.current = true;
              editor.commands.setContent(noteContent, { emitUpdate: false });
              latestMarkdownRef.current = noteContent;
              queueMicrotask(() => {
                isProgrammaticUpdateRef.current = false;
              });
            });
          }
        }
      }
    } else {
      latestMarkdownRef.current = "";
      isDirtyRef.current = false;
      if (editor && !editor.isDestroyed) {
        queueMicrotask(() => {
          if (cancelled || editor.isDestroyed) return;
          isProgrammaticUpdateRef.current = true;
          editor.commands.setContent("", { emitUpdate: false });
          queueMicrotask(() => {
            isProgrammaticUpdateRef.current = false;
          });
        });
      }
    }
    setAiError(null);
    setPendingEmbedUrl(null);

    return () => {
      cancelled = true;
    };
  }, [selectedTopic?.id, activeNote?.content, isLoadingNote, editor]);

  // Keep titleValue in sync if topic title changes externally (e.g. tree undo/redo or tree rename)
  useEffect(() => {
    if (selectedTopic && !isEditingTitle) {
      setTitleValue(selectedTopic.title);
    }
  }, [selectedTopic?.title, isEditingTitle]);

  // Handle topic inline renaming
  const handleSaveTitle = () => {
    const trimmed = titleValue.trim();
    if (selectedTopic && trimmed && trimmed !== selectedTopic.title) {
      onRenameTopic?.(selectedTopic.id, trimmed);
    } else if (selectedTopic) {
      setTitleValue(selectedTopic.title);
    }
    setIsEditingTitle(false);
  };

  // Immediate save helper for AI note generation
  const handleAutoSave = (
    updatedContent: string,
    createIfMissing: boolean,
  ) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const topic = selectedTopicRef.current;
    if (!topic) return;
    if (!createIfMissing && !topic.hasNote) return;

    latestMarkdownRef.current = updatedContent;
    isDirtyRef.current = false;
    onSaveNoteRef.current(
      topic.id,
      buildTopicNote(
        { id: topic.id, title: topic.title, note: activeNoteRef.current || undefined },
        {
          content: updatedContent,
          subComments: undefined,
        },
      ),
      { createIfMissing },
    );
  };

  // Copy note prompt for external LLM interfaces (ChatGPT, Claude, Gemini, etc.)
  const handleCopyNotePrompt = async () => {
    if (!selectedTopic) return;
    const prompt = getNoteGenerationPrompt({
      topicTitle: selectedTopic.title,
      parentTitle: parentTitle,
      courseTitle: courseTitle,
    });
    try {
      await navigator.clipboard.writeText(prompt);
      setHasCopiedNotePrompt(true);
      setTimeout(() => setHasCopiedNotePrompt(false), 2500);
    } catch (err) {
      console.error("Failed to copy prompt:", err);
    }
  };

  // Generate complete notes using configured AI
  const handleAiGenerateNotes = async () => {
    if (!selectedTopic) return;
    const key = getApiKey();
    if (!key) {
      setIsApiKeyModalOpen(true);
      return;
    }

    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    aiAbortControllerRef.current = controller;

    const targetTopicId = selectedTopic.id;
    const startedWithoutNote = !selectedTopic.hasNote;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    setIsAiGenerating(true);
    setAiError(null);

    try {
      const generated = await generateNotesWithAI(
        {
          topicTitle: selectedTopic.title,
          parentTitle: parentTitle,
          courseTitle: courseTitle,
          signal: controller.signal,
        },
        key,
      );

      if (!isMountedRef.current || controller.signal.aborted) return;

      const currentTopic = selectedTopicRef.current;
      if (!currentTopic || currentTopic.id !== targetTopicId) return;
      if (!startedWithoutNote && !currentTopic.hasNote) return;

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      latestMarkdownRef.current = generated;
      isDirtyRef.current = false;
      if (editor && !editor.isDestroyed) {
        isProgrammaticUpdateRef.current = true;
        editor.commands.setContent(generated, { emitUpdate: false });
        setTimeout(() => {
          isProgrammaticUpdateRef.current = false;
        }, 0);
      }
      handleAutoSave(generated, startedWithoutNote);
    } catch (err: any) {
      if (
        !isMountedRef.current ||
        controller.signal.aborted ||
        err?.name === "AbortError"
      ) {
        return;
      }
      setAiError(err.message || "Failed to generate notes with AI.");
    } finally {
      if (aiAbortControllerRef.current === controller) {
        aiAbortControllerRef.current = null;
      }
      if (isMountedRef.current) {
        setIsAiGenerating(false);
      }
    }
  };

  // Convert detected image URL to embedded image block
  const handleEmbedPendingUrl = () => {
    if (!editor || !pendingEmbedUrl) return;
    const parentEl =
      editor.view?.dom?.closest(".ProseMirror") || editor.view?.dom;
    const maxW = parentEl?.clientWidth || 700;
    const { width: defaultWidth } = resolveMediaWidthFromSize(
      DEFAULT_PASTED_IMAGE_SIZE,
      maxW,
      80,
    );
    editor
      .chain()
      .focus()
      .setImage({
        src: pendingEmbedUrl,
        width: defaultWidth,
        textAlign: DEFAULT_PASTED_IMAGE_ALIGN,
      } as any)
      .run();
    setPendingEmbedUrl(null);
  };

  if (!selectedTopic) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-muted-foreground select-none font-manrope">
        <div className="w-16 h-16 rounded-full bg-subtle flex items-center justify-center mb-4 text-muted-foreground">
          <MessageSquare className="w-8 h-8" />
        </div>
        <h3 className="text-xl font-light text-foreground-subtle mb-1">
          Select a topic
        </h3>
        <p className="text-xs text-muted-foreground text-center max-w-xs">
          Click on any topic in the syllabus tree to view or start taking
          structured notes.
        </p>
      </div>
    );
  }

  // Handle "no notes yet" state
  if (!selectedTopic.hasNote) {
    return (
      <EmptyNoteView
        topic={selectedTopic}
        isEditingTitle={isEditingTitle}
        titleValue={titleValue}
        titleInputRef={titleInputRef}
        onTitleChange={setTitleValue}
        onStartEditTitle={() => {
          setTitleValue(selectedTopic.title);
          setIsEditingTitle(true);
        }}
        onSaveTitle={handleSaveTitle}
        onCancelEditTitle={() => {
          setTitleValue(selectedTopic.title);
          setIsEditingTitle(false);
        }}
        onCreateNote={() => {
          const newNote = buildTopicNote(selectedTopic, {
            content: "",
          });
          latestMarkdownRef.current = newNote.content;
          isDirtyRef.current = false;
          onSaveNote(selectedTopic.id, newNote);
          requestAnimationFrame(() => {
            if (editorRef.current && !editorRef.current.isDestroyed) {
              editorRef.current.commands.focus("start");
            }
          });
        }}
        onAiGenerateNotes={handleAiGenerateNotes}
        onCopyNotePrompt={handleCopyNotePrompt}
        isAiGenerating={isAiGenerating}
        hasCopiedNotePrompt={hasCopiedNotePrompt}
        aiError={aiError}
        isApiKeyModalOpen={isApiKeyModalOpen}
        onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
        onCloseApiKeyModal={() => setIsApiKeyModalOpen(false)}
        onClose={onClose}
        onBackToTree={onBackToTree}
      />
    );
  }

  return (
    <div
      data-editor-pane="true"
      data-editor-fullscreen={isFullscreen ? "true" : undefined}
      className={`flex flex-col font-manrope transition-all duration-200 ${
        isFullscreen
          ? "fixed inset-0 z-50 bg-card h-screen w-screen overflow-hidden"
          : "h-full overflow-hidden"
      }`}
    >
      {/* Top Header: Centered Clickable / Inline Editable Topic Title */}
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
              onChange={(e) => setTitleValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSaveTitle();
                else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  (e.nativeEvent as any).__theseusEscapeHandled = true;
                  e.nativeEvent.stopImmediatePropagation();
                  setTitleValue(selectedTopic.title);
                  setIsEditingTitle(false);
                }
              }}
              onBlur={handleSaveTitle}
              autoFocus
              className="text-lg sm:text-2xl font-light text-foreground tracking-tight text-center bg-transparent border-b-2 border-accent focus:outline-hidden px-2 py-0.5 w-full font-manrope"
            />
          </div>
        ) : (
          <div className="absolute left-1/2 -translate-x-1/2 max-w-[36%] xs:max-w-[42%] sm:max-w-[50%] flex items-center justify-center">
            <button
              type="button"
              onClick={() => {
                setTitleValue(selectedTopic.title);
                setIsEditingTitle(true);
              }}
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
                    setIsFullscreenSearchOpen(false);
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
                  setIsFullscreenSearchOpen(false);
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
                onClick={handleAiGenerateNotes}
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
                onClick={handleCopyNotePrompt}
                className="flex items-center justify-center px-2 py-1 hover:bg-black/10 transition-colors cursor-pointer shrink-0"
                title={
                  hasCopiedNotePrompt
                    ? "Prompt Copied"
                    : "Copy study note prompt"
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
            onClick={toggleReadingMode}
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
            onClick={toggleFullscreen}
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
            onClick={handleClose}
            className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-subtle text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
            title="Close Note"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Formatting Toolbar (Ribbon) with Slide-Up Transition */}
      {!isReadingMode && (
        <div
          className={`transition-all duration-200 ease-in-out overflow-hidden ${
            isRibbonCollapsed
              ? "max-h-0 opacity-0 pointer-events-none"
              : "max-h-48 opacity-100 border-b border-border-subtle"
          }`}
        >
          <EditorToolbar
            editor={editor}
            onSlideUp={() => setIsRibbonCollapsed(true)}
          />
        </div>
      )}

      {/* Re-expand ribbon handle when slid up */}
      {!isReadingMode && isRibbonCollapsed && (
        <div className="flex items-center justify-end px-3 sm:px-6 md:px-8 py-1 bg-subtle/50 border-b border-border-subtle text-xs animate-in fade-in slide-in-from-top-1 duration-150">
          <button
            type="button"
            onClick={() => setIsRibbonCollapsed(false)}
            className="flex items-center gap-1 px-2.5 py-0.5 text-xs text-foreground hover:bg-subtle rounded-full transition-colors cursor-pointer select-none"
            title="Show ribbon"
            aria-label="Show ribbon"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Notion-style Floating Contextual Action for Pasted Image URLs */}
      {!isReadingMode && pendingEmbedUrl && (
        <div className="mx-3 sm:mx-6 md:mx-8 my-2 p-2 sm:p-2.5 rounded-xl bg-accent-subtle border border-accent/30 flex items-center justify-between text-xs animate-in fade-in slide-in-from-top-1">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-blue-500 shrink-0" />
            <span className="text-foreground-subtle truncate max-w-[200px] sm:max-w-[280px]">
              Image URL:{" "}
              <span className="font-mono text-foreground">
                {pendingEmbedUrl}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleEmbedPendingUrl}
              className="px-2.5 sm:px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors shadow-2xs cursor-pointer"
            >
              Embed Image
            </button>
            <button
              type="button"
              onClick={() => setPendingEmbedUrl(null)}
              className="px-2 sm:px-2.5 py-1 text-muted-foreground hover:text-foreground rounded-lg transition-colors cursor-pointer"
            >
              Keep as link
            </button>
          </div>
        </div>
      )}

      {/* AI Error Notification Banner */}
      {aiError && (
        <div className="px-4 sm:px-6 md:px-8 py-2 bg-red-500/10 border-b border-red-500/30 flex items-center justify-between text-xs text-red-500">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
            <span>{aiError}</span>
          </div>
          <button
            onClick={() => setAiError(null)}
            className="p-1 text-red-500 hover:text-red-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Notion-Style Live Markdown Editing / Reading Canvas */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <div
          ref={editorScrollRef}
          className={`flex-1 overflow-y-auto ${
            isReadingMode
              ? "pl-4 sm:pl-6 md:pl-8"
              : "pl-2 sm:pl-3 md:pl-4"
          } ${
            hasSections
              ? "pr-9 sm:pr-11 md:pr-12"
              : "pr-4 sm:pr-6 md:pr-8"
          } pt-4 sm:pt-6 pb-[42vh] min-h-0 ${
            isReadingMode ? "cursor-default theseus-reading-mode" : "cursor-text"
          }`}
          onClick={(e) => {
            const clickedTarget = e.target as HTMLElement | null;
            if (
              clickedTarget?.closest("[data-block-handle]") ||
              clickedTarget?.closest("[data-floating-editor-ui]")
            ) {
              return;
            }
            const mentionEl = clickedTarget?.closest<HTMLElement>(
              '[data-type="topicMention"]',
            );
            if (mentionEl) {
              const targetTopicId = mentionEl.getAttribute("data-topic-id");
              if (targetTopicId && onSelectTopicById) {
                e.preventDefault();
                e.stopPropagation();
                flushSaveRef.current();
                onSelectTopicById(targetTopicId);
                return;
              }
            }
            if (isReadingMode) {
              const target = clickedTarget?.closest("a");
              if (target && target.href) {
                const href = target.getAttribute("href");
                if (href?.startsWith("#")) {
                  const id = href.slice(1);
                  const el = document.getElementById(id);
                  if (el) {
                    el.scrollIntoView({ behavior: "smooth" });
                  }
                } else {
                  window.open(target.href, "_blank", "noopener,noreferrer");
                }
              }
              return;
            }
            if (!editor) return;
            const clickedInsideEditor = editor.view?.dom?.contains(
              e.target as Node,
            );
            if (!clickedInsideEditor) {
              const editorRect = editor.view?.dom?.getBoundingClientRect();
              if (editorRect && e.clientY > editorRect.bottom) {
                editor.commands.focus("end");
                return;
              }
            }
            if (!editor.isFocused) {
              editor.commands.focus();
            }
          }}
        >
          <div
            ref={editorWrapperRef}
            className={
              isReadingMode
                ? "max-w-3xl mx-auto w-full py-2 sm:py-4"
                : isFullscreen
                  ? "relative max-w-4xl mx-auto w-full pl-16 sm:pl-[4.5rem]"
                  : "relative w-full pl-16 sm:pl-[4.5rem]"
            }
          >
            {!isReadingMode && (
              <BlockHandle
                editor={editor}
                wrapperRef={editorWrapperRef}
                scrollContainerRef={editorScrollRef}
              />
            )}
            <EditorContent editor={editor} />
            {!isReadingMode &&
              !isLoadingNote &&
              isEditorEmpty &&
              !isComposing && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute top-11 left-16 sm:left-[4.5rem] right-0 max-w-2xl"
                >
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70 mb-3.5">
                    Markdown shortcuts
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3">
                    {MARKDOWN_SHORTCUT_HINTS.map(({ chips, label }) => (
                      <div
                        key={label}
                        className="flex items-center gap-2 min-w-0"
                      >
                        <div className="flex items-center gap-1 shrink-0">
                          {chips.map((chip) => (
                            <code
                              key={chip}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-subtle/80 border border-border-subtle font-mono text-[11px] leading-tight text-foreground-subtle"
                            >
                              {chip}
                            </code>
                          ))}
                        </div>
                        <span className="text-xs text-muted-foreground truncate">
                          {label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            <FloatingTextMenu editor={editor} isReadingMode={isReadingMode} />
            <TableMenu editor={editor} isReadingMode={isReadingMode} />
            <TopicMentionMenu
              editor={editor}
              syllabusItems={syllabusItems || []}
              isReadingMode={isReadingMode}
            />
          </div>
        </div>

        <SectionTracker
          editor={editor}
          scrollContainerRef={editorScrollRef}
          onSectionsCountChange={(count) => setHasSections(count > 0)}
        />
      </div>

      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
      />
    </div>
  );
};
