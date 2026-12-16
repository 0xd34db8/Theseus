"use client";

import React, { useState, useRef, useEffect } from "react";
import { NodeViewProps, type Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Crop, Copy, Check } from "lucide-react";
import { ImageCropModal } from "./ImageCropModal";
import { ResizableMediaFrame } from "./ResizableMediaFrame";
import { useResolvedAssetUrl, useSyllabusId } from "./SyllabusAssetContext";
import {
  ingestImageForSyllabus,
  isAssetUri,
  copyImageToClipboard,
} from "@/lib/assets";
import {
  DEFAULT_PASTED_IMAGE_ALIGN,
  DEFAULT_PASTED_IMAGE_SIZE,
  resolveMediaWidthFromSize,
} from "./mediaSizePresets";

export type SideDropZone = "left" | "right" | null;

/**
 * Places a dragged or newly dropped image node beside an existing target image
 * inside an `imageRow` block, wrapping or extending the row as needed.
 */
export function placeImageBesideTarget(
  editor: Editor,
  targetPos: number,
  side: "left" | "right",
  draggedNode: PMNode,
  sourcePos: number | null,
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const { schema } = state;
  const imageRowType = schema.nodes.imageRow;
  if (!imageRowType || typeof targetPos !== "number") return false;
  if (sourcePos !== null && sourcePos === targetPos) return false;

  const $target = state.doc.resolve(targetPos);
  const targetNode = state.doc.nodeAt(targetPos);
  if (!targetNode || targetNode.type.name !== "image") return false;

  if ($target.parent.type.name === "imageRow" && sourcePos !== null) {
    if (
      (side === "left" && sourcePos + draggedNode.nodeSize === targetPos) ||
      (side === "right" && targetPos + targetNode.nodeSize === sourcePos)
    ) {
      return false;
    }
  }

  const tr = state.tr;
  if (sourcePos !== null) {
    NodeSelection.create(tr.doc, sourcePos).replace(tr);
  }

  const mappedTargetPos = tr.mapping.map(targetPos);
  const $mapped = tr.doc.resolve(mappedTargetPos);
  const mappedTargetNode = tr.doc.nodeAt(mappedTargetPos);
  if (!mappedTargetNode || mappedTargetNode.type.name !== "image") return false;

  if ($mapped.parent.type.name === "imageRow") {
    const insertAt =
      side === "left"
        ? mappedTargetPos
        : mappedTargetPos + mappedTargetNode.nodeSize;
    tr.insert(insertAt, draggedNode);
  } else {
    if (
      !$mapped.parent.canReplaceWith(
        $mapped.index(),
        $mapped.index() + 1,
        imageRowType,
      )
    ) {
      return false;
    }
    const rowChildren =
      side === "left"
        ? [draggedNode, mappedTargetNode]
        : [mappedTargetNode, draggedNode];
    const row = imageRowType.create(null, rowChildren);
    tr.replaceWith(mappedTargetPos, mappedTargetPos + mappedTargetNode.nodeSize, row);
  }

  view.dispatch(tr.setMeta("uiEvent", "drop"));
  view.focus();
  return true;
}

export const ResizableImage: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  selected,
  editor,
  getPos,
  deleteNode,
}) => {
  const [isCropping, setIsCropping] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [sideDropZone, setSideDropZone] = useState<SideDropZone>(null);
  const dropTargetRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const syllabusId = useSyllabusId();
  const syllabusIdRef = useRef(syllabusId);
  syllabusIdRef.current = syllabusId;

  const rawSrc: string = node.attrs.src || "";
  const resolvedSrc = useResolvedAssetUrl(rawSrc);
  const isLoadingAsset = isAssetUri(rawSrc) && !resolvedSrc;

  useEffect(() => {
    const el = dropTargetRef.current;
    if (!el || !editor) return;

    const getInternalImageDrag = () => {
      const dragging = (editor.view as any)?.dragging;
      const firstChild = dragging?.slice?.content?.firstChild as
        | PMNode
        | undefined;
      if (!firstChild || firstChild.type.name !== "image") return null;
      const sourcePos: number | null =
        typeof dragging.node?.from === "number"
          ? dragging.node.from
          : editor.state.selection instanceof NodeSelection
            ? editor.state.selection.from
            : null;
      return { dragging, draggedNode: firstChild, sourcePos };
    };

    const computeSide = (e: DragEvent): SideDropZone => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const relX = (e.clientX - rect.left) / rect.width;
      if (relX < 0.3) return "left";
      if (relX > 0.7) return "right";
      return null;
    };

    const handleDragOver = (e: DragEvent) => {
      if (!editor.isEditable || editor.isDestroyed) {
        setSideDropZone(null);
        return;
      }

      const internal = getInternalImageDrag();
      const hasFiles = Array.from(e.dataTransfer?.types || []).includes("Files");
      if (!internal && !hasFiles) {
        setSideDropZone(null);
        return;
      }

      const myPos = typeof getPos === "function" ? getPos() : undefined;
      if (
        internal &&
        typeof myPos === "number" &&
        internal.sourcePos === myPos
      ) {
        setSideDropZone(null);
        return;
      }

      const side = computeSide(e);
      if (side) {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = internal ? "move" : "copy";
        }
        setSideDropZone(side);
      } else {
        setSideDropZone(null);
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) {
        setSideDropZone(null);
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (!editor.isEditable || editor.isDestroyed) {
        setSideDropZone(null);
        return;
      }

      const side = computeSide(e);
      if (!side) {
        setSideDropZone(null);
        return;
      }

      const internal = getInternalImageDrag();
      const file = e.dataTransfer?.files?.[0];
      const isExternalImage = Boolean(file && file.type.startsWith("image/"));

      if (!internal && !isExternalImage) {
        setSideDropZone(null);
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      setSideDropZone(null);

      const myPos = typeof getPos === "function" ? getPos() : undefined;
      if (typeof myPos !== "number") return;

      if (internal) {
        (editor.view as any).dragging = null;
        placeImageBesideTarget(
          editor,
          myPos,
          side,
          internal.draggedNode,
          internal.sourcePos,
        );
        return;
      }

      if (isExternalImage && file) {
        const activeSyllabusId = syllabusIdRef.current;
        if (!activeSyllabusId) return;
        void (async () => {
          try {
            const { uri } = await ingestImageForSyllabus(activeSyllabusId, file);
            if (editor.isDestroyed) return;
            const currentPos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof currentPos !== "number") return;

            const parentEl =
              editor.view?.dom?.closest(".ProseMirror") || editor.view?.dom;
            const maxW = parentEl?.clientWidth || 700;
            const { width: defaultWidth } = resolveMediaWidthFromSize(
              DEFAULT_PASTED_IMAGE_SIZE,
              maxW,
              80,
            );
            const newNode = editor.state.schema.nodes.image.create({
              src: uri,
              width: defaultWidth,
              textAlign: DEFAULT_PASTED_IMAGE_ALIGN,
            });
            placeImageBesideTarget(editor, currentPos, side, newNode, null);
          } catch (err) {
            console.error("Failed to drop image beside target:", err);
          }
        })();
      }
    };

    el.addEventListener("dragover", handleDragOver);
    el.addEventListener("dragleave", handleDragLeave);
    el.addEventListener("drop", handleDrop);

    return () => {
      el.removeEventListener("dragover", handleDragOver);
      el.removeEventListener("dragleave", handleDragLeave);
      el.removeEventListener("drop", handleDrop);
    };
  }, [editor, getPos]);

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
        <>
          <button
            type="button"
            title={copiedImage ? "Copied image" : "Copy image"}
            disabled={isLoadingAsset || !resolvedSrc}
            onClick={() => {
              if (!rawSrc) return;
              void copyImageToClipboard({
                src: rawSrc,
                syllabusId: syllabusIdRef.current,
                imgElement: imgRef.current,
                width: node.attrs.width,
                textAlign: node.attrs.textAlign,
                alt: node.attrs.alt,
                title: node.attrs.title,
              }).then((ok) => {
                if (ok) {
                  setCopiedImage(true);
                  setTimeout(() => setCopiedImage(false), 1600);
                }
              });
            }}
            className="p-1 rounded-md text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer disabled:opacity-40"
          >
            {copiedImage ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            title="Crop image (or double-click)"
            disabled={isLoadingAsset || !resolvedSrc}
            onClick={() => setIsCropping(true)}
            className="p-1 rounded-md text-foreground-subtle hover:text-foreground hover:bg-subtle transition-colors cursor-pointer disabled:opacity-40"
          >
            <Crop className="w-3.5 h-3.5" />
          </button>
        </>
      }
    >
      {({ isResizing, isHovered }) => (
        <div ref={dropTargetRef} className="relative w-full">
          {sideDropZone === "left" && (
            <div
              className="pointer-events-none absolute -left-2 top-1 bottom-1 w-1 rounded-full bg-accent z-30"
              aria-hidden="true"
            />
          )}
          {sideDropZone === "right" && (
            <div
              className="pointer-events-none absolute -right-2 top-1 bottom-1 w-1 rounded-full bg-accent z-30"
              aria-hidden="true"
            />
          )}

          {isLoadingAsset ? (
            <div className="w-full min-h-[120px] rounded-xl border border-border bg-subtle flex items-center justify-center text-xs text-muted-foreground">
              Loading image...
            </div>
          ) : (
            <img
              ref={imgRef}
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
        </div>
      )}
    </ResizableMediaFrame>
  );
};
