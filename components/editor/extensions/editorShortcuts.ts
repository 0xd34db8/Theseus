import { Extension, InputRule } from "@tiptap/core";
import { Mark } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { moveLinesInText, SURROUND_PAIRS } from "@/lib/codeBrackets";
import {
  SectionCollapsePluginKey,
  computeTopLevelBlocks,
  getSectionRange,
} from "./sectionCollapse";
import {
  INDENTABLE_BLOCK_TYPES,
  indentOrOutdentBlocks,
} from "./blockStructureExtensions";

const INLINE_TAB_SPACES = "\u00a0\u00a0\u00a0\u00a0";
const CODE_TAB_SPACES = "  ";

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

function createProseArrowRule(find: RegExp, replacement: string): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range }) => {
      const $from = state.doc.resolve(range.from);
      if (
        $from.parent.type.spec.code ||
        $from.parent.type.name === "codeBlock" ||
        $from.marks().some((m) => m.type.spec.code || m.type.name === "code")
      ) {
        return null;
      }
      state.tr.insertText(replacement, range.from, range.to);
    },
  });
}

const surroundSelectionKey = new PluginKey("surroundSelection");

/**
 * Keyboard shortcuts for rich formatting actions, line/block moving, selection wrapping, and Tab indentation.
 * Priority is lower than default (100) so Table and ListItem/TaskItem Tab handlers run first.
 */
export const CustomShortcuts = Extension.create({
  name: "customShortcuts",
  priority: 50,
  addProseMirrorPlugins() {
    const surroundSelectionPlugin = new Plugin({
      key: surroundSelectionKey,
      props: {
        handleKeyDown: (view, event) => {
          const isAltGraph = event.getModifierState?.("AltGraph") ?? false;
          if (
            event.isComposing ||
            view.composing ||
            !view.editable ||
            (!isAltGraph && (event.ctrlKey || event.metaKey || event.altKey))
          ) {
            return false;
          }

          const close = SURROUND_PAIRS[event.key];
          if (!close) return false;

          const { state } = view;
          const { selection } = state;
          if (!(selection instanceof TextSelection) || selection.empty) {
            return false;
          }

          const { from, to, anchor, head, $from, $to } = selection;
          if (!$from.parent.inlineContent || !$to.parent.inlineContent) {
            return false;
          }

          event.preventDefault();

          const isInCodeBlock =
            $from.parent.type.spec.code || $to.parent.type.spec.code;
          if (event.key === "`" && !isInCodeBlock && state.schema.marks.code) {
            const tr = state.tr.addMark(
              from,
              to,
              state.schema.marks.code.create(),
            );
            view.dispatch(tr.scrollIntoView());
            return true;
          }

          const open = event.key;
          let wrapMarks: readonly Mark[] = [];
          if ($from.sameParent($to)) {
            const beforeMarks = $from.nodeBefore?.marks;
            const afterMarks = $to.nodeAfter?.marks;
            if (beforeMarks && afterMarks) {
              wrapMarks = beforeMarks.filter((m) =>
                afterMarks.some((other) => other.eq(m)),
              );
            }
          }

          const { tr, schema } = state;
          tr.insert(to, schema.text(close, wrapMarks));
          tr.insert(from, schema.text(open, wrapMarks));

          const newFrom = from + open.length;
          const newTo = to + open.length;
          const isBackward = anchor > head;
          tr.setSelection(
            TextSelection.create(
              tr.doc,
              isBackward ? newTo : newFrom,
              isBackward ? newFrom : newTo,
            ),
          );
          view.dispatch(tr.scrollIntoView());
          return true;
        },
      },
    });

    return [surroundSelectionPlugin];
  },
  addInputRules() {
    return [
      createProseArrowRule(/←>$/, "↔"),
      createProseArrowRule(/->$/, "→"),
      createProseArrowRule(/<-$/, "←"),
      createProseArrowRule(/=>$/, "⇒"),
    ];
  },
  addKeyboardShortcuts() {
    return {
      "Alt-ArrowUp": () => moveSelectedLinesOrBlocks(this.editor, -1),
      "Alt-ArrowDown": () => moveSelectedLinesOrBlocks(this.editor, 1),
      "Mod-Shift-l": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("left"),
      "Mod-Shift-L": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("left"),
      "Mod-Shift-e": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("center"),
      "Mod-Shift-E": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("center"),
      "Mod-Shift-r": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("right"),
      "Mod-Shift-R": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("right"),
      "Mod-Shift-j": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("justify"),
      "Mod-Shift-J": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.setTextAlign("justify"),
      "Mod-Shift-9": () =>
        this.editor.isActive("codeBlock")
          ? true
          : this.editor.commands.toggleTaskList(),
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
