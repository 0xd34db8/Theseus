import Image from "@tiptap/extension-image";
import { Node as TiptapNode, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { ResizableImage } from "../ResizableImage";
import { isAssetUri } from "@/lib/assets";

function escapeHtmlAttr(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatImageHtmlTag(node: any): string {
  const widthAttr = node.attrs.width
    ? ` width="${escapeHtmlAttr(node.attrs.width)}"`
    : "";
  const alignAttr =
    node.attrs.textAlign && node.attrs.textAlign !== "left"
      ? ` data-align="${escapeHtmlAttr(node.attrs.textAlign)}"`
      : "";
  const titleAttr = node.attrs.title
    ? ` title="${escapeHtmlAttr(node.attrs.title)}"`
    : "";
  return `<img src="${escapeHtmlAttr(node.attrs.src)}" alt="${escapeHtmlAttr(
    node.attrs.alt || "",
  )}"${widthAttr}${alignAttr}${titleAttr} />`;
}

/**
 * Serializes a TipTap image node to Markdown or attribute-preserving HTML.
 */
export function formatImageMarkdown(state: any, node: any): string {
  const hasCustomAttrs =
    node.attrs.width ||
    (node.attrs.textAlign && node.attrs.textAlign !== "left");
  if (hasCustomAttrs) {
    return formatImageHtmlTag(node);
  }
  const safeSrc = String(node.attrs.src || "")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
  const safeTitle = node.attrs.title
    ? ` "${String(node.attrs.title).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
    : "";
  return `![${state.esc(node.attrs.alt || "")}](${safeSrc}${safeTitle})`;
}

/**
 * Custom TipTap Image extension with width & alignment serialization to Markdown.
 */
export const CustomImage = Image.extend({
  parseHTML() {
    return [
      {
        tag: "img[data-asset-src]",
      },
      {
        tag: this.options.allowBase64
          ? "img[src]"
          : 'img[src]:not([src^="data:"])',
      },
    ];
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-asset-src") || element.getAttribute("src"),
        renderHTML: (attributes) => {
          if (!attributes.src) return {};
          if (isAssetUri(attributes.src)) {
            return { "data-asset-src": attributes.src };
          }
          return { src: attributes.src };
        },
      },
      width: {
        default: null,
        parseHTML: (element) => {
          const width = element.getAttribute("width") || element.style.width;
          if (!width) return null;
          const parsed = parseInt(width, 10);
          return isNaN(parsed) ? width : parsed;
        },
        renderHTML: (attributes) => {
          if (!attributes.width) return {};
          return { width: attributes.width };
        },
      },
      textAlign: {
        default: "left",
        parseHTML: (element) =>
          element.getAttribute("data-align") ||
          element.style.textAlign ||
          "left",
        renderHTML: (attributes) => {
          if (!attributes.textAlign || attributes.textAlign === "left") {
            return {};
          }
          return {
            "data-align": attributes.textAlign,
            style: `text-align: ${attributes.textAlign}`,
          };
        },
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ResizableImage);
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          state.write(formatImageMarkdown(state, node));
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

const imageRowNormalizeKey = new PluginKey("imageRowNormalize");

/**
 * Block container node rendering multiple images side-by-side (Notion-style column row).
 * Automatically unwraps to a standalone image when reduced to a single child.
 */
export const ImageRow = TiptapNode.create({
  name: "imageRow",
  group: "block",
  content: "image+",
  defining: false,
  isolating: false,

  parseHTML() {
    return [{ tag: 'div[data-type="imageRow"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "imageRow",
        class: "theseus-image-row",
      }),
      0,
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const imagesHtml: string[] = [];
          node.forEach((child: any) => {
            if (child.type.name === "image") {
              imagesHtml.push(formatImageHtmlTag(child));
            }
          });
          state.write(`<div data-type="imageRow">${imagesHtml.join("")}</div>`);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: imageRowNormalizeKey,
        appendTransaction(_transactions, _oldState, newState) {
          const targets: Array<{ pos: number; node: any }> = [];
          newState.doc.descendants((node, pos) => {
            if (node.type.name === "imageRow") {
              if (node.childCount <= 1) {
                targets.push({ pos, node });
              }
              return false;
            }
            return true;
          });

          if (targets.length === 0) return null;

          const tr = newState.tr;
          for (let i = targets.length - 1; i >= 0; i--) {
            const { pos, node } = targets[i];
            if (node.childCount === 1 && node.firstChild) {
              tr.replaceWith(pos, pos + node.nodeSize, node.firstChild);
            } else if (node.childCount === 0) {
              tr.delete(pos, pos + node.nodeSize);
            }
          }
          return tr;
        },
      }),
    ];
  },
});
