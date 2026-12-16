import { Table } from "@tiptap/extension-table";
import { getHTMLFromFragment } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { formatImageMarkdown } from "./mediaExtensions";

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
