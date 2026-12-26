import {
  Node as TiptapNode,
  mergeAttributes,
  getHTMLFromFragment,
} from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { serializeBraceGroupHtml } from "@/lib/markdownHtml";
import { BraceGroupNodeView } from "../BraceGroupNode";

const LIST_NODE_TYPES = new Set(["bulletList", "orderedList", "taskList"]);
const LIST_ITEM_TYPES = new Set(["listItem", "taskItem"]);
const braceLabelPlaceholderKey = new PluginKey("braceLabelPlaceholder");

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    braceGroup: {
      wrapInBraceGroup: () => ReturnType;
      unwrapBraceGroup: (pos?: number) => ReturnType;
    };
  }
}

/**
 * Unwraps a `braceGroup` node at `pos` back into its left-side content blocks,
 * appending the label as a trailing paragraph when it contains non-empty content.
 */
function buildUnwrapBraceGroupTransaction(state: any, pos: number) {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== "braceGroup") return null;

  const contentNode = node.firstChild;
  const labelNode = node.lastChild;
  const replacements: any[] = [];

  if (contentNode) {
    contentNode.forEach((child: any) => {
      replacements.push(child);
    });
  }

  if (
    labelNode &&
    labelNode.type.name === "braceGroupLabel" &&
    labelNode.content.size > 0 &&
    state.schema.nodes.paragraph
  ) {
    replacements.push(
      state.schema.nodes.paragraph.create(null, labelNode.content),
    );
  }

  const tr = state.tr;
  if (replacements.length > 0) {
    tr.replaceWith(pos, pos + node.nodeSize, Fragment.from(replacements));
    const cursorPos = Math.min(
      tr.doc.content.size,
      Math.max(0, pos + 1),
    );
    tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos), 1));
  } else {
    tr.delete(pos, pos + node.nodeSize);
  }
  return tr;
}

/**
 * Finds the containing `braceGroup` position around the current selection, or `null`.
 */
function findEnclosingBraceGroupPos($pos: any): number | null {
  for (let d = $pos.depth; d >= 1; d--) {
    if ($pos.node(d).type.name === "braceGroup") {
      return $pos.before(d);
    }
  }
  return null;
}

/**
 * Left side of a `braceGroup` holding one or more block nodes (lists, paragraphs, headings, etc.).
 */
export const BraceGroupContent = TiptapNode.create({
  name: "braceGroupContent",
  content: "block+",
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="braceGroupContent"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "braceGroupContent",
        class: "theseus-brace-content",
      }),
      0,
    ];
  },
});

/**
 * Right side of a `braceGroup` holding an inline annotation/label vertically centered beside `}`.
 */
export const BraceGroupLabel = TiptapNode.create({
  name: "braceGroupLabel",
  content: "inline*",
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="braceGroupLabel"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "braceGroupLabel",
        class: "theseus-brace-label",
      }),
      0,
    ];
  },

  addKeyboardShortcuts() {
    const exitToParagraphAfter = (
      deleteTrailingBreakPos?: number,
    ): boolean => {
      const { state, view } = this.editor;
      const { $from } = state.selection;
      const braceGroupPos = findEnclosingBraceGroupPos($from);
      if (braceGroupPos === null) return false;
      const braceGroupNode = state.doc.nodeAt(braceGroupPos);
      if (!braceGroupNode || !state.schema.nodes.paragraph) return false;

      const tr = state.tr;
      let afterPos = braceGroupPos + braceGroupNode.nodeSize;
      if (typeof deleteTrailingBreakPos === "number") {
        tr.delete(deleteTrailingBreakPos, deleteTrailingBreakPos + 1);
        afterPos -= 1;
      }
      const paragraph = state.schema.nodes.paragraph.create();
      tr.insert(afterPos, paragraph);
      tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
      view.dispatch(tr.scrollIntoView());
      return true;
    };

    return {
      "Mod-Enter": () => {
        const { $from } = this.editor.state.selection;
        if ($from.parent.type.name !== this.name) return false;
        return exitToParagraphAfter();
      },
      Enter: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if ($from.parent.type.name !== this.name) return false;

        // Exit immediately if label is empty, or on double-Enter at the end
        if ($from.parent.content.size === 0) {
          return exitToParagraphAfter();
        }
        const hardBreakType = state.schema.nodes.hardBreak;
        if (
          empty &&
          hardBreakType &&
          $from.nodeBefore?.type === hardBreakType &&
          !$from.nodeAfter
        ) {
          return exitToParagraphAfter($from.pos - 1);
        }

        if (!hardBreakType) {
          return exitToParagraphAfter();
        }

        const tr = state.tr.replaceSelectionWith(hardBreakType.create());
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      Backspace: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (
          !empty ||
          $from.parent.type.name !== this.name ||
          $from.parentOffset !== 0 ||
          $from.parent.content.size > 0
        ) {
          return false;
        }
        const braceGroupPos = findEnclosingBraceGroupPos($from);
        if (braceGroupPos === null) return false;
        const tr = buildUnwrapBraceGroupTransaction(state, braceGroupPos);
        if (!tr) return false;
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: braceLabelPlaceholderKey,
        props: {
          decorations: (state) => {
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name === this.name && node.content.size === 0) {
                decos.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    "data-placeholder": "Label...",
                    class: "is-brace-label-empty",
                  }),
                );
                return false;
              }
              return true;
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/**
 * Block container grouping one or more lines or list items on the left of a tall `}`
 * with an editable annotation label on the right.
 */
export const BraceGroup = TiptapNode.create({
  name: "braceGroup",
  group: "block",
  content: "braceGroupContent braceGroupLabel",
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="braceGroup"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "braceGroup",
        class: "theseus-brace-group",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BraceGroupNodeView);
  },

  addCommands() {
    return {
      wrapInBraceGroup:
        () =>
        ({ state, dispatch }) => {
          const { schema, selection } = state;
          const braceGroupType = schema.nodes.braceGroup;
          const contentType = schema.nodes.braceGroupContent;
          const labelType = schema.nodes.braceGroupLabel;
          if (!braceGroupType || !contentType || !labelType) return false;

          const { from, to, $from, $to } = selection;

          // Disallow nesting inside an existing braceGroup or wrapping inside a codeBlock
          if (
            findEnclosingBraceGroupPos($from) !== null ||
            findEnclosingBraceGroupPos($to) !== null ||
            $from.parent.type.spec.code ||
            $to.parent.type.spec.code
          ) {
            return false;
          }

          // Case 1: Selection spans item(s) within the same list -> split list cleanly around selected items
          let fromItemDepth = -1;
          for (let d = $from.depth; d >= 2; d--) {
            if (LIST_ITEM_TYPES.has($from.node(d).type.name)) {
              fromItemDepth = d;
              break;
            }
          }
          let toItemDepth = -1;
          for (let d = $to.depth; d >= 2; d--) {
            if (LIST_ITEM_TYPES.has($to.node(d).type.name)) {
              toItemDepth = d;
              break;
            }
          }

          if (
            fromItemDepth > 1 &&
            fromItemDepth === toItemDepth &&
            LIST_NODE_TYPES.has($from.node(fromItemDepth - 1).type.name) &&
            $from.before(fromItemDepth - 1) === $to.before(toItemDepth - 1)
          ) {
            const listDepth = fromItemDepth - 1;
            const parentList = $from.node(listDepth);
            const parentListPos = $from.before(listDepth);
            const startIdx = $from.index(listDepth);
            let endIdx = $to.index(listDepth);
            if (
              endIdx > startIdx &&
              to > from &&
              $to.parentOffset === 0 &&
              $to.depth > fromItemDepth
            ) {
              // Avoid capturing a trailing item when selection ended exactly at its boundary
              const prevChildEnd =
                parentListPos +
                1 +
                Array.from({ length: endIdx }, (_, i) =>
                  parentList.child(i).nodeSize,
                ).reduce((a, b) => a + b, 0);
              if (to <= prevChildEnd + 2) {
                endIdx -= 1;
              }
            }

            const beforeItems: any[] = [];
            const selectedItems: any[] = [];
            const afterItems: any[] = [];
            for (let i = 0; i < parentList.childCount; i++) {
              const child = parentList.child(i);
              if (i < startIdx) beforeItems.push(child);
              else if (i <= endIdx) selectedItems.push(child);
              else afterItems.push(child);
            }

            if (selectedItems.length === 0) return false;

            const replacements: any[] = [];
            let beforeSize = 0;
            if (beforeItems.length > 0) {
              const beforeList = parentList.copy(Fragment.from(beforeItems));
              replacements.push(beforeList);
              beforeSize = beforeList.nodeSize;
            }

            const selectedList = parentList.copy(Fragment.from(selectedItems));
            const contentNode = contentType.create(null, selectedList);
            const labelNode = labelType.create();
            const braceNode = braceGroupType.create(null, [
              contentNode,
              labelNode,
            ]);
            replacements.push(braceNode);

            if (afterItems.length > 0) {
              replacements.push(parentList.copy(Fragment.from(afterItems)));
            }

            if (dispatch) {
              const tr = state.tr.replaceWith(
                parentListPos,
                parentListPos + parentList.nodeSize,
                Fragment.from(replacements),
              );
              const labelCursorPos =
                parentListPos + beforeSize + 1 + contentNode.nodeSize + 1;
              tr.setSelection(
                TextSelection.create(
                  tr.doc,
                  Math.min(tr.doc.content.size, labelCursorPos),
                ),
              );
              dispatch(tr.scrollIntoView());
            }
            return true;
          }

          // Case 2: General block selection at the top level (or shared block parent)
          const sharedDepth = Math.min($from.depth, $to.depth);
          let containerDepth = 0;
          for (let d = sharedDepth; d >= 0; d--) {
            if (
              d === 0 ||
              $from.before(d) === $to.before(d)
            ) {
              const containerType = $from.node(d).type;
              if (containerType.name === "doc" || containerType.name === "blockquote") {
                containerDepth = d;
                break;
              }
            }
          }

          const container = $from.node(containerDepth);
          const containerStart =
            containerDepth === 0 ? 0 : $from.start(containerDepth);
          const startIdx = $from.index(containerDepth);
          let endIdx = $to.index(containerDepth);

          // Avoid capturing an unselected trailing block if selection ends at offset 0 of it
          if (endIdx > startIdx && to > from && $to.parentOffset === 0) {
            endIdx -= 1;
          }

          const selectedBlocks: any[] = [];
          let rangeStart = containerStart;
          let rangeEnd = containerStart;
          let offset = containerStart;

          for (let i = 0; i < container.childCount; i++) {
            const child = container.child(i);
            if (i === startIdx) rangeStart = offset;
            if (i >= startIdx && i <= endIdx) {
              if (child.type.name === "braceGroup") return false;
              selectedBlocks.push(child);
              rangeEnd = offset + child.nodeSize;
            }
            offset += child.nodeSize;
          }

          if (selectedBlocks.length === 0 || rangeEnd <= rangeStart) {
            return false;
          }

          const contentNode = contentType.create(
            null,
            Fragment.from(selectedBlocks),
          );
          const labelNode = labelType.create();
          const braceNode = braceGroupType.create(null, [
            contentNode,
            labelNode,
          ]);

          if (dispatch) {
            const tr = state.tr.replaceWith(rangeStart, rangeEnd, braceNode);
            const labelCursorPos = rangeStart + 1 + contentNode.nodeSize + 1;
            tr.setSelection(
              TextSelection.create(
                tr.doc,
                Math.min(tr.doc.content.size, labelCursorPos),
              ),
            );
            dispatch(tr.scrollIntoView());
          }
          return true;
        },

      unwrapBraceGroup:
        (pos?: number) =>
        ({ state, dispatch }) => {
          const targetPos =
            typeof pos === "number"
              ? pos
              : findEnclosingBraceGroupPos(state.selection.$from);
          if (targetPos === null) return false;
          const tr = buildUnwrapBraceGroupTransaction(state, targetPos);
          if (!tr) return false;
          if (dispatch) {
            dispatch(tr.scrollIntoView());
          }
          return true;
        },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const html = getHTMLFromFragment(
            Fragment.from(node),
            node.type.schema,
          );
          state.write(serializeBraceGroupHtml(html));
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});
