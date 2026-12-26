import { useEffect, useRef, useCallback } from "react";
import { type Editor } from "@tiptap/react";
import { SyllabusItem, TopicNote } from "@/types/syllabus";
import { buildTopicNote } from "@/lib/syllabusUtils";
import { getEditorMarkdown } from "../extensions";

export interface UseNoteAutosaveParams {
  selectedTopic: SyllabusItem | null;
  activeNote: TopicNote | null;
  isLoadingNote: boolean;
  onSaveNote: (
    topicId: string,
    note: TopicNote,
    options?: { createIfMissing?: boolean },
  ) => void;
  onRegisterFlush?: (flush: () => void) => void;
}

/**
 * Manages debounced autosaving, synchronous unmount/beforeunload/export flushing,
 * and stable refs for the active topic note editor.
 */
export function useNoteAutosave({
  selectedTopic,
  activeNote,
  isLoadingNote,
  onSaveNote,
  onRegisterFlush,
}: UseNoteAutosaveParams) {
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

  const clearPendingSaveTimer = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  // Synchronous flush of any pending autosave changes
  const flushSave = useCallback(() => {
    clearPendingSaveTimer();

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
        {
          id: topic.id,
          title: topic.title,
          note: activeNoteRef.current || undefined,
        },
        {
          content: markdown,
          subComments: undefined,
          anchoredComments: undefined,
        },
      ),
      { createIfMissing: false },
    );
  }, [clearPendingSaveTimer]);

  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;

  // Flush pending changes on unmount
  useEffect(() => {
    return () => {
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
      clearPendingSaveTimer();
      isDirtyRef.current = false;
    }
  }, [selectedTopic?.hasNote, clearPendingSaveTimer]);

  // Expose flush handler to parent (EditPage) for save-before-export, save-before-switch, and save-before-home
  useEffect(() => {
    onRegisterFlush?.(() => {
      flushSaveRef.current();
    });
  }, [onRegisterFlush]);

  const scheduleDebouncedSave = useCallback(() => {
    // Never dirty or save while the note is still loading from IndexedDB
    if (isLoadingNoteRef.current || !activeNoteRef.current) return;

    // Only autosave for an active topic that already has a note
    const currentTopic = selectedTopicRef.current;
    if (!currentTopic || !currentTopic.hasNote) return;

    isDirtyRef.current = true;
    clearPendingSaveTimer();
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
          {
            id: topic.id,
            title: topic.title,
            note: activeNoteRef.current || undefined,
          },
          {
            content: updatedMarkdown,
            subComments: undefined,
            anchoredComments: undefined,
          },
        ),
        { createIfMissing: false },
      );
    }, 350);
  }, [clearPendingSaveTimer]);

  const handleImmediateSave = useCallback(
    (updatedContent: string, createIfMissing: boolean) => {
      clearPendingSaveTimer();
      const topic = selectedTopicRef.current;
      if (!topic) return;
      if (!createIfMissing && !topic.hasNote) return;

      latestMarkdownRef.current = updatedContent;
      isDirtyRef.current = false;
      onSaveNoteRef.current(
        topic.id,
        buildTopicNote(
          {
            id: topic.id,
            title: topic.title,
            note: activeNoteRef.current || undefined,
          },
          {
            content: updatedContent,
            subComments: undefined,
            anchoredComments: undefined,
          },
        ),
        { createIfMissing },
      );
    },
    [clearPendingSaveTimer],
  );

  return {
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
  };
}
