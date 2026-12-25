import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { lowlight } from "../lowlight";
import { CodeBlockComponent } from "../CodeBlockComponent";
import { computeCodeEnterEdit, findMatchingBracket } from "@/lib/codeBrackets";

const codeBracketMatchKey = new PluginKey("codeBracketMatch");
const codeClipboardKey = new PluginKey("codeBlockPlainCopy");

/**
 * Custom CodeBlock extension with Lowlight syntax highlighting, scoped Ctrl+A,
 * smart Enter indentation, plain-text copy/cut (without Markdown fences),
 * and VS Code-style matching bracket highlight decorations.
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

    return {
      ...parentShortcuts,
      "Mod-a": selectCodeBlockContents,
      "Mod-A": selectCodeBlockContents,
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

    return [...(this.parent?.() || []), bracketMatchPlugin, plainCopyPlugin];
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
