import { useEffect } from "react";
import { type Editor } from "@tiptap/react";

export interface UseNoteEditorShortcutsParams {
  editor: Editor | null;
  editorRef: React.MutableRefObject<Editor | null>;
  isActive: boolean;
  isFullscreen: boolean;
  setIsFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  isFullscreenSearchOpen: boolean;
  setIsFullscreenSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  fullscreenSearchInputRef: React.RefObject<HTMLInputElement | null>;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  hasNote?: boolean;
}

/**
 * Registers workspace-level NoteEditor keyboard shortcuts:
 * fullscreen Ctrl+F / Escape, non-fullscreen Find Escape clear+blur,
 * Ctrl+ArrowUp fullscreen toggle, and pane-scoped Undo/Redo routing.
 */
export function useNoteEditorShortcuts({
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
  hasNote,
}: UseNoteEditorShortcutsParams) {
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
  }, [
    isFullscreen,
    isFullscreenSearchOpen,
    onSearchChange,
    setIsFullscreen,
    setIsFullscreenSearchOpen,
    fullscreenSearchInputRef,
  ]);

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
      if (
        editorRef.current &&
        !editorRef.current.isDestroyed &&
        !editorRef.current.isFocused
      ) {
        editorRef.current.commands.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, searchQuery, onSearchChange, editorRef]);

  // Ctrl+ArrowUp toggles note fullscreen when a note is active
  useEffect(() => {
    if (!hasNote) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === "ArrowUp" &&
        !e.defaultPrevented
      ) {
        if (document.querySelector('[data-code-fullscreen="true"]')) {
          return;
        }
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
  }, [hasNote, setIsFullscreen, setIsFullscreenSearchOpen]);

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
      if (document.querySelector('[data-code-fullscreen="true"]')) {
        return;
      }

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
}
