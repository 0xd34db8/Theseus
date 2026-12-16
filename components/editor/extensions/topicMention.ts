import { Node as TiptapNode, mergeAttributes } from "@tiptap/core";

function escapeHtmlAttr(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Inline atom node representing an `@` mention link to a syllabus topic.
 */
export const TopicMention = TiptapNode.create({
  name: "topicMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      topicId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-topic-id") || "",
        renderHTML: (attrs) =>
          attrs.topicId ? { "data-topic-id": attrs.topicId } : {},
      },
      label: {
        default: "",
        parseHTML: (el) =>
          el.getAttribute("data-label") ||
          el.textContent?.replace(/^@/, "").trim() ||
          "",
        renderHTML: (attrs) =>
          attrs.label ? { "data-label": attrs.label } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="topicMention"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const label = String(node.attrs.label || "");
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "topicMention",
        class: "theseus-topic-mention",
      }),
      `@${label}`,
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const topicId = escapeHtmlAttr(node.attrs.topicId || "");
          const label = node.attrs.label || "";
          state.write(
            `<span data-type="topicMention" data-topic-id="${topicId}" data-label="${escapeHtmlAttr(
              label,
            )}">@${escapeHtmlText(label)}</span>`,
          );
        },
        parse: {},
      },
    };
  },
});
