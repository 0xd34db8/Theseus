import type { SyllabusItem, TopicNote } from "@/types/syllabus";

export interface GlobalSearchResult {
  topicId: string;
  topicTitle: string;
  breadcrumb: string;
  matchCount: number;
  snippet: string;
  matchedInTitle: boolean;
  matchedInContent: boolean;
}

const SNIPPET_RADIUS = 48;
const SNIPPET_MAX_LEN = 110;

/**
 * Strips Markdown formatting and HTML tags into readable plain text for search snippets.
 */
export function stripMarkdownForSnippet(markdown: string): string {
  if (!markdown) return "";
  return markdown
    .replace(/&#10;|&#x0?a;/gi, " ")
    .replace(/```[\s\S]*?```/g, (block) =>
      block.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, ""),
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^[ \t]{0,3}(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/\*\*|__|~~|==|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function countOccurrences(haystackLower: string, needleLower: string): number {
  if (!haystackLower || !needleLower) return 0;
  let count = 0;
  let idx = haystackLower.indexOf(needleLower);
  while (idx !== -1) {
    count++;
    idx = haystackLower.indexOf(needleLower, idx + needleLower.length);
  }
  return count;
}

function buildSnippet(
  cleanContent: string,
  needleLower: string,
): string {
  if (!cleanContent) return "";
  const lower = cleanContent.toLowerCase();
  const matchIdx = lower.indexOf(needleLower);
  if (matchIdx === -1) {
    if (cleanContent.length <= SNIPPET_MAX_LEN) return cleanContent;
    return `${cleanContent.slice(0, SNIPPET_MAX_LEN).trimEnd()}...`;
  }

  const start = Math.max(0, matchIdx - SNIPPET_RADIUS);
  const end = Math.min(
    cleanContent.length,
    matchIdx + needleLower.length + SNIPPET_RADIUS,
  );
  let slice = cleanContent.slice(start, end).trim();
  if (start > 0) slice = `...${slice}`;
  if (end < cleanContent.length) slice = `${slice}...`;
  return slice;
}

/**
 * Performs a case-insensitive substring search across all syllabus topic titles and note contents.
 * Sorts title matches first, then descending match count, preserving tree order on ties.
 */
export function searchSyllabusNotes(
  items: SyllabusItem[],
  notesByTopicId: Map<string, TopicNote>,
  query: string,
): GlobalSearchResult[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const results: Array<GlobalSearchResult & { order: number }> = [];
  let order = 0;

  const walk = (list: SyllabusItem[], ancestors: string[]) => {
    for (const item of list) {
      const titleLower = (item.title || "").toLowerCase();
      const titleCount = countOccurrences(titleLower, needle);

      const note = notesByTopicId.get(item.id);
      const cleanContent = note?.content
        ? stripMarkdownForSnippet(note.content)
        : "";
      const contentCount = countOccurrences(cleanContent.toLowerCase(), needle);

      if (titleCount > 0 || contentCount > 0) {
        results.push({
          topicId: item.id,
          topicTitle: item.title,
          breadcrumb: ancestors.join(" / "),
          matchCount: titleCount + contentCount,
          snippet: buildSnippet(cleanContent, needle),
          matchedInTitle: titleCount > 0,
          matchedInContent: contentCount > 0,
          order: order++,
        });
      }

      if (item.children && item.children.length > 0) {
        walk(item.children, [...ancestors, item.title]);
      }
    }
  };

  walk(items, []);

  results.sort((a, b) => {
    if (a.matchedInTitle !== b.matchedInTitle) {
      return a.matchedInTitle ? -1 : 1;
    }
    if (b.matchCount !== a.matchCount) {
      return b.matchCount - a.matchCount;
    }
    return a.order - b.order;
  });

  return results.map(({ order: _order, ...rest }) => rest);
}
