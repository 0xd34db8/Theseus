import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { lowlight } from "../lowlight";
import { CodeBlockComponent } from "../CodeBlockComponent";
import { computeCodeEnterEdit, findMatchingBracket } from "@/lib/codeBrackets";
import {
  createCodeHistory,
  pushCodeHistory,
  undoCodeHistory,
  redoCodeHistory,
  type CodeHistoryStack,
} from "@/lib/codeHistory";

const codeBracketMatchKey = new PluginKey("codeBracketMatch");
const codeClipboardKey = new PluginKey("codeBlockPlainCopy");
const codeBlockHistoryKey = new PluginKey<Map<number, CodeHistoryStack>>(
  "codeBlockHistory",
);

/**
 * Custom CodeBlock extension with Lowlight syntax highlighting, scoped Ctrl+A,
 * per-block Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z undo/redo, smart Enter indentation,
 * plain-text copy/cut (without Markdown fences), and matching bracket highlights.
 */
export const CustomCodeBlock = CodeBlockLowlight.extend({
  priority: 150,
  addKeyboardShortcuts() {
    const parentShortcuts = this.parent?.() || {};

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

    const stepCodeBlockHistory = (direction: "undo" | "redo") => {
      const { state, view } = this.editor;
      const { $from, $to } = state.selection;
      if ($from.parent.type.name !== this.name || $from.parent !== $to.parent) {
        return false;
      }
      const blockPos = $from.before();
      const blockStart = $from.start();
      const blockEnd = $from.end();
      const historyMap = codeBlockHistoryKey.getState(state);
      const stack = historyMap?.get(blockPos);
      if (!stack) {
        return true;
      }
      const stepped =
        direction === "undo"
          ? undoCodeHistory(stack)
          : redoCodeHistory(stack);
      if (!stepped.entry) {
        return true;
      }
      const { text, selStart, selEnd } = stepped.entry;
      const tr = state.tr.insertText(text, blockStart, blockEnd);
      const nextFrom = Math.min(
        tr.doc.content.size,
        blockStart + Math.max(0, Math.min(selStart, text.length)),
      );
      const nextTo = Math.min(
        tr.doc.content.size,
        blockStart + Math.max(0, Math.min(selEnd, text.length)),
      );
      tr.setSelection(TextSelection.create(tr.doc, nextFrom, nextTo));
      tr.setMeta(codeBlockHistoryKey, {
        type: "set",
        pos: blockPos,
        stack: stepped.history,
      });
      tr.setMeta("addToHistory", false);
      view.dispatch(tr.scrollIntoView());
      return true;
    };

    return {
      ...parentShortcuts,
      "Mod-a": selectCodeBlockContents,
      "Mod-A": selectCodeBlockContents,
      "Mod-z": () => stepCodeBlockHistory("undo"),
      "Mod-Z": () => stepCodeBlockHistory("undo"),
      "Mod-y": () => stepCodeBlockHistory("redo"),
      "Mod-Y": () => stepCodeBlockHistory("redo"),
      "Mod-Shift-z": () => stepCodeBlockHistory("redo"),
      "Mod-Shift-Z": () => stepCodeBlockHistory("redo"),
      Enter: (props) => {
        if (parentShortcuts.Enter?.(props)) {
          return true;
        }
        const { state, view } = props.editor;
        const { $from, $to } = state.selection;
        if ($from.parent.type.name !== this.name || $from.parent !== $to.parent) {
          return false;
        }
        const edit = computeCodeEnterEdit(
          $from.parent.textContent,
          $from.parentOffset,
          $to.parentOffset,
        );
        const tr = state.tr.insertText(edit.insert, $from.pos, $to.pos);
        const nextPos = Math.min(
          tr.doc.content.size,
          $from.pos + edit.cursorOffset,
        );
        tr.setSelection(TextSelection.create(tr.doc, nextPos));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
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

    const plainCopyPlugin = new Plugin({
      key: codeClipboardKey,
      props: {
        handleDOMEvents: {
          copy: (view, event) => {
            const { selection } = view.state;
            if (selection.empty) return false;
            const { $from, $to } = selection;
            if (
              $from.parent.type.name !== this.name ||
              $from.parent !== $to.parent
            ) {
              return false;
            }
            const selectedText = view.state.doc.textBetween(
              selection.from,
              selection.to,
              "\n",
            );
            event.clipboardData?.setData("text/plain", selectedText);
            event.preventDefault();
            return true;
          },
          cut: (view, event) => {
            const { selection } = view.state;
            if (selection.empty) return false;
            const { $from, $to } = selection;
            if (
              $from.parent.type.name !== this.name ||
              $from.parent !== $to.parent
            ) {
              return false;
            }
            const selectedText = view.state.doc.textBetween(
              selection.from,
              selection.to,
              "\n",
            );
            event.clipboardData?.setData("text/plain", selectedText);
            event.preventDefault();
            if (view.editable) {
              view.dispatch(view.state.tr.deleteSelection());
            }
            return true;
          },
        },
        clipboardTextSerializer: (slice) => {
          if (
            slice.content.childCount === 1 &&
            slice.content.firstChild?.type.name === this.name
          ) {
            return slice.content.firstChild.textContent;
          }
          // Returning null/undefined delegates to subsequent plugins (tiptap-markdown);
          // prosemirror-view types the prop strictly as returning string.
          return undefined as unknown as string;
        },
      },
    });

    const codeBlockHistoryPlugin = new Plugin<Map<number, CodeHistoryStack>>({
      key: codeBlockHistoryKey,
      state: {
        init: (_config, state) => {
          const map = new Map<number, CodeHistoryStack>();
          state.doc.descendants((node, pos) => {
            if (node.type.name === this.name) {
              map.set(pos, createCodeHistory(node.textContent, 0, 0));
              return false;
            }
            return true;
          });
          return map;
        },
        apply: (tr, prev, oldState, newState) => {
          const meta = tr.getMeta(codeBlockHistoryKey) as
            | { type: "set"; pos: number; stack: CodeHistoryStack }
            | undefined;

          if (!tr.docChanged && !meta) {
            return prev;
          }

          const next = new Map<number, CodeHistoryStack>();
          prev.forEach((stack, pos) => {
            const mapped = tr.mapping.mapResult(pos);
            if (!mapped.deleted) {
              next.set(mapped.pos, stack);
            }
          });

          if (meta?.type === "set") {
            next.set(meta.pos, meta.stack);
            return next;
          }

          newState.doc.descendants((node, pos) => {
            if (node.type.name !== this.name) {
              return true;
            }
            const prevPosResult = tr.mapping.invert().mapResult(pos);
            const oldNode = !prevPosResult.deleted
              ? oldState.doc.nodeAt(prevPosResult.pos)
              : null;
            const currentText = node.textContent;
            const prevText =
              oldNode && oldNode.type.name === this.name
                ? oldNode.textContent
                : null;
            const existingStack = next.get(pos);

            if (prevText !== null && prevText !== currentText) {
              const oldOffsetBase = prevPosResult.pos + 1;
              const baseStack =
                existingStack ??
                createCodeHistory(
                  prevText,
                  Math.max(
                    0,
                    Math.min(
                      prevText.length,
                      oldState.selection.from - oldOffsetBase,
                    ),
                  ),
                  Math.max(
                    0,
                    Math.min(
                      prevText.length,
                      oldState.selection.to - oldOffsetBase,
                    ),
                  ),
                );
              const newOffsetBase = pos + 1;
              const relStart = Math.max(
                0,
                Math.min(
                  currentText.length,
                  newState.selection.from - newOffsetBase,
                ),
              );
              const relEnd = Math.max(
                0,
                Math.min(
                  currentText.length,
                  newState.selection.to - newOffsetBase,
                ),
              );
              const forceNew =
                Math.abs(currentText.length - prevText.length) > 1 ||
                (currentText.match(/\n/g)?.length ?? 0) !==
                  (prevText.match(/\n/g)?.length ?? 0);
              next.set(
                pos,
                pushCodeHistory(baseStack, currentText, relStart, relEnd, {
                  forceNew,
                }),
              );
            } else if (!existingStack) {
              next.set(pos, createCodeHistory(currentText, 0, 0));
            }
            return false;
          });

          return next;
        },
      },
    });

    return [
      ...(this.parent?.() || []),
      bracketMatchPlugin,
      plainCopyPlugin,
      codeBlockHistoryPlugin,
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockComponent);
  },
}).configure({
  lowlight,
  HTMLAttributes: {
    spellcheck: "false",
  },
});
