"use client";

import React, { useState } from "react";
import { NodeViewProps } from "@tiptap/react";
import { Crop } from "lucide-react";
import { ImageCropModal } from "./ImageCropModal";
import { ResizableMediaFrame } from "./ResizableMediaFrame";
import { useResolvedAssetUrl, useSyllabusId } from "./SyllabusAssetContext";
import { ingestImageForSyllabus, isAssetUri } from "@/lib/assets";

export const ResizableImage: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  selected,
  editor,
  getPos,
  deleteNode,
}) => {
  const [isCropping, setIsCropping] = useState(false);
  const syllabusId = useSyllabusId();
  const rawSrc: string = node.attrs.src || "";
  const resolvedSrc = useResolvedAssetUrl(rawSrc);
  const isLoadingAsset = isAssetUri(rawSrc) && !resolvedSrc;

  return (
    <ResizableMediaFrame
      editor={editor}
      node={node}
      updateAttributes={updateAttributes}
      selected={selected}
      getPos={getPos}
      deleteNode={deleteNode}
      minWidth={80}
      deleteLabel="Delete image"
      extraToolbarActions={
        <button
          type="button"
          title="Crop image (or double-click)"
          disabled={isLoadingAsset || !resolvedSrc}
          onClick={() => setIsCropping(true)}
          className="p-1 rounded-md text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer disabled:opacity-40"
        >
          <Crop className="w-3.5 h-3.5" />
        </button>
      }
    >
      {({ isResizing, isHovered }) => (
        <>
          {isLoadingAsset ? (
            <div className="w-full min-h-[120px] rounded-xl border border-border bg-subtle flex items-center justify-center text-xs text-muted-foreground">
              Loading image...
            </div>
          ) : (
            <img
              src={resolvedSrc || rawSrc}
              alt={node.attrs.alt || ""}
              draggable={Boolean(editor?.isEditable && !isResizing)}
              data-drag-handle={editor?.isEditable ? "" : undefined}
              title={
                editor?.isEditable
                  ? "Drag to move, double-click to crop"
                  : node.attrs.title || ""
              }
              onDoubleClick={(e) => {
                if (!editor || !editor.isEditable || !resolvedSrc) return;
                e.preventDefault();
                e.stopPropagation();
                setIsCropping(true);
              }}
              className={`block w-full h-auto object-contain rounded-xl border border-border transition-shadow ${
                editor?.isEditable
                  ? "cursor-grab active:cursor-grabbing"
                  : "cursor-default"
              } ${
                selected
                  ? "ring-2 ring-accent ring-offset-2 ring-offset-card"
                  : isHovered
                    ? "ring-1 ring-border"
                    : ""
              }`}
            />
          )}

          {isCropping && resolvedSrc && (
            <ImageCropModal
              isOpen={isCropping}
              src={resolvedSrc}
              alt={node.attrs.alt}
              onApply={async (croppedCanvas) => {
                try {
                  if (syllabusId) {
                    const { uri } = await ingestImageForSyllabus(
                      syllabusId,
                      croppedCanvas,
                    );
                    updateAttributes({ src: uri });
                  } else {
                    updateAttributes({
                      src: croppedCanvas.toDataURL("image/webp", 0.82),
                    });
                  }
                } catch (err) {
                  console.error("Failed to save cropped image:", err);
                } finally {
                  setIsCropping(false);
                }
              }}
              onCancel={() => setIsCropping(false)}
            />
          )}
        </>
      )}
    </ResizableMediaFrame>
  );
};
