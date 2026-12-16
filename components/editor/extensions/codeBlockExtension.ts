import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { lowlight } from "../lowlight";
import { CodeBlockComponent } from "../CodeBlockComponent";
import { findMatchingBracket } from "@/lib/codeBrackets";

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
  HTMLAttributes: {
    spellcheck: "false",
  },
});
