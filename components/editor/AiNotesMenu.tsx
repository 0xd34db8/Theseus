"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { Loader2, Sparkles, Copy, Check } from "lucide-react";

interface AiNotesMenuProps {
  topicId: string;
  isAiGenerating: boolean;
  hasCopiedNotePrompt: boolean;
  onAiGenerateNotes: () => void;
  onCopyNotePrompt: () => void;
}

const MENU_WIDTH = 176;
const MENU_EST_HEIGHT = 84;
const VIEWPORT_MARGIN = 8;

function AiNotesIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {/* Horizontal note lines framing the upper-right sparkle */}
      <g stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
        <path d="M2.5 5.8h3.7M8.2 5.8h1.8" />
        <path d="M2.5 9.6h7.2" />
        <path d="M2.5 13.4h3.5M8 13.4h4.2" />
        <path d="M2.5 17.2h17.2" />
        <path d="M2.5 20.8h8.3M12.8 20.8h6.9" />
      </g>
      {/* Single large 4-point sparkle in top-right */}
      <path
        d="M17.2 1.2C17.85 5.4 19.4 6.95 23.6 7.6C19.4 8.25 17.85 9.8 17.2 14.0C16.55 9.8 15.0 8.25 10.8 7.6C15.0 6.95 16.55 5.4 17.2 1.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * Circular AI Notes trigger button that opens a portal-based menu directly below
 * it for generating notes or copying the study note prompt on mobile and desktop.
 */
export const AiNotesMenu: React.FC<AiNotesMenuProps> = ({
  topicId,
  isAiGenerating,
  hasCopiedNotePrompt,
  onAiGenerateNotes,
  onCopyNotePrompt,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const computeCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const width = menuRef.current?.offsetWidth || MENU_WIDTH;
    const height = menuRef.current?.offsetHeight || MENU_EST_HEIGHT;

    let left = rect.right - width;
    if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
    if (left + width > window.innerWidth - VIEWPORT_MARGIN) {
      left = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
    }

    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, rect.top - height - 6);
    }

    return { top, left };
  }, []);

  useEffect(() => {
    setIsOpen(false);
  }, [topicId]);

  useEffect(() => {
    if (!isOpen) return;

    setCoords(computeCoords());
    const rafId = requestAnimationFrame(() => {
      setCoords(computeCoords());
    });

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        menuRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleScrollOrResize = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setIsOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e as any).__theseusEscapeHandled = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, computeCoords]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-[30px] h-[30px] flex items-center justify-center rounded-full bg-ai-bg text-ai-fg hover:bg-ai-hover transition-colors cursor-pointer shrink-0 outline-hidden"
        title="AI Notes"
        aria-label="AI Notes"
        aria-expanded={isOpen}
        aria-haspopup="menu"
      >
        {isAiGenerating ? (
          <Loader2 className="w-4 h-4 animate-spin text-ai-fg" />
        ) : hasCopiedNotePrompt ? (
          <Check className="w-4 h-4 text-ai-fg" />
        ) : (
          <AiNotesIcon className="w-[21px] h-[21px]" />
        )}
      </button>

      {isOpen &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="AI Notes actions"
            data-floating-editor-ui="true"
            style={{
              position: "fixed",
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              zIndex: 9998,
            }}
            className="w-44 bg-card border border-border rounded-xl p-1 text-xs font-manrope select-none animate-in fade-in zoom-in-95 duration-100"
          >
            <button
              type="button"
              role="menuitem"
              disabled={isAiGenerating}
              onClick={() => {
                setIsOpen(false);
                onAiGenerateNotes();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isAiGenerating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Generating...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Generate notes</span>
                </>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onCopyNotePrompt();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer"
            >
              {hasCopiedNotePrompt ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0 text-status-partial-fg" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Copy prompt</span>
                </>
              )}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
};
