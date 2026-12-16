import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import { getHTMLFromFragment } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";

const MAX_INDENT_LEVEL = 8;
export const INDENTABLE_BLOCK_TYPES = new Set(["paragraph", "heading"]);

function parseIndentAttr(element: HTMLElement): number {
  const raw = element.getAttribute("data-indent");
  if (!raw) return 0;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed) || parsed <= 0) return 0;
  return Math.min(parsed, MAX_INDENT_LEVEL);
}

/**
 * Adjusts block-level indent attributes on paragraphs and headings within the current selection.
 */
export function indentOrOutdentBlocks(editor: any, delta: 1 | -1): boolean {
  const { state, view } = editor;
  const { from, to } = state.selection;
  const targets: Array<{ pos: number; node: any; nextIndent: number }> = [];

  state.doc.nodesBetween(from, to, (node: any, pos: number) => {
    if (INDENTABLE_BLOCK_TYPES.has(node.type.name)) {
      const current = Number(node.attrs?.indent) || 0;
      const nextIndent = Math.max(0, Math.min(MAX_INDENT_LEVEL, current + delta));
      if (nextIndent !== current) {
        targets.push({ pos, node, nextIndent });
      }
      return false;
    }
    return true;
  });

  if (targets.length === 0) return false;

  const tr = state.tr;
  for (const { pos, node, nextIndent } of targets) {
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      indent: nextIndent,
    });
  }
  view.dispatch(tr);
  return true;
}

/**
 * Custom Paragraph extension preserving non-default textAlign and indent via HTML serialization.
 */
export const CustomParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: {
        default: 0,
        parseHTML: (element) => parseIndentAttr(element),
        renderHTML: (attributes) => {
          const level = Number(attributes.indent) || 0;
          if (level <= 0) return {};
          return { "data-indent": String(Math.min(level, MAX_INDENT_LEVEL)) };
        },
      },
    };
  },
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (
          empty &&
          $from.parentOffset === 0 &&
          $from.parent.type.name === this.name &&
          (Number($from.parent.attrs?.indent) || 0) > 0
        ) {
          return indentOrOutdentBlocks(this.editor, -1);
        }
        return false;
      },
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any, parent: any) {
          const align = node.attrs?.textAlign;
          const indent = Number(node.attrs?.indent) || 0;
          if ((align && align !== "left") || indent > 0) {
            const html = getHTMLFromFragment(
              Fragment.from(node),
              node.type.schema,
            );
            state.write(html);
            state.closeBlock(node);
            return;
          }
          if (node.childCount === 0) {
            const isDocOrFragment =
              parent instanceof Fragment || parent?.type?.name === "doc";
            const siblingCount =
              parent instanceof Fragment
                ? parent.childCount
                : (parent?.childCount ?? 1);
            if (isDocOrFragment && siblingCount > 1) {
              state.write("<p></p>");
              state.closeBlock(node);
              return;
            }
          }
          state.renderInline(node);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

/**
 * Custom Heading extension preserving non-default textAlign and indent via HTML serialization.
 */
export const CustomHeading = Heading.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: {
        default: 0,
        parseHTML: (element) => parseIndentAttr(element),
        renderHTML: (attributes) => {
          const level = Number(attributes.indent) || 0;
          if (level <= 0) return {};
          return { "data-indent": String(Math.min(level, MAX_INDENT_LEVEL)) };
        },
      },
    };
  },
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (
          empty &&
          $from.parentOffset === 0 &&
          $from.parent.type.name === this.name &&
          (Number($from.parent.attrs?.indent) || 0) > 0
        ) {
          return indentOrOutdentBlocks(this.editor, -1);
        }
        return false;
      },
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const align = node.attrs?.textAlign;
          const indent = Number(node.attrs?.indent) || 0;
          if ((align && align !== "left") || indent > 0) {
            const html = getHTMLFromFragment(
              Fragment.from(node),
              node.type.schema,
            );
            state.write(html);
            state.closeBlock(node);
            return;
          }
          state.write(state.repeat("#", node.attrs.level) + " ");
          state.renderInline(node);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});
