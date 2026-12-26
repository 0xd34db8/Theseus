"use client";

import React from "react";
import {
  NodeViewWrapper,
  NodeViewContent,
  type NodeViewProps,
} from "@tiptap/react";
import { X } from "lucide-react";

interface BraceGlyphProps {
  className?: string;
}

/**
 * Vertically stretchable right curly brace (`}`) rendered with fixed-aspect
 * SVG caps and center cusp joined by flex stems so stroke thickness stays uniform at any height.
 */
export const BraceGlyph: React.FC<BraceGlyphProps> = ({ className = "" }) => (
  <span
    aria-hidden="true"
    contentEditable={false}
    className={`theseus-brace-glyph ${className}`}
  >
    <svg
      width="16"
      height="8"
      viewBox="0 0 16 8"
      fill="none"
      className="theseus-brace-cap shrink-0 block"
    >
      <path
        d="M 1 1.25 Q 7.5 1.25 7.5 6.5 L 7.5 8"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span className="theseus-brace-stem" />
    <svg
      width="16"
      height="12"
      viewBox="0 0 16 12"
      fill="none"
      className="theseus-brace-cap shrink-0 block"
    >
      <path
        d="M 7.5 0 L 7.5 1.5 Q 7.5 6 14.5 6 Q 7.5 6 7.5 10.5 L 7.5 12"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
    <span className="theseus-brace-stem" />
    <svg
      width="16"
      height="8"
      viewBox="0 0 16 8"
      fill="none"
      className="theseus-brace-cap shrink-0 block"
    >
      <path
        d="M 7.5 0 L 7.5 1.5 Q 7.5 6.75 1 6.75"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </span>
);

/**
 * TipTap React NodeView for `braceGroup`.
 * Uses `display: contents` on `NodeViewContent` so `braceGroupContent` (order 1),
 * the `}` glyph (order 2), and `braceGroupLabel` (order 3) align as flex siblings
 * without disrupting ProseMirror's native DOM structure or selection handling.
 */
export const BraceGroupNodeView: React.FC<NodeViewProps> = ({
  editor,
  getPos,
}) => {
  const handleUnwrap = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number") return;
    (editor.commands as any).unwrapBraceGroup?.(pos);
  };

  return (
    <NodeViewWrapper
      data-type="braceGroup"
      className="theseus-brace-group group/brace"
    >
      <NodeViewContent className="theseus-brace-children" />
      <BraceGlyph className="theseus-brace-glyph-editor" />
      {editor.isEditable && (
        <button
          type="button"
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleUnwrap}
          title="Remove brace group"
          aria-label="Remove brace group"
          className="theseus-brace-unwrap"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </NodeViewWrapper>
  );
};
