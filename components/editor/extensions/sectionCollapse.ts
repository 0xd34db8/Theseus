import { Extension } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    sectionCollapse: {
      toggleSectionCollapse: (pos: number) => ReturnType;
      expandSectionForPos: (pos: number) => ReturnType;
      expandAllSections: () => ReturnType;
    };
  }
}

export interface SectionCollapseState {
  collapsed: Set<number>;
  decorations: DecorationSet;
}

interface TopLevelBlock {
  index: number;
  pos: number;
  end: number;
  node: PMNode;
}

interface SectionRange {
  hasContent: boolean;
  firstContentPos: number;
  endPos: number;
  hiddenBlocks: TopLevelBlock[];
}

type SectionCollapseMeta =
  | { type: "toggle"; pos: number }
  | { type: "expandForPos"; pos: number }
  | { type: "expandAll" };

export const SectionCollapsePluginKey = new PluginKey<SectionCollapseState>(
  "sectionCollapse",
);

export function computeTopLevelBlocks(doc: PMNode): TopLevelBlock[] {
  const blocks: TopLevelBlock[] = [];
  let index = 0;
  doc.forEach((node, offset) => {
    blocks.push({
      index,
      pos: offset,
      end: offset + node.nodeSize,
      node,
    });
    index++;
  });
  return blocks;
}

export function getSectionRange(
  blocks: TopLevelBlock[],
  headingIndex: number,
): SectionRange {
  const headingBlock = blocks[headingIndex];
  const headingLevel = Number(headingBlock.node.attrs?.level) || 1;
  const hiddenBlocks: TopLevelBlock[] = [];

  for (let i = headingIndex + 1; i < blocks.length; i++) {
    const candidate = blocks[i];
    if (candidate.node.type.name === "heading") {
      const candidateLevel = Number(candidate.node.attrs?.level) || 1;
      if (candidateLevel <= headingLevel) {
        break;
      }
    }
    hiddenBlocks.push(candidate);
  }

  const hasContent = hiddenBlocks.length > 0;
  return {
    hasContent,
    firstContentPos: hasContent ? hiddenBlocks[0].pos : headingBlock.end,
    endPos: hasContent
      ? hiddenBlocks[hiddenBlocks.length - 1].end
      : headingBlock.end,
    hiddenBlocks,
  };
}

function setsEqual(a: Set<number>, b: Set<number>): boolean {
  if (a.size !== b.size) return false;
  for (const val of a) {
    if (!b.has(val)) return false;
  }
  return true;
}

function syncToggleButtonAttrs(button: HTMLButtonElement, collapsed: boolean) {
  button.setAttribute("aria-expanded", collapsed ? "false" : "true");
  button.setAttribute(
    "aria-label",
    collapsed ? "Expand section" : "Collapse section",
  );
  button.title = collapsed ? "Expand section" : "Collapse section";
}

function createToggleButton(
  view: EditorView,
  getPos: () => number | undefined,
  initialCollapsed: boolean,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "theseus-section-toggle";
  button.setAttribute("contenteditable", "false");
  syncToggleButtonAttrs(button, initialCollapsed);

  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "m6 9 6 6 6-6");
  svg.appendChild(path);
  button.appendChild(svg);

  button.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    const widgetPos = getPos();
    const headingPos = typeof widgetPos === "number" ? widgetPos - 1 : -1;
    if (headingPos < 0) return;

    const { state } = view;
    const blocks = computeTopLevelBlocks(state.doc);
    const headingIdx = blocks.findIndex(
      (b) => b.pos === headingPos && b.node.type.name === "heading",
    );
    if (headingIdx === -1) return;

    const range = getSectionRange(blocks, headingIdx);
    if (!range.hasContent) return;

    const pluginState = SectionCollapsePluginKey.getState(state);
    const willCollapse = !pluginState?.collapsed.has(headingPos);

    const tr = state.tr.setMeta(SectionCollapsePluginKey, {
      type: "toggle",
      pos: headingPos,
    } satisfies SectionCollapseMeta);

    if (
      willCollapse &&
      state.selection.from >= blocks[headingIdx].end &&
      state.selection.from < range.endPos
    ) {
      tr.setSelection(TextSelection.near(tr.doc.resolve(headingPos + 1)));
    }

    view.dispatch(tr);
    syncToggleButtonAttrs(button, willCollapse);
  });

  return button;
}

export function buildSectionDecorations(
  doc: PMNode,
  collapsed: Set<number>,
): DecorationSet {
  const blocks = computeTopLevelBlocks(doc);
  const hiddenBlockIndices = new Set<number>();
  const decorations: Decoration[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.node.type.name === "heading" && collapsed.has(block.pos)) {
      const range = getSectionRange(blocks, i);
      for (const hidden of range.hiddenBlocks) {
        hiddenBlockIndices.add(hidden.index);
      }
    }
  }

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (hiddenBlockIndices.has(i)) {
      decorations.push(
        Decoration.node(block.pos, block.end, {
          class: "theseus-section-hidden",
        }),
      );
      continue;
    }

    if (block.node.type.name === "heading") {
      const range = getSectionRange(blocks, i);
      if (!range.hasContent) continue;

      const isCollapsed = collapsed.has(block.pos);
      decorations.push(
        Decoration.node(block.pos, block.end, {
          class: isCollapsed
            ? "theseus-collapsible-heading is-collapsed"
            : "theseus-collapsible-heading",
        }),
      );
      decorations.push(
        Decoration.widget(
          block.pos + 1,
          (view, getPos) => createToggleButton(view, getPos, isCollapsed),
          { side: -1, key: "section-toggle" },
        ),
      );
    }
  }

  return DecorationSet.create(doc, decorations);
}

export const SectionCollapse = Extension.create({
  name: "sectionCollapse",

  addCommands() {
    return {
      toggleSectionCollapse:
        (pos: number) =>
        ({ state, tr, dispatch }) => {
          const blocks = computeTopLevelBlocks(state.doc);
          const headingIdx = blocks.findIndex(
            (b) => b.pos === pos && b.node.type.name === "heading",
          );
          if (headingIdx === -1) return false;

          const range = getSectionRange(blocks, headingIdx);
          if (!range.hasContent) return false;

          if (dispatch) {
            const pluginState = SectionCollapsePluginKey.getState(state);
            const willCollapse = !pluginState?.collapsed.has(pos);
            tr.setMeta(SectionCollapsePluginKey, {
              type: "toggle",
              pos,
            } satisfies SectionCollapseMeta);

            if (
              willCollapse &&
              state.selection.from >= blocks[headingIdx].end &&
              state.selection.from < range.endPos
            ) {
              tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
            }
            dispatch(tr);
          }
          return true;
        },

      expandSectionForPos:
        (pos: number) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(SectionCollapsePluginKey, {
              type: "expandForPos",
              pos,
            } satisfies SectionCollapseMeta);
            dispatch(tr);
          }
          return true;
        },

      expandAllSections:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(SectionCollapsePluginKey, {
              type: "expandAll",
            } satisfies SectionCollapseMeta);
            dispatch(tr);
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<SectionCollapseState>({
        key: SectionCollapsePluginKey,
        state: {
          init(_, state) {
            const empty = new Set<number>();
            return {
              collapsed: empty,
              decorations: buildSectionDecorations(state.doc, empty),
            };
          },
          apply(tr, prev, _oldState, newState) {
            let nextCollapsed = new Set<number>();

            if (tr.docChanged) {
              for (const pos of prev.collapsed) {
                const res = tr.mapping.mapResult(pos);
                if (res.deleted) continue;
                const mappedNode = newState.doc.nodeAt(res.pos);
                if (
                  mappedNode &&
                  mappedNode.type.name === "heading" &&
                  newState.doc.resolve(res.pos).depth === 0
                ) {
                  nextCollapsed.add(res.pos);
                }
              }
            } else {
              nextCollapsed = new Set(prev.collapsed);
            }

            const blocks = computeTopLevelBlocks(newState.doc);
            const headingIndexByPos = new Map<number, number>();
            for (const block of blocks) {
              if (block.node.type.name === "heading") {
                headingIndexByPos.set(block.pos, block.index);
              }
            }

            const meta = tr.getMeta(SectionCollapsePluginKey) as
              | SectionCollapseMeta
              | undefined;

            if (meta?.type === "toggle") {
              if (nextCollapsed.has(meta.pos)) {
                nextCollapsed.delete(meta.pos);
              } else {
                const idx = headingIndexByPos.get(meta.pos);
                if (idx !== undefined && getSectionRange(blocks, idx).hasContent) {
                  nextCollapsed.add(meta.pos);
                }
              }
            } else if (meta?.type === "expandForPos") {
              for (const pos of Array.from(nextCollapsed)) {
                const idx = headingIndexByPos.get(pos);
                if (idx === undefined) {
                  nextCollapsed.delete(pos);
                  continue;
                }
                const range = getSectionRange(blocks, idx);
                if (
                  range.hasContent &&
                  meta.pos >= range.firstContentPos &&
                  meta.pos < range.endPos
                ) {
                  nextCollapsed.delete(pos);
                }
              }
            } else if (meta?.type === "expandAll") {
              nextCollapsed.clear();
            }

            // Prune any collapsed headings that no longer have content
            for (const pos of Array.from(nextCollapsed)) {
              const idx = headingIndexByPos.get(pos);
              if (idx === undefined || !getSectionRange(blocks, idx).hasContent) {
                nextCollapsed.delete(pos);
              }
            }

            // Auto-expand if cursor/selection enters a hidden section block
            if (!meta && (tr.docChanged || tr.selectionSet)) {
              const selPos = newState.selection.from;
              for (const pos of Array.from(nextCollapsed)) {
                const idx = headingIndexByPos.get(pos);
                if (idx === undefined) continue;
                const range = getSectionRange(blocks, idx);
                if (
                  range.hasContent &&
                  selPos >= range.firstContentPos &&
                  selPos < range.endPos
                ) {
                  nextCollapsed.delete(pos);
                }
              }
            }

            if (!tr.docChanged && !meta && setsEqual(prev.collapsed, nextCollapsed)) {
              return prev;
            }

            return {
              collapsed: nextCollapsed,
              decorations: buildSectionDecorations(newState.doc, nextCollapsed),
            };
          },
        },
        props: {
          decorations(state) {
            return SectionCollapsePluginKey.getState(state)?.decorations;
          },
        },
        view() {
          return {
            update(view) {
              const buttons = view.dom.querySelectorAll<HTMLButtonElement>(
                ".theseus-section-toggle",
              );
              for (const btn of buttons) {
                const heading = btn.closest(".theseus-collapsible-heading");
                if (heading) {
                  syncToggleButtonAttrs(
                    btn,
                    heading.classList.contains("is-collapsed"),
                  );
                }
              }
            },
          };
        },
      }),
    ];
  },
});
