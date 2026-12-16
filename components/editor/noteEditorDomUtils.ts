import type { EditorView } from "@tiptap/pm/view";
import { NodeSelection } from "@tiptap/pm/state";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { dropPoint } from "@tiptap/pm/transform";
import { ingestImageForSyllabus } from "@/lib/assets";
import {
  DEFAULT_PASTED_IMAGE_ALIGN,
  DEFAULT_PASTED_IMAGE_SIZE,
  resolveMediaWidthFromSize,
} from "./mediaSizePresets";

/**
 * Returns the selected image node and document position if the current
 * selection covers exactly one image with no non-whitespace text.
 */
export function getSingleSelectedImage(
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

/**
 * Resolves the underlying HTMLImageElement rendered for a selected image node.
 */
export function extractSelectedImageElement(
  view: EditorView,
  pos: number,
): HTMLImageElement | null {
  const nodeDom = view.nodeDOM(pos) as HTMLElement | null;
  return nodeDom instanceof HTMLImageElement
    ? nodeDom
    : (nodeDom?.querySelector("img") ?? null);
}

/**
 * Computes the default width (in px) for newly inserted or embedded images.
 */
export function resolveDefaultImageWidth(
  dom: HTMLElement | null | undefined,
): number | null {
  const parentEl = dom?.closest(".ProseMirror") || dom;
  const maxW = parentEl?.clientWidth || 700;
  return resolveMediaWidthFromSize(DEFAULT_PASTED_IMAGE_SIZE, maxW, 80).width;
}

/**
 * Compresses, stores as a syllabus asset, and inserts an image file into the editor.
 */
export async function insertImageFile(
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
    const defaultWidth = resolveDefaultImageWidth(view.dom);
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

/**
 * Checks whether a pasted string points directly to an image resource.
 */
export function isDirectImageUrl(text: string): boolean {
  return /^https?:\/\/.+\.(png|jpe?g|gif|webp|svg|bmp|avif)(\?.*)?$/i.test(
    text,
  );
}

/**
 * Returns true only when the editor document is a single empty, unindented,
 * left-aligned paragraph (not empty code blocks, headings, lists, media, etc.).
 */
export function isPristineEmptyDoc(
  editor: { isDestroyed?: boolean; state?: { doc?: PMNode } } | null,
): boolean {
  if (!editor || editor.isDestroyed || !editor.state?.doc) {
    return false;
  }
  const { doc } = editor.state;
  if (doc.childCount !== 1) return false;

  const firstChild = doc.firstChild;
  if (!firstChild || firstChild.type.name !== "paragraph") return false;
  if (firstChild.content.size !== 0) return false;
  if ((Number(firstChild.attrs?.indent) || 0) !== 0) return false;

  const align = firstChild.attrs?.textAlign;
  if (align && align !== "left") return false;

  return true;
}
