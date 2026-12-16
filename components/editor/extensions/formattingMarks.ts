import Image from "@tiptap/extension-image";
import Underline from "@tiptap/extension-underline";
import Highlight from "@tiptap/extension-highlight";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import { Table } from "@tiptap/extension-table";
import {
  Extension,
  Mark,
  Node as TiptapNode,
  getHTMLFromFragment,
  mergeAttributes,
} from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { ResizableImage } from "../ResizableImage";
import { lowlight } from "../lowlight";
import { CodeBlockComponent } from "../CodeBlockComponent";
import { isAssetUri } from "@/lib/assets";
import { findMatchingBracket, moveLinesInText } from "@/lib/codeBrackets";
import {
  SectionCollapsePluginKey,
  computeTopLevelBlocks,
  getSectionRange,
} from "./sectionCollapse";

const MAX_INDENT_LEVEL = 8;

function parseIndentAttr(element: HTMLElement): number {
  const raw = element.getAttribute("data-indent");
  if (!raw) return 0;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed) || parsed <= 0) return 0;
  return Math.min(parsed, MAX_INDENT_LEVEL);
}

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

function formatImageMarkdown(state: any, node: any): string {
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

function getChildNodes(node: any): any[] {
  const children: any[] = [];
  node?.forEach?.((child: any) => children.push(child));
  return children;
}

function hasCellSpan(cell: any): boolean {
  return (cell?.attrs?.colspan ?? 1) > 1 || (cell?.attrs?.rowspan ?? 1) > 1;
}

function isMarkdownSerializableCell(cell: any): boolean {
  if (hasCellSpan(cell) || cell.childCount !== 1) {
    return false;
  }
  const child = cell.firstChild;
  if (!child) return false;
  if (child.type.name === "paragraph") {
    const align = child.attrs?.textAlign;
    const indent = Number(child.attrs?.indent) || 0;
    if ((align && align !== "left") || indent > 0) {
      return false;
    }
    return true;
  }
  if (child.type.name === "image") {
    const src = String(child.attrs?.src || "");
    const alt = String(child.attrs?.alt || "");
    const title = String(child.attrs?.title || "");
    // Fall back to HTML table if image metadata contains pipe/newline that would break GFM pipe rows
    if (/[|\r\n]/.test(src) || /[|\r\n]/.test(alt) || /[|\r\n]/.test(title)) {
      return false;
    }
    return true;
  }
  return false;
}

function isMarkdownSerializableTable(node: any): boolean {
  const rows = getChildNodes(node);
  if (rows.length === 0) return false;
  const firstRow = rows[0];
  const bodyRows = rows.slice(1);

  if (
    getChildNodes(firstRow).some(
      (cell) =>
        cell.type.name !== "tableHeader" || !isMarkdownSerializableCell(cell),
    )
  ) {
    return false;
  }

  if (
    bodyRows.some((row) =>
      getChildNodes(row).some(
        (cell) =>
          cell.type.name === "tableHeader" || !isMarkdownSerializableCell(cell),
      ),
    )
  ) {
    return false;
  }

  return true;
}

function escapeUnescapedTablePipes(text: string): string {
  return text.replace(/\\.|(\|)/g, (match, pipe) => (pipe ? "\\|" : match));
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

/**
 * Custom Table extension whose Markdown serializer preserves images, atom-only cells (MathNode, FootnoteReference),
 * and falls back to HTML for multi-block or rich block cells.
 */
export const CustomTable = Table.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          if (!isMarkdownSerializableTable(node)) {
            const html = getHTMLFromFragment(
              Fragment.from(node),
              node.type.schema,
            ).replace(/\r?\n(?=\r?\n)/g, "&#10;");
            state.write(html);
            state.closeBlock(node);
            return;
          }

          state.inTable = true;
          node.forEach((row: any, _p: number, i: number) => {
            state.write("| ");
            row.forEach((col: any, _p2: number, j: number) => {
              if (j) {
                state.write(" | ");
              }
              const cellContent = col.firstChild;
              if (!cellContent) return;
              if (cellContent.type.name === "image") {
                state.write(formatImageMarkdown(state, cellContent));
              } else if (
                cellContent.textContent.trim() ||
                cellContent.childCount > 0
              ) {
                const startLen = state.out.length;
                state.renderInline(cellContent);
                const rendered = state.out.slice(startLen);
                if (rendered.includes("|")) {
                  state.out =
                    state.out.slice(0, startLen) +
                    escapeUnescapedTablePipes(rendered);
                }
              }
            });
            state.write(" |");
            state.ensureNewLine();
            if (!i) {
              const delimiterRow = Array.from({ length: row.childCount })
                .map(() => "---")
                .join(" | ");
              state.write(`| ${delimiterRow} |`);
              state.ensureNewLine();
            }
          });
          state.closeBlock(node);
          state.inTable = false;
        },
        parse: {},
      },
    };
  },
});

const codeBracketMatchKey = new PluginKey("codeBracketMatch");

/**
 * Custom CodeBlock extension with Lowlight syntax highlighting, scoped Ctrl+A,
 * and VS Code-style matching bracket highlight decorations.
 */
export const CustomCodeBlock = CodeBlockLowlight.extend({
  priority: 150,
  addKeyboardShortcuts() {
    const selectCodeBlockContents = () => {
      const { state, view } = this.editor;
      const { $from, $to } = state.selection;
      if ($from.parent.type.name === this.name && $from.parent === $to.parent) {
        const start = $from.start();
        const end = $from.end();
        view.dispatch(
          state.tr.setSelection(TextSelection.create(state.doc, start, end)),
        );
        return true;
      }
      return false;
    };

    return {
      ...this.parent?.(),
      "Mod-a": selectCodeBlockContents,
      "Mod-A": selectCodeBlockContents,
    };
  },
  addProseMirrorPlugins() {
    const bracketMatchPlugin = new Plugin({
      key: codeBracketMatchKey,
      props: {
        decorations: (state) => {
          const { selection, doc } = state;
          if (!selection.empty) return DecorationSet.empty;
          const { $from } = selection;
          if ($from.parent.type.name !== this.name) return DecorationSet.empty;

          const blockStart = $from.start();
          const text = $from.parent.textContent;
          const matched = findMatchingBracket(text, $from.parentOffset);
          if (!matched) return DecorationSet.empty;

          const [a, b] = matched;
          return DecorationSet.create(doc, [
            Decoration.inline(blockStart + a, blockStart + a + 1, {
              class: "theseus-bracket-match",
            }),
            Decoration.inline(blockStart + b, blockStart + b + 1, {
              class: "theseus-bracket-match",
            }),
          ]);
        },
      },
    });
    return [...(this.parent?.() || []), bracketMatchPlugin];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockComponent);
  },
}).configure({
  lowlight,
});

/**
 * Custom TipTap TaskList extension supporting ChatGPT/GFM checklist markup.
 */
export const CustomTaskList = TaskList.extend({
  parseHTML() {
    return [
      {
        tag: `ul[data-type="${this.name}"]`,
        priority: 70,
      },
      {
        tag: "ul.contains-task-list",
        priority: 70,
      },
      {
        tag: "ul",
        getAttrs: (element) => {
          if (
            element instanceof HTMLElement &&
            (element.classList.contains("contains-task-list") ||
              element.querySelector("li.task-list-item, input[type='checkbox']"))
          ) {
            return {};
          }
          return false;
        },
        priority: 65,
      },
    ];
  },
});

/**
 * Custom TipTap TaskItem extension extracting checkbox state across pasted HTML formats.
 */
export const CustomTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      checked: {
        default: false,
        keepOnSplit: false,
        parseHTML: (element) => {
          const dataChecked = element.getAttribute("data-checked");
          if (dataChecked === "" || dataChecked === "true") return true;
          const checkbox = element.querySelector(
            "input[type='checkbox']",
          ) as HTMLInputElement | null;
          if (checkbox) {
            return checkbox.checked || checkbox.hasAttribute("checked");
          }
          return false;
        },
        renderHTML: (attributes) => ({
          "data-checked": attributes.checked,
        }),
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: `li[data-type="${this.name}"]`,
        priority: 70,
        contentElement: (element) => element.querySelector("div") ?? element,
      },
      {
        tag: "li.task-list-item",
        priority: 70,
        contentElement: (element) => element.querySelector("div") ?? element,
      },
      {
        tag: "li",
        getAttrs: (element) => {
          if (
            element instanceof HTMLElement &&
            (element.classList.contains("task-list-item") ||
              element.querySelector("input[type='checkbox']"))
          ) {
            return {};
          }
          return false;
        },
        priority: 65,
        contentElement: (element) => element.querySelector("div") ?? element,
      },
    ];
  },
});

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

export const CustomUnderline = Underline.extend({
  addStorage() {
    return {
      markdown: {
        serialize: {
          open: "<u>",
          close: "</u>",
        },
      },
    };
  },
});

export const CustomHighlight = Highlight.extend({
  addStorage() {
    return {
      markdown: {
        serialize: {
          open: "<mark>",
          close: "</mark>",
        },
      },
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (size: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
  }
}

/**
 * Custom TipTap FontSize mark extension with HTML span style serialization.
 */
export const CustomFontSize = Mark.create({
  name: "fontSize",

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      size: {
        default: null,
        parseHTML: (element) =>
          element.style.fontSize ||
          element.getAttribute("data-font-size") ||
          null,
        renderHTML: (attributes) => {
          if (!attributes.size) return {};
          return {
            style: `font-size: ${attributes.size}`,
            "data-font-size": attributes.size,
          };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[style*='font-size']" }, { tag: "span[data-font-size]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes),
      0,
    ];
  },

  addCommands() {
    return {
      setFontSize:
        (size: string) =>
        ({ chain }) =>
          chain().setMark(this.name, { size }).run(),
      unsetFontSize:
        () =>
        ({ chain }) =>
          chain().unsetMark(this.name).run(),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize: {
          open(_state: any, mark: any) {
            return `<span style="font-size: ${mark.attrs.size}">`;
          },
          close: "</span>",
        },
        parse: {},
      },
    };
  },
});

const INDENTABLE_BLOCK_TYPES = new Set(["paragraph", "heading"]);
const INLINE_TAB_SPACES = "\u00a0\u00a0\u00a0\u00a0";
const CODE_TAB_SPACES = "  ";

function indentOrOutdentBlocks(editor: any, delta: 1 | -1): boolean {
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

function handleCodeBlockTab(editor: any, outdent: boolean): boolean {
  const { state, view } = editor;
  const { $from, $to, empty } = state.selection;
  if ($from.parent.type.name !== "codeBlock" || $from.parent !== $to.parent) {
    return false;
  }

  const blockStart = $from.start();
  const text = $from.parent.textContent;
  const relFrom = $from.parentOffset;
  const relTo = $to.parentOffset;

  if (!outdent && empty) {
    view.dispatch(state.tr.insertText(CODE_TAB_SPACES, $from.pos, $to.pos));
    return true;
  }

  const lineStart = text.lastIndexOf("\n", Math.max(0, relFrom - 1)) + 1;
  const effectiveEnd =
    relTo > relFrom && text[relTo - 1] === "\n" ? relTo - 1 : relTo;
  const nextNewline = text.indexOf("\n", effectiveEnd);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  const segment = text.slice(lineStart, lineEnd);
  const lines = segment.split("\n");

  let firstLineDelta = 0;
  let totalDelta = 0;
  const updatedLines = lines.map((line: string, idx: number) => {
    if (!outdent) {
      if (idx === 0) firstLineDelta = CODE_TAB_SPACES.length;
      totalDelta += CODE_TAB_SPACES.length;
      return CODE_TAB_SPACES + line;
    }
    let removed = 0;
    if (line.startsWith("\t")) {
      removed = 1;
    } else if (line.startsWith(CODE_TAB_SPACES)) {
      removed = CODE_TAB_SPACES.length;
    } else if (line.startsWith(" ")) {
      removed = 1;
    }
    if (idx === 0) firstLineDelta = -removed;
    totalDelta -= removed;
    return line.slice(removed);
  });

  if (totalDelta === 0) return true;

  const replacement = updatedLines.join("\n");
  const tr = state.tr.insertText(
    replacement,
    blockStart + lineStart,
    blockStart + lineEnd,
  );

  const nextFrom = Math.max(
    blockStart + lineStart,
    $from.pos + firstLineDelta,
  );
  const nextTo = Math.max(nextFrom, $to.pos + totalDelta);
  tr.setSelection(
    (state.selection.constructor as any).create(tr.doc, nextFrom, nextTo),
  );
  view.dispatch(tr);
  return true;
}

function moveSelectedLinesOrBlocks(editor: any, direction: -1 | 1): boolean {
  const { state, view } = editor;
  const { selection, doc } = state;
  const { $from, $to } = selection;

  // 1. Inside a code block: move selected line(s) within the code block
  if ($from.parent.type.name === "codeBlock" && $from.parent === $to.parent) {
    const blockStart = $from.start();
    const blockEnd = $from.end();
    const text = $from.parent.textContent;
    const moved = moveLinesInText(
      text,
      $from.parentOffset,
      $to.parentOffset,
      direction,
    );
    if (!moved) return true;

    const tr = state.tr.insertText(moved.text, blockStart, blockEnd);
    const anchor = Math.min(tr.doc.content.size, blockStart + moved.selStart);
    const head = Math.min(tr.doc.content.size, blockStart + moved.selEnd);
    tr.setSelection(TextSelection.create(tr.doc, anchor, head));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  // 2. Inside a list item / task item: swap contiguous selected items within the same parent list
  let fromListDepth = -1;
  for (let d = $from.depth; d >= 1; d--) {
    const name = $from.node(d).type.name;
    if (name === "listItem" || name === "taskItem") {
      fromListDepth = d;
      break;
    }
  }

  let toListDepth = -1;
  for (let d = $to.depth; d >= 1; d--) {
    const name = $to.node(d).type.name;
    if (name === "listItem" || name === "taskItem") {
      toListDepth = d;
      break;
    }
  }

  if (
    fromListDepth > 1 &&
    fromListDepth === toListDepth &&
    $from.before(fromListDepth - 1) === $to.before(toListDepth - 1)
  ) {
    const parentListPos = $from.before(fromListDepth - 1);
    const parentList = $from.node(fromListDepth - 1);
    if (parentList.childCount > 1) {
      const startIdx = $from.index(fromListDepth - 1);
      const endIdx = $to.index(toListDepth - 1);
      const swapIdx = direction === -1 ? startIdx - 1 : endIdx + 1;

      if (swapIdx >= 0 && swapIdx < parentList.childCount) {
        const children: Array<{ pos: number; end: number }> = [];
        let offset = parentListPos + 1;
        for (let i = 0; i < parentList.childCount; i++) {
          const child = parentList.child(i);
          children.push({ pos: offset, end: offset + child.nodeSize });
          offset += child.nodeSize;
        }

        const moveFrom = children[startIdx].pos;
        const moveTo = children[endIdx].end;
        const swapNode = children[swapIdx];
        const movingSlice = doc.slice(moveFrom, moveTo).content;
        const relAnchor = selection.anchor - moveFrom;
        const relHead = selection.head - moveFrom;

        const tr = state.tr;
        let newMoveStart = moveFrom;
        if (direction === -1) {
          tr.delete(moveFrom, moveTo);
          tr.insert(swapNode.pos, movingSlice);
          newMoveStart = swapNode.pos;
        } else {
          tr.insert(swapNode.end, movingSlice);
          tr.delete(moveFrom, moveTo);
          newMoveStart = swapNode.end - (moveTo - moveFrom);
        }

        const nextAnchor = Math.min(
          tr.doc.content.size,
          Math.max(0, newMoveStart + relAnchor),
        );
        const nextHead = Math.min(
          tr.doc.content.size,
          Math.max(0, newMoveStart + relHead),
        );
        tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead));
        view.dispatch(tr.scrollIntoView());
        return true;
      }
    }
  }

  // 3. Top-level blocks (respecting collapsed sections)
  if (doc.childCount <= 1) return true;
  const topBlocks = computeTopLevelBlocks(doc);
  const collapseState = SectionCollapsePluginKey.getState(state);
  const collapsed = collapseState?.collapsed;

  const visibleUnits: Array<{ pos: number; end: number }> = [];
  for (let i = 0; i < topBlocks.length; i++) {
    const b = topBlocks[i];
    if (b.node.type.name === "heading" && collapsed?.has(b.pos)) {
      const range = getSectionRange(topBlocks, i);
      visibleUnits.push({ pos: b.pos, end: range.endPos });
      i += range.hiddenBlocks.length;
    } else {
      visibleUnits.push({ pos: b.pos, end: b.end });
    }
  }

  if (visibleUnits.length <= 1) return true;

  const firstUnitIdx = visibleUnits.findIndex(
    (u) => selection.from >= u.pos && selection.from <= u.end,
  );
  const lastUnitIdx = visibleUnits.findIndex(
    (u) => selection.to >= u.pos && selection.to <= u.end,
  );
  if (firstUnitIdx === -1 || lastUnitIdx === -1) return false;

  const swapIdx = direction === -1 ? firstUnitIdx - 1 : lastUnitIdx + 1;
  if (swapIdx < 0 || swapIdx >= visibleUnits.length) return true;

  const moveFrom = visibleUnits[firstUnitIdx].pos;
  const moveTo = visibleUnits[lastUnitIdx].end;
  const swapUnit = visibleUnits[swapIdx];
  const movingSlice = doc.slice(moveFrom, moveTo).content;
  const relAnchor = selection.anchor - moveFrom;
  const relHead = selection.head - moveFrom;

  const tr = state.tr;
  let newMoveStart = moveFrom;
  if (direction === -1) {
    tr.delete(moveFrom, moveTo);
    tr.insert(swapUnit.pos, movingSlice);
    newMoveStart = swapUnit.pos;
  } else {
    tr.insert(swapUnit.end, movingSlice);
    tr.delete(moveFrom, moveTo);
    newMoveStart = swapUnit.end - (moveTo - moveFrom);
  }

  const nextAnchor = Math.min(
    tr.doc.content.size,
    Math.max(0, newMoveStart + relAnchor),
  );
  const nextHead = Math.min(
    tr.doc.content.size,
    Math.max(0, newMoveStart + relHead),
  );
  tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * Keyboard shortcuts for rich formatting actions, line/block moving, and Tab indentation.
 * Priority is lower than default (100) so Table and ListItem/TaskItem Tab handlers run first.
 */
export const CustomShortcuts = Extension.create({
  name: "customShortcuts",
  priority: 50,
  addKeyboardShortcuts() {
    return {
      "Alt-ArrowUp": () => moveSelectedLinesOrBlocks(this.editor, -1),
      "Alt-ArrowDown": () => moveSelectedLinesOrBlocks(this.editor, 1),
      "Mod-Shift-l": () => this.editor.commands.setTextAlign("left"),
      "Mod-Shift-L": () => this.editor.commands.setTextAlign("left"),
      "Mod-Shift-e": () => this.editor.commands.setTextAlign("center"),
      "Mod-Shift-E": () => this.editor.commands.setTextAlign("center"),
      "Mod-Shift-r": () => this.editor.commands.setTextAlign("right"),
      "Mod-Shift-R": () => this.editor.commands.setTextAlign("right"),
      "Mod-Shift-j": () => this.editor.commands.setTextAlign("justify"),
      "Mod-Shift-J": () => this.editor.commands.setTextAlign("justify"),
      "Mod-Shift-9": () => this.editor.commands.toggleTaskList(),
      Tab: () => {
        // Table and ListItem/TaskItem Tab handlers run at priority 100 before this.
        // If we reach here inside a table or list (e.g. first list item cannot sink),
        // swallow Tab so browser focus never escapes to the nearest UI control.
        if (
          this.editor.isActive("table") ||
          this.editor.isActive("listItem") ||
          this.editor.isActive("taskItem")
        ) {
          return true;
        }

        if (this.editor.isActive("codeBlock")) {
          return handleCodeBlockTab(this.editor, false);
        }

        const { selection } = this.editor.state;
        const { $from, empty } = selection;

        if (!empty || $from.parentOffset === 0) {
          indentOrOutdentBlocks(this.editor, 1);
          return true;
        }

        if (INDENTABLE_BLOCK_TYPES.has($from.parent.type.name)) {
          const { state, view } = this.editor;
          view.dispatch(
            state.tr.insertText(INLINE_TAB_SPACES, selection.from, selection.to),
          );
          return true;
        }

        return true;
      },
      "Shift-Tab": () => {
        if (
          this.editor.isActive("table") ||
          this.editor.isActive("listItem") ||
          this.editor.isActive("taskItem")
        ) {
          return true;
        }

        if (this.editor.isActive("codeBlock")) {
          return handleCodeBlockTab(this.editor, true);
        }

        if (indentOrOutdentBlocks(this.editor, -1)) {
          return true;
        }

        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (empty && INDENTABLE_BLOCK_TYPES.has($from.parent.type.name)) {
          const textBefore = $from.parent.textBetween(
            0,
            $from.parentOffset,
            undefined,
            "\ufffc",
          );
          if (textBefore.endsWith(INLINE_TAB_SPACES)) {
            view.dispatch(
              state.tr.delete($from.pos - INLINE_TAB_SPACES.length, $from.pos),
            );
            return true;
          }
        }

        return true;
      },
    };
  },
});
