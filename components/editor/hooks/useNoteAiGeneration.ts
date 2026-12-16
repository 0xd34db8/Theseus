import { useState, useEffect, useRef } from "react";
import { type Editor } from "@tiptap/react";
import { SyllabusItem } from "@/types/syllabus";
import { getApiKey } from "@/lib/storage";
import { generateNotesWithAI, getNoteGenerationPrompt } from "@/lib/ai";

export interface UseNoteAiGenerationParams {
  selectedTopic: SyllabusItem | null;
  selectedTopicRef: React.MutableRefObject<SyllabusItem | null>;
  parentTitle?: string;
  courseTitle?: string;
  editorRef: React.MutableRefObject<Editor | null>;
  isProgrammaticUpdateRef: React.MutableRefObject<boolean>;
  latestMarkdownRef: React.MutableRefObject<string>;
  isDirtyRef: React.MutableRefObject<boolean>;
  clearPendingSaveTimer: () => void;
  handleImmediateSave: (updatedContent: string, createIfMissing: boolean) => void;
}

/**
 * Manages AI note generation, study prompt copying, abort-on-unmount cleanup,
 * and API key modal visibility for the note editor.
 */
export function useNoteAiGeneration({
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
}: UseNoteAiGenerationParams) {
  const [hasCopiedNotePrompt, setHasCopiedNotePrompt] =
    useState<boolean>(false);
  const [isAiGenerating, setIsAiGenerating] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState<boolean>(false);

  const isMountedRef = useRef<boolean>(true);
  const aiAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (aiAbortControllerRef.current) {
        aiAbortControllerRef.current.abort();
        aiAbortControllerRef.current = null;
      }
    };
  }, []);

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

    clearPendingSaveTimer();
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

      clearPendingSaveTimer();
      latestMarkdownRef.current = generated;
      isDirtyRef.current = false;
      const ed = editorRef.current;
      if (ed && !ed.isDestroyed) {
        isProgrammaticUpdateRef.current = true;
        ed.commands.setContent(generated, { emitUpdate: false });
        setTimeout(() => {
          isProgrammaticUpdateRef.current = false;
        }, 0);
      }
      handleImmediateSave(generated, startedWithoutNote);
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

  return {
    hasCopiedNotePrompt,
    isAiGenerating,
    aiError,
    setAiError,
    isApiKeyModalOpen,
    setIsApiKeyModalOpen,
    handleCopyNotePrompt,
    handleAiGenerateNotes,
  };
}
