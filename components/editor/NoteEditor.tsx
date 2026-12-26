"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  AnchoredComment,
  SyllabusItem,
  TopicNote,
  TopicStatus,
} from "@/types/syllabus";
import { ApiKeyModal } from "@/components/modals/ApiKeyModal";
import { buildTopicNote } from "@/lib/syllabusUtils";
import { pruneDeletedElementComments } from "@/lib/noteComments";
import { copyImageToClipboard, matchCopiedImageMeta } from "@/lib/assets";
import { useEditor, EditorContent } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  X,
  AlertCircle,
  MessageSquare,
  ImageIcon,
  ChevronDown,
} from "lucide-react";
import { createTipTapExtensions, getEditorMarkdown } from "./extensions";
import {
  SectionCollapsePluginKey,
  computeTopLevelBlocks,
  getSectionRange,
} from "./extensions/sectionCollapse";
import { EditorToolbar } from "./EditorToolbar";
import { FloatingTextMenu } from "./FloatingTextMenu";
import { TableMenu } from "./TableMenu";
import { BlockHandle } from "./BlockHandle";
import {
  BlockComments,
  extractDocCommentTargets,
  inspectMappedTargetStatus,
  isPureDeletionInTarget,
  type OpenCommentRequest,
} from "./BlockComments";
import { TopicMentionMenu } from "./TopicMentionMenu";
import { SectionTracker } from "./SectionTracker";
import { EmptyNoteView } from "./EmptyNoteView";
import { NoteEditorHeader } from "./NoteEditorHeader";
import { MarkdownShortcutHints } from "./MarkdownShortcutHints";
import { DEFAULT_PASTED_IMAGE_ALIGN } from "./mediaSizePresets";
import {
  getSingleSelectedImage,
  extractSelectedImageElement,
  resolveDefaultImageWidth,
  insertImageFile,
  isDirectImageUrl,
  isPristineEmptyDoc,
} from "./noteEditorDomUtils";
import { useNoteAutosave } from "./hooks/useNoteAutosave";
import { useNoteAiGeneration } from "./hooks/useNoteAiGeneration";
import { useNoteSearch } from "./hooks/useNoteSearch";
import { useNoteEditorShortcuts } from "./hooks/useNoteEditorShortcuts";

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
    setCaseSensitive: (caseSensitive: boolean) => void;
    replaceCurrent: (replacement: string, bypassReadingMode?: boolean) => void;
    replaceAll: (replacement: string, bypassReadingMode?: boolean) => void;
  }) => void;
  onRegisterFlush?: (flush: () => void) => void;
  syllabusItems?: SyllabusItem[];
  onSelectTopicById?: (topicId: string) => void;
  isReadingMode?: boolean;
  onToggleReadingMode?: () => void;
  onRegisterAiActions?: (
    actions: { generate: () => void; copyPrompt: () => void } | null,
  ) => void;
  onAiStateChange?: (state: {
    isGenerating: boolean;
    hasCopiedPrompt: boolean;
  }) => void;
}

function handleSelectedImageClipboard(
  view: EditorView,
  event: ClipboardEvent,
  syllabusId: string,
  shouldDeleteAfterCopy: boolean,
): boolean {
  const selectedImage = getSingleSelectedImage(view);
  if (!selectedImage) return false;
  const src = String(selectedImage.node.attrs.src || "");
  if (!src) return false;

  event.preventDefault();
  const imgElement = extractSelectedImageElement(view, selectedImage.pos);

  void copyImageToClipboard({
    src,
    syllabusId,
    imgElement,
    width: selectedImage.node.attrs.width,
    textAlign: selectedImage.node.attrs.textAlign,
    alt: selectedImage.node.attrs.alt,
    title: selectedImage.node.attrs.title,
  });

  if (shouldDeleteAfterCopy && view.editable) {
    view.dispatch(view.state.tr.deleteSelection());
  }
  return true;
}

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
  isReadingMode = false,
  onToggleReadingMode,
  onRegisterAiActions,
  onAiStateChange,
}) => {
  // Topic Inline Renaming
  const [isEditingTitle, setIsEditingTitle] = useState<boolean>(false);
  const [titleValue, setTitleValue] = useState<string>("");
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Notion-style Image URL Embed Pill
  const [pendingEmbedUrl, setPendingEmbedUrl] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isRibbonCollapsed, setIsRibbonCollapsed] = useState<boolean>(false);
  const [isFullscreenSearchOpen, setIsFullscreenSearchOpen] =
    useState<boolean>(false);
  const fullscreenSearchInputRef = useRef<HTMLInputElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const editorWrapperRef = useRef<HTMLDivElement>(null);
  const [hasSections, setHasSections] = useState<boolean>(false);
  const [isEditorEmpty, setIsEditorEmpty] = useState<boolean>(
    !(activeNote?.content && activeNote.content.trim().length > 0),
  );
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [commentOpenRequest, setCommentOpenRequest] =
    useState<OpenCommentRequest | null>(null);

  // Fullscreen toggle
  const toggleFullscreen = () => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (!next) {
        setIsFullscreenSearchOpen(false);
      }
      return next;
    });
  };

  const syllabusIdRef = useRef(syllabusId);
  syllabusIdRef.current = syllabusId;

  // Autosave must be registered BEFORE useEditor so unmount flush runs before ProseMirror teardown.
  const {
    selectedTopicRef,
    isLoadingNoteRef,
    activeNoteRef,
    editorRef,
    isProgrammaticUpdateRef,
    latestMarkdownRef,
    isDirtyRef,
    clearPendingSaveTimer,
    flushSaveRef,
    scheduleDebouncedSave,
    handleImmediateSave,
  } = useNoteAutosave({
    selectedTopic,
    activeNote,
    isLoadingNote,
    onSaveNote,
    onRegisterFlush,
  });

  const {
    hasCopiedNotePrompt,
    isAiGenerating,
    aiError,
    setAiError,
    isApiKeyModalOpen,
    setIsApiKeyModalOpen,
    handleCopyNotePrompt,
    handleAiGenerateNotes,
  } = useNoteAiGeneration({
    selectedTopic,
    selectedTopicRef,
    parentTitle,
    courseTitle,
    editorRef,
    isProgrammaticUpdateRef,
    latestMarkdownRef,
    isDirtyRef,
    clearPendingSaveTimer,
    handleImmediateSave,
  });

  const handleAiGenerateNotesRef = useRef(handleAiGenerateNotes);
  handleAiGenerateNotesRef.current = handleAiGenerateNotes;
  const handleCopyNotePromptRef = useRef(handleCopyNotePrompt);
  handleCopyNotePromptRef.current = handleCopyNotePrompt;

  useEffect(() => {
    if (!onRegisterAiActions) return;
    onRegisterAiActions({
      generate: () => {
        void handleAiGenerateNotesRef.current();
      },
      copyPrompt: () => {
        void handleCopyNotePromptRef.current();
      },
    });
    return () => {
      onRegisterAiActions(null);
    };
  }, [onRegisterAiActions]);

  useEffect(() => {
    onAiStateChange?.({
      isGenerating: isAiGenerating,
      hasCopiedPrompt: hasCopiedNotePrompt,
    });
  }, [isAiGenerating, hasCopiedNotePrompt, onAiStateChange]);

  useEffect(() => {
    if (!onAiStateChange) return;
    return () => {
      onAiStateChange({ isGenerating: false, hasCopiedPrompt: false });
    };
  }, [onAiStateChange]);

  const handleSaveAnchoredComments = (nextComments: AnchoredComment[]) => {
    const topic = selectedTopicRef.current;
    if (!topic) return;
    const currentMarkdown =
      editorRef.current && !editorRef.current.isDestroyed
        ? getEditorMarkdown(editorRef.current)
        : latestMarkdownRef.current;
    latestMarkdownRef.current = currentMarkdown;
    onSaveNote(
      topic.id,
      buildTopicNote(
        {
          id: topic.id,
          title: topic.title,
          note: activeNoteRef.current || undefined,
        },
        {
          content: currentMarkdown,
          anchoredComments: nextComments,
          subComments: undefined,
        },
      ),
      { createIfMissing: true },
    );
  };

  const pruneCommentsForTransaction = (ed: any, transaction: any): boolean => {
    if (
      !transaction?.docChanged ||
      isProgrammaticUpdateRef.current ||
      isLoadingNoteRef.current ||
      !activeNoteRef.current ||
      !selectedTopicRef.current
    ) {
      return false;
    }

    const currentComments = activeNoteRef.current.anchoredComments;
    if (!Array.isArray(currentComments) || currentComments.length === 0) {
      return false;
    }

    const oldTargets = extractDocCommentTargets(transaction.before);
    const newTargets = extractDocCommentTargets(transaction.doc);
    const pruned = pruneDeletedElementComments(
      currentComments,
      oldTargets,
      newTargets,
      (target) => inspectMappedTargetStatus(transaction, target),
      (target) => isPureDeletionInTarget(transaction, target),
    );

    if (pruned === currentComments || pruned.length === currentComments.length) {
      return false;
    }

    const nextActiveNote = {
      ...activeNoteRef.current,
      anchoredComments: pruned,
    };
    activeNoteRef.current = nextActiveNote;
    clearPendingSaveTimer();
    isDirtyRef.current = false;

    const currentMarkdown = getEditorMarkdown(ed);
    latestMarkdownRef.current = currentMarkdown;
    const topic = selectedTopicRef.current;
    onSaveNote(
      topic.id,
      buildTopicNote(
        {
          id: topic.id,
          title: topic.title,
          note: nextActiveNote,
        },
        {
          content: currentMarkdown,
          anchoredComments: pruned,
          subComments: undefined,
        },
      ),
      { createIfMissing: false },
    );
    return true;
  };

  const pruneCommentsForTransactionRef = useRef(pruneCommentsForTransaction);
  pruneCommentsForTransactionRef.current = pruneCommentsForTransaction;

  const handleClose = () => {
    flushSaveRef.current();
    setIsFullscreen(false);
    setIsFullscreenSearchOpen(false);
    onClose();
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
        copy: (view, event) =>
          handleSelectedImageClipboard(
            view,
            event,
            syllabusIdRef.current,
            false,
          ),
        cut: (view, event) =>
          handleSelectedImageClipboard(
            view,
            event,
            syllabusIdRef.current,
            true,
          ),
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
        if (pastedText && isDirectImageUrl(pastedText)) {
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

        if (moved && !view.state.selection.empty) {
          const { state } = view;
          const { selection, doc } = state;
          const { $from, $to } = selection;

          const selectMoved = (
            tr: typeof state.tr,
            newStart: number,
            newEnd: number,
          ) => {
            const max = tr.doc.content.size;
            const clampedStart = Math.max(0, Math.min(max, newStart));
            const clampedEnd = Math.max(clampedStart, Math.min(max, newEnd));
            const anchor = TextSelection.near(tr.doc.resolve(clampedStart), 1);
            const head = TextSelection.near(tr.doc.resolve(clampedEnd), -1);
            tr.setSelection(TextSelection.create(tr.doc, anchor.from, head.to));
          };

          const collectVisibleTopUnits = () => {
            const topBlocks = computeTopLevelBlocks(doc);
            const collapseState = SectionCollapsePluginKey.getState(state);
            const collapsed = collapseState?.collapsed;
            const units: Array<{ pos: number; end: number; rect: DOMRect }> = [];
            for (let i = 0; i < topBlocks.length; i++) {
              const top = topBlocks[i];
              const dom = view.nodeDOM(top.pos);
              if (!(dom instanceof HTMLElement)) continue;
              if (dom.classList.contains("theseus-section-hidden")) continue;
              const rect = dom.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) continue;
              let sectionEnd = top.end;
              if (top.node.type.name === "heading" && collapsed?.has(top.pos)) {
                sectionEnd = getSectionRange(topBlocks, i).endPos;
              }
              units.push({ pos: top.pos, end: sectionEnd, rect });
            }
            return units;
          };

          const pickNearestBoundary = (
            units: Array<{ pos: number; end: number; rect: DOMRect }>,
            clientY: number,
          ): number | null => {
            if (units.length === 0) return null;
            const candidates: Array<{ insertPos: number; y: number }> = [
              { insertPos: units[0].pos, y: units[0].rect.top - 2 },
            ];
            for (let i = 0; i < units.length; i++) {
              const curr = units[i];
              const next = units[i + 1];
              candidates.push({
                insertPos: curr.end,
                y: next
                  ? (curr.rect.bottom + next.rect.top) / 2
                  : curr.rect.bottom + 2,
              });
            }
            let best = candidates[0];
            let bestDist = Math.abs(clientY - best.y);
            for (let i = 1; i < candidates.length; i++) {
              const d = Math.abs(clientY - candidates[i].y);
              if (d < bestDist) {
                bestDist = d;
                best = candidates[i];
              }
            }
            return best.insertPos;
          };

          // Case 1: Multiple sibling listItem/taskItem nodes within the same list
          let fromListDepth = -1;
          for (let d = $from.depth; d >= 1; d--) {
            const name = $from.node(d).type.name;
            if (name === "listItem" || name === "taskItem") {
              fromListDepth = d;
              break;
            }
          }
          let toListDepth = -1;
          for (let d = $to.depth; d >= 1; d--) {
            const name = $to.node(d).type.name;
            if (name === "listItem" || name === "taskItem") {
              toListDepth = d;
              break;
            }
          }

          if (
            fromListDepth > 1 &&
            fromListDepth === toListDepth &&
            $from.before(fromListDepth - 1) === $to.before(toListDepth - 1)
          ) {
            const parentListPos = $from.before(fromListDepth - 1);
            const parentList = $from.node(fromListDepth - 1);
            const parentListEnd = parentListPos + parentList.nodeSize;
            const startIdx = $from.index(fromListDepth - 1);
            const endIdx = $to.index(toListDepth - 1);

            if (startIdx < endIdx) {
              const children: Array<{ pos: number; end: number; rect: DOMRect }> =
                [];
              let offset = parentListPos + 1;
              for (let i = 0; i < parentList.childCount; i++) {
                const child = parentList.child(i);
                const childDom = view.nodeDOM(offset);
                const rect =
                  childDom instanceof HTMLElement
                    ? childDom.getBoundingClientRect()
                    : new DOMRect();
                children.push({ pos: offset, end: offset + child.nodeSize, rect });
                offset += child.nodeSize;
              }

              const moveFrom = children[startIdx].pos;
              const moveTo = children[endIdx].end;
              const movingSize = moveTo - moveFrom;
              const allSiblingsSelected =
                startIdx === 0 && endIdx === parentList.childCount - 1;

              const coords = view.posAtCoords({
                left: event.clientX,
                top: event.clientY,
              });
              const dropInSameList =
                coords !== null &&
                coords.pos >= parentListPos &&
                coords.pos <= parentListEnd;

              if (dropInSameList) {
                const insertPos = pickNearestBoundary(children, event.clientY);
                if (
                  insertPos === null ||
                  (insertPos >= moveFrom && insertPos <= moveTo)
                ) {
                  event.preventDefault();
                  return true;
                }
                const movingSlice = doc.slice(moveFrom, moveTo).content;
                const tr = state.tr;
                let newStart: number;
                if (insertPos < moveFrom) {
                  tr.delete(moveFrom, moveTo);
                  tr.insert(insertPos, movingSlice);
                  newStart = insertPos;
                } else {
                  tr.insert(insertPos, movingSlice);
                  tr.delete(moveFrom, moveTo);
                  newStart = insertPos - movingSize;
                }
                selectMoved(tr, newStart, newStart + movingSize);
                event.preventDefault();
                view.dispatch(tr.scrollIntoView());
                view.focus();
                return true;
              }

              // Dropped outside the list: lift selected list items to top-level boundary
              const visibleTop = collectVisibleTopUnits();
              const insertPos = pickNearestBoundary(visibleTop, event.clientY);
              if (
                insertPos === null ||
                (allSiblingsSelected &&
                  (insertPos === parentListPos || insertPos === parentListEnd))
              ) {
                event.preventDefault();
                return true;
              }
              const movingContent = doc.slice(moveFrom, moveTo).content;
              const wrappedList = parentList.type.createChecked(
                null,
                movingContent,
              );
              const removeStart = allSiblingsSelected ? parentListPos : moveFrom;
              const removeEnd = allSiblingsSelected ? parentListEnd : moveTo;
              const tr = state.tr;
              let newStart: number;
              if (insertPos <= removeStart) {
                tr.delete(removeStart, removeEnd);
                tr.insert(insertPos, wrappedList);
                newStart = insertPos;
              } else {
                tr.insert(insertPos, wrappedList);
                tr.delete(removeStart, removeEnd);
                newStart = insertPos - (removeEnd - removeStart);
              }
              selectMoved(tr, newStart, newStart + wrappedList.nodeSize);
              event.preventDefault();
              view.dispatch(tr.scrollIntoView());
              view.focus();
              return true;
            }
          }

          // Case 2: Selection spans 2+ visible top-level blocks
          const visibleTop = collectVisibleTopUnits();
          const selectedTop = visibleTop.filter(
            (u) => u.end > selection.from && u.pos < selection.to,
          );
          if (selectedTop.length >= 2) {
            const moveFrom = selectedTop[0].pos;
            const moveTo = selectedTop[selectedTop.length - 1].end;
            const movingSize = moveTo - moveFrom;
            const insertPos = pickNearestBoundary(visibleTop, event.clientY);
            if (
              insertPos === null ||
              (insertPos >= moveFrom && insertPos <= moveTo)
            ) {
              event.preventDefault();
              return true;
            }
            const movingSlice = doc.slice(moveFrom, moveTo).content;
            const tr = state.tr;
            let newStart: number;
            if (insertPos < moveFrom) {
              tr.delete(moveFrom, moveTo);
              tr.insert(insertPos, movingSlice);
              newStart = insertPos;
            } else {
              tr.insert(insertPos, movingSlice);
              tr.delete(moveFrom, moveTo);
              newStart = insertPos - movingSize;
            }
            selectMoved(tr, newStart, newStart + movingSize);
            event.preventDefault();
            view.dispatch(tr.scrollIntoView());
            view.focus();
            return true;
          }
        }

        return false;
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      if (
        isProgrammaticUpdateRef.current ||
        isLoadingNoteRef.current ||
        !activeNoteRef.current
      ) {
        return;
      }
      if (!pruneCommentsForTransactionRef.current(ed, transaction)) {
        scheduleDebouncedSave();
      }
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
        setIsEditorEmpty(isPristineEmptyDoc(editor));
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

  useNoteEditorShortcuts({
    editor,
    editorRef,
    isActive,
    isFullscreen,
    setIsFullscreen,
    isFullscreenSearchOpen,
    setIsFullscreenSearchOpen,
    fullscreenSearchInputRef,
    searchQuery,
    onSearchChange,
    hasNote: selectedTopic?.hasNote,
  });

  const { localSearchMatchInfo } = useNoteSearch({
    editor,
    searchQuery,
    selectedTopicId: selectedTopic?.id,
    hasNote: selectedTopic?.hasNote,
    onSearchMatchChange,
    onRegisterSearchActions,
  });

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

  // Convert detected image URL to embedded image block
  const handleEmbedPendingUrl = () => {
    if (!editor || !pendingEmbedUrl) return;
    const defaultWidth = resolveDefaultImageWidth(editor.view?.dom);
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
      <NoteEditorHeader
        selectedTopic={selectedTopic}
        isEditingTitle={isEditingTitle}
        titleValue={titleValue}
        titleInputRef={titleInputRef}
        onTitleValueChange={setTitleValue}
        onStartEditTitle={() => {
          setTitleValue(selectedTopic.title);
          setIsEditingTitle(true);
        }}
        onSaveTitle={handleSaveTitle}
        onCancelEditTitle={() => {
          setTitleValue(selectedTopic.title);
          setIsEditingTitle(false);
        }}
        onUpdateStatus={onUpdateStatus}
        isFullscreen={isFullscreen}
        isFullscreenSearchOpen={isFullscreenSearchOpen}
        fullscreenSearchInputRef={fullscreenSearchInputRef}
        searchQuery={searchQuery}
        onSearchChange={onSearchChange}
        localSearchMatchInfo={localSearchMatchInfo}
        editor={editor}
        onCloseFullscreenSearch={() => setIsFullscreenSearchOpen(false)}
        isReadingMode={isReadingMode}
        onToggleReadingMode={onToggleReadingMode}
        onToggleFullscreen={toggleFullscreen}
        onClose={handleClose}
        onBackToTree={onBackToTree}
      />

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
            if (clickedInsideEditor) {
              return;
            }
            const editorRect = editor.view?.dom?.getBoundingClientRect();
            if (editorRect && e.clientY > editorRect.bottom) {
              editor.commands.focus("end");
              return;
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
                ? `relative max-w-3xl mx-auto w-full py-2 sm:py-4 ${
                    (activeNote?.anchoredComments?.length ?? 0) > 0 ? "pr-11" : ""
                  }`
                : isFullscreen
                  ? "relative max-w-4xl mx-auto w-full pl-16 sm:pl-[4.5rem] pr-11"
                  : "relative w-full pl-16 sm:pl-[4.5rem] pr-11"
            }
          >
            {!isReadingMode && (
              <BlockHandle
                editor={editor}
                wrapperRef={editorWrapperRef}
                scrollContainerRef={editorScrollRef}
              />
            )}
            <BlockComments
              editor={editor}
              wrapperRef={editorWrapperRef}
              scrollContainerRef={editorScrollRef}
              comments={activeNote?.anchoredComments || []}
              onChangeComments={handleSaveAnchoredComments}
              isReadingMode={isReadingMode}
              openRequest={commentOpenRequest}
            />
            <EditorContent editor={editor} />
            {!isReadingMode &&
              !isLoadingNote &&
              isEditorEmpty &&
              !isComposing && <MarkdownShortcutHints />}
            <FloatingTextMenu
              editor={editor}
              isReadingMode={isReadingMode}
              onAddComment={() => {
                if (!editor) return;
                const { from, to } = editor.state.selection;
                const selectedText = editor.state.doc.textBetween(
                  from,
                  to,
                  " ",
                );
                setCommentOpenRequest({
                  pos: from,
                  anchorText: selectedText.trim() || undefined,
                  nonce: Date.now(),
                });
              }}
            />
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
