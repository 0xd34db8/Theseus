"use client";

import React from "react";
import ReactMarkdown, { Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import katex from "katex";
import { parseYouTubeEmbedMeta, parseYouTubeUrl } from "@/lib/youtube";
import { YouTubeEmbed } from "@/components/ui/YouTubeEmbed";
import { sanitizeLatex } from "@/components/editor/MathNode";
import { isAssetUri } from "@/lib/assets";
import {
  SAFE_DATA_IMAGE_REGEX,
  rehypeTheseusFormatting,
} from "@/lib/markdownHtml";
import { useResolvedAssetUrl } from "@/components/editor/SyllabusAssetContext";
import { BraceGlyph } from "@/components/editor/BraceGroupNode";

export { rehypeTheseusFormatting };

interface MarkdownRendererProps {
  content: string;
  emptyPlaceholder?: string;
  className?: string;
}

function safeUrlTransform(url: string, key: string, node: any): string {
  if (key === "src" && node?.tagName === "img") {
    const cleaned = url.replace(/[\u0000-\u0020]+/g, "").trim();
    if (isAssetUri(cleaned) || SAFE_DATA_IMAGE_REGEX.test(cleaned)) {
      return cleaned;
    }
  }
  return defaultUrlTransform(url);
}

const ResolvedMarkdownImage: React.FC<{
  src: string;
  alt?: string;
  width?: number | string;
  align?: string;
}> = ({ src, alt, width, align }) => {
  const resolvedSrc = useResolvedAssetUrl(src);
  const justifyClass =
    align === "center"
      ? "justify-center"
      : align === "right"
        ? "justify-end"
        : "justify-start";

  if (isAssetUri(src) && !resolvedSrc) {
    return (
      <div className={`w-full flex my-4 first:mt-0 last:mb-0 ${justifyClass}`}>
        <div className="px-4 py-6 rounded-xl border border-border bg-subtle text-xs text-muted-foreground">
          Loading image...
        </div>
      </div>
    );
  }

  return (
    <div className={`w-full flex my-4 first:mt-0 last:mb-0 ${justifyClass}`}>
      <img
        src={resolvedSrc || src}
        alt={alt || "Image"}
        style={
          width
            ? {
                width: typeof width === "number" ? `${width}px` : width,
                maxWidth: "100%",
              }
            : undefined
        }
        className="rounded-xl border border-border max-h-96 object-contain shadow-2xs"
      />
    </div>
  );
};

const customComponents: Components = {
  h1: ({ children, style }) => (
    <h1
      style={style}
      className="text-2xl font-bold text-foreground mt-5 first:mt-0 mb-2.5 last:mb-0 pb-1.5 border-b border-border-subtle tracking-tight font-manrope"
    >
      {children}
    </h1>
  ),
  h2: ({ children, style }) => (
    <h2
      style={style}
      className="text-xl font-bold text-foreground mt-4 first:mt-0 mb-2 last:mb-0 pb-1 border-b border-border-subtle tracking-tight font-manrope"
    >
      {children}
    </h2>
  ),
  h3: ({ children, style }) => (
    <h3
      style={style}
      className="text-base font-semibold text-foreground mt-3.5 first:mt-0 mb-1.5 last:mb-0 tracking-tight font-manrope"
    >
      {children}
    </h3>
  ),
  h4: ({ children, style }) => (
    <h4
      style={style}
      className="text-sm font-semibold text-foreground mt-3 first:mt-0 mb-1 last:mb-0 font-manrope"
    >
      {children}
    </h4>
  ),
  p: ({ node, children, style }) => {
    const elementChildren = node?.children?.filter(
      (child) => !(child.type === "text" && !child.value.trim()),
    );
    const hasBlockMedia = elementChildren?.some(
      (child) =>
        child.type === "element" &&
        (child.tagName === "img" ||
          child.properties?.["data-theseus-math"] === "block"),
    );
    if (hasBlockMedia) {
      if (elementChildren?.length === 1) {
        return <>{children}</>;
      }
      return (
        <div
          style={style}
          className="text-xs sm:text-sm text-foreground-subtle leading-relaxed mt-0 mb-3 last:mb-0 font-manrope"
        >
          {children}
        </div>
      );
    }
    return (
      <p
        style={style}
        className="text-xs sm:text-sm text-foreground-subtle leading-relaxed mt-0 mb-3 last:mb-0 font-manrope"
      >
        {children}
      </p>
    );
  },
  ul: ({ children }) => (
    <ul className="list-disc list-outside pl-5 mt-0 mb-3 last:mb-0 text-xs sm:text-sm text-foreground-subtle space-y-1 font-manrope">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-outside pl-5 mt-0 mb-3 last:mb-0 text-xs sm:text-sm text-foreground-subtle space-y-1 font-manrope">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="text-foreground-subtle leading-relaxed font-manrope pl-0.5 my-0">
      {children}
    </li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-accent pl-4 py-1.5 my-3 first:mt-0 last:mb-0 text-xs sm:text-sm italic text-foreground-subtle bg-accent-subtle rounded-r font-manrope">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <pre className="p-3.5 my-3 first:mt-0 last:mb-0 max-w-full rounded-xl bg-code-bg text-code-fg font-mono text-xs overflow-x-auto leading-relaxed border border-code-border">
      {children}
    </pre>
  ),
  code({ className, children, ...props }) {
    const isInline = !className && !String(children).includes("\n");
    if (isInline) {
      return (
        <code
          className="px-1.5 py-0.5 rounded-sm bg-subtle border border-border font-mono text-[11px] text-foreground font-medium before:content-none after:content-none before:hidden after:hidden"
          {...props}
        >
          {children}
        </code>
      );
    }
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground font-manrope">
      {children}
    </strong>
  ),
  em: ({ children }) => (
    <em className="italic text-foreground-subtle font-manrope">{children}</em>
  ),
  mark: ({ children }) => (
    <mark className="bg-amber-200/70 dark:bg-amber-400/25 text-foreground rounded-xs px-0.5">
      {children}
    </mark>
  ),
  div: ({ children, ...props }: any) => {
    const braceRole = props["data-theseus-brace"];
    if (braceRole === "group") {
      return (
        <div className="theseus-brace-group">
          {children}
          <BraceGlyph />
        </div>
      );
    }
    if (braceRole === "content") {
      return <div className="theseus-brace-content">{children}</div>;
    }
    if (braceRole === "label") {
      return <div className="theseus-brace-label">{children}</div>;
    }
    return <div {...props}>{children}</div>;
  },
  span: ({ children, style, ...props }: any) => {
    const mathKind = props["data-theseus-math"];
    if (mathKind === "block" || mathKind === "inline") {
      const displayMode = mathKind === "block";
      const rawLatex = String(props["data-latex"] || "");
      let html = "";
      try {
        html = katex.renderToString(sanitizeLatex(rawLatex), {
          displayMode,
          throwOnError: false,
          strict: false,
          trust: false,
        });
      } catch {
        return <code className="font-mono text-xs">{rawLatex}</code>;
      }
      return (
        <span
          className={
            displayMode
              ? "block my-2 overflow-x-auto text-center"
              : "inline-block align-baseline"
          }
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }
    return (
      <span style={style} {...props}>
        {children}
      </span>
    );
  },
  u: ({ children }: any) => <u className="underline underline-offset-2">{children}</u>,
  hr: () => (
    <hr className="my-5 first:mt-0 last:mb-0 border-t border-border-subtle" />
  ),
  table: ({ children }) => (
    <div className="w-fit max-w-full overflow-x-auto my-3 first:mt-0 last:mb-0 border border-border rounded-xl">
      <table className="w-auto max-w-full text-xs text-left font-manrope border-collapse wrap-break-word">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-subtle border-b border-border text-foreground font-normal">
      {children}
    </thead>
  ),
  th: ({ children }) => (
    <th className="px-3 py-2 text-foreground font-normal border-r border-border last:border-r-0">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 text-foreground-subtle border-t border-border-subtle border-r border-border last:border-r-0">
      {children}
    </td>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-accent hover:underline underline-offset-2 transition-colors font-manrope"
    >
      {children}
    </a>
  ),
  img: ({ src, alt, ...props }: any) => {
    if (typeof src === "string" && parseYouTubeUrl(src)) {
      const meta = parseYouTubeEmbedMeta(props.title);
      const embedAlign = meta.align || props["data-align"] || props.align;
      const embedWidth = meta.width ?? props["data-width"] ?? props.width;
      return (
        <YouTubeEmbed
          url={src}
          width={embedWidth}
          align={embedAlign}
          className="my-3 first:mt-0 last:mb-0"
        />
      );
    }
    const align = props["data-align"] || props.align;
    const width = props.width;
    return (
      <ResolvedMarkdownImage
        src={typeof src === "string" ? src : ""}
        alt={alt}
        width={width}
        align={align}
      />
    );
  },
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  emptyPlaceholder = "*No content yet*",
  className = "",
}) => {
  return (
    <div
      className={`prose max-w-none min-w-0 wrap-anywhere text-foreground leading-relaxed font-manrope ${className}`}
    >
      {content && content.trim() ? (
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[[rehypeTheseusFormatting, defaultUrlTransform]]}
          urlTransform={safeUrlTransform}
          components={customComponents}
        >
          {content}
        </ReactMarkdown>
      ) : (
        <p className="text-muted-foreground italic text-xs sm:text-sm font-manrope my-0">
          {emptyPlaceholder}
        </p>
      )}
    </div>
  );
};
