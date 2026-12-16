"use client";

import React from "react";

const MARKDOWN_SHORTCUT_HINTS: Array<{
  chips: string[];
  label: string;
}> = [
  { chips: ["#", "##", "###"], label: "Headings 1–6" },
  { chips: ["-", "*"], label: "Bullet list" },
  { chips: ["1."], label: "Numbered list" },
  { chips: ["[ ]"], label: "To-do checklist" },
  { chips: [">"], label: "Quote" },
  { chips: ["```"], label: "Code block" },
  { chips: ["---"], label: "Divider" },
  { chips: ["**text**"], label: "Bold" },
  { chips: ["*text*"], label: "Italic" },
  { chips: ["~~text~~"], label: "Strikethrough" },
  { chips: ["==text=="], label: "Highlight" },
  { chips: ["`code`"], label: "Inline code" },
  { chips: ["$x$"], label: "Inline math" },
  { chips: ["$$"], label: "Block formula" },
  { chips: ["[^1]", "[^1]:"], label: "Footnotes" },
  { chips: ["[text](url)"], label: "Link" },
  { chips: ["![alt](url)"], label: "Image" },
  { chips: ["->", "<-", "=>"], label: "Arrows" },
];

/**
 * Non-interactive Markdown shortcuts guide shown inside empty editable notes.
 */
export const MarkdownShortcutHints: React.FC = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none select-none absolute top-11 left-16 sm:left-[4.5rem] right-0 max-w-2xl"
  >
    <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70 mb-3.5">
      Markdown shortcuts
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3">
      {MARKDOWN_SHORTCUT_HINTS.map(({ chips, label }) => (
        <div key={label} className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 shrink-0">
            {chips.map((chip) => (
              <code
                key={chip}
                className="inline-flex items-center px-1.5 py-0.5 rounded bg-subtle/80 border border-border-subtle font-mono text-[11px] leading-tight text-foreground-subtle"
              >
                {chip}
              </code>
            ))}
          </div>
          <span className="text-xs text-muted-foreground truncate">{label}</span>
        </div>
      ))}
    </div>
  </div>
);
