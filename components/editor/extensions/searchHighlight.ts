import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Node as PMNode } from "@tiptap/pm/model";

export const SearchHighlightPluginKey = new PluginKey("searchHighlight");

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchPluginState {
  searchTerm: string;
  currentIndex: number;
  caseSensitive: boolean;
  matches: SearchMatch[];
  decorations: DecorationSet;
}

function computeSearchState(
  doc: PMNode,
  term: string,
  targetIndex: number,
  caseSensitive = false,
): SearchPluginState {
  const needle = caseSensitive ? term.trim() : term.trim().toLowerCase();
  if (!needle) {
    return {
      searchTerm: "",
      currentIndex: 0,
      caseSensitive,
      matches: [],
      decorations: DecorationSet.empty,
    };
  }

  const matches: SearchMatch[] = [];
  doc.descendants((node, pos) => {
    if (node.isText && node.text) {
      const text = caseSensitive ? node.text : node.text.toLowerCase();
      let idx = text.indexOf(needle);
      while (idx !== -1) {
        matches.push({ from: pos + idx, to: pos + idx + needle.length });
        idx = text.indexOf(needle, idx + needle.length);
      }
    }
  });

  let currentIndex = 0;
  if (matches.length > 0) {
    if (targetIndex >= 0 && targetIndex < matches.length) {
      currentIndex = targetIndex;
    } else if (targetIndex < 0) {
      currentIndex = matches.length - 1;
    }
  }

  const decorations = matches.map((m, i) =>
    Decoration.inline(m.from, m.to, {
      class:
        i === currentIndex
          ? "editor-search-match editor-search-match-active"
          : "editor-search-match",
    }),
  );

  return {
    searchTerm: term,
    currentIndex,
    caseSensitive,
    matches,
    decorations: DecorationSet.create(doc, decorations),
  };
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    searchHighlight: {
      setSearchTerm: (searchTerm: string) => ReturnType;
      setSearchCaseSensitive: (caseSensitive: boolean) => ReturnType;
      nextSearchMatch: () => ReturnType;
      prevSearchMatch: () => ReturnType;
      replaceCurrentMatch: (replacement: string) => ReturnType;
      replaceAllMatches: (replacement: string) => ReturnType;
    };
  }
}

/**
 * Live in-editor search highlight, navigation, and find-and-replace extension.
 */
export const SearchHighlight = Extension.create({
  name: "searchHighlight",

  addCommands() {
    return {
      setSearchTerm:
        (searchTerm: string) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(SearchHighlightPluginKey, {
              type: "setTerm",
              term: searchTerm,
            });
          }
          return true;
        },
      setSearchCaseSensitive:
        (caseSensitive: boolean) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(SearchHighlightPluginKey, {
              type: "setCaseSensitive",
              caseSensitive,
            });
          }
          return true;
        },
      nextSearchMatch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(SearchHighlightPluginKey, { type: "next" });
          }
          return true;
        },
      prevSearchMatch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(SearchHighlightPluginKey, { type: "prev" });
          }
          return true;
        },
      replaceCurrentMatch:
        (replacement: string) =>
        ({ state, tr, dispatch }) => {
          const pluginState = SearchHighlightPluginKey.getState(state) as
            | SearchPluginState
            | undefined;
          if (!pluginState || pluginState.matches.length === 0) return false;
          const match = pluginState.matches[pluginState.currentIndex];
          if (!match) return false;
          if (dispatch) {
            tr.insertText(replacement, match.from, match.to);
            tr.scrollIntoView();
          }
          return true;
        },
      replaceAllMatches:
        (replacement: string) =>
        ({ state, tr, dispatch }) => {
          const pluginState = SearchHighlightPluginKey.getState(state) as
            | SearchPluginState
            | undefined;
          if (!pluginState || pluginState.matches.length === 0) return false;
          if (dispatch) {
            for (let i = pluginState.matches.length - 1; i >= 0; i--) {
              const m = pluginState.matches[i];
              tr.insertText(replacement, m.from, m.to);
            }
            tr.scrollIntoView();
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: SearchHighlightPluginKey,
        state: {
          init(_, state): SearchPluginState {
            return computeSearchState(state.doc, "", 0, false);
          },
          apply(
            tr,
            prev: SearchPluginState,
            _oldState,
            newState,
          ): SearchPluginState {
            const meta = tr.getMeta(SearchHighlightPluginKey);
            if (meta) {
              if (meta.type === "setTerm") {
                return computeSearchState(
                  newState.doc,
                  meta.term,
                  0,
                  prev.caseSensitive,
                );
              }
              if (meta.type === "setCaseSensitive") {
                return computeSearchState(
                  newState.doc,
                  prev.searchTerm,
                  0,
                  Boolean(meta.caseSensitive),
                );
              }
              if (meta.type === "next") {
                const nextIdx =
                  prev.matches.length > 0
                    ? (prev.currentIndex + 1) % prev.matches.length
                    : 0;
                return computeSearchState(
                  newState.doc,
                  prev.searchTerm,
                  nextIdx,
                  prev.caseSensitive,
                );
              }
              if (meta.type === "prev") {
                const prevIdx =
                  prev.matches.length > 0
                    ? (prev.currentIndex - 1 + prev.matches.length) %
                      prev.matches.length
                    : 0;
                return computeSearchState(
                  newState.doc,
                  prev.searchTerm,
                  prevIdx,
                  prev.caseSensitive,
                );
              }
            }
            if (tr.docChanged) {
              return computeSearchState(
                newState.doc,
                prev.searchTerm,
                prev.currentIndex,
                prev.caseSensitive,
              );
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const pluginState = SearchHighlightPluginKey.getState(state);
            return pluginState ? pluginState.decorations : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
