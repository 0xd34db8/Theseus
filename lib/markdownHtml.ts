import { isAssetUri } from "./assets";

export type UrlTransformFn = (url: string) => string;

const SAFE_ALIGN_REGEX = /^(left|center|right|justify|start|end)$/i;
const SAFE_FONT_SIZE_REGEX = /^\d+(?:\.\d+)?(?:px|em|rem|%)$/i;

export const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i;

const SIMPLE_INLINE_TAGS = new Set([
  "u",
  "mark",
  "sup",
  "sub",
  "strong",
  "b",
  "em",
  "i",
  "s",
  "del",
  "code",
]);

const SIMPLE_BLOCK_TAGS = new Set([
  "ul",
  "ol",
  "li",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
]);

/**
 * Encodes raw line breaks as `&#10;` so `markdown-it` does not prematurely terminate
 * a `<div data-type="braceGroup">...</div>` HTML block at nested blank lines.
 */
export function serializeBraceGroupHtml(rawHtml: string): string {
  return rawHtml.replace(/\r?\n/g, "&#10;");
}

/**
 * Safe default URL sanitizer for non-React callers (allows relative paths and http/https/mailto).
 */
export function defaultSafeUrlTransform(url: string): string {
  const cleaned = url.replace(/[\u0000-\u0020]+/g, "").trim();
  if (!cleaned) return "";

  if (
    cleaned.startsWith("#") ||
    cleaned.startsWith("/") ||
    cleaned.startsWith("./") ||
    cleaned.startsWith("../")
  ) {
    return cleaned;
  }

  const colonIdx = cleaned.indexOf(":");
  if (colonIdx === -1) return cleaned;

  const qIdx = cleaned.indexOf("?");
  const hashIdx = cleaned.indexOf("#");
  const slashIdx = cleaned.indexOf("/");
  if (
    (qIdx !== -1 && colonIdx > qIdx) ||
    (hashIdx !== -1 && colonIdx > hashIdx) ||
    (slashIdx !== -1 && colonIdx > slashIdx)
  ) {
    return cleaned;
  }

  const scheme = cleaned.slice(0, colonIdx).toLowerCase();
  if (scheme === "http" || scheme === "https" || scheme === "mailto") {
    return cleaned;
  }
  return "";
}

export function decodeBasicEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#10;|&#x0?a;/gi, "\n")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function parseTagAttrs(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrStr)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeBasicEntities(val);
  }
  return attrs;
}

export function extractSafeFontSize(
  attrs: Record<string, string>,
): string | null {
  const dataSize = attrs["data-font-size"]?.trim();
  if (dataSize && SAFE_FONT_SIZE_REGEX.test(dataSize)) {
    return dataSize.toLowerCase();
  }
  const style = attrs.style || "";
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (prop === "font-size" && SAFE_FONT_SIZE_REGEX.test(val)) {
      return val.toLowerCase();
    }
  }
  return null;
}

export function extractSafeAlign(attrs: Record<string, string>): string | null {
  const dataAlign = attrs["data-align"]?.trim();
  if (dataAlign && SAFE_ALIGN_REGEX.test(dataAlign)) {
    return dataAlign.toLowerCase();
  }
  const style = attrs.style || "";
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (prop === "text-align" && SAFE_ALIGN_REGEX.test(val)) {
      return val.toLowerCase();
    }
  }
  return null;
}

export function isSafeImageSrc(
  src: string,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): boolean {
  const cleaned = src.replace(/[\u0000-\u0020]+/g, "").trim();
  if (!cleaned) return false;
  if (isAssetUri(cleaned)) return true;
  if (SAFE_DATA_IMAGE_REGEX.test(cleaned)) return true;
  return Boolean(urlTransform(cleaned));
}

export function splitTextWithMathAndHighlight(text: string): any[] {
  if (
    !text.includes("$") &&
    !text.includes("\\[") &&
    !text.includes("\\(") &&
    !text.includes("==")
  ) {
    return [{ type: "text", value: text }];
  }

  const tokenRegex =
    /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|(?<!\$)\$(?!\$)((?:[^$\\\n]|\\.)+?)\$|(?<!\\)==(?!=)(?!\s)([^=\n]+?)(?<!\s)==/g;

  const nodes: any[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined || match[2] !== undefined) {
      nodes.push({
        type: "element",
        tagName: "span",
        properties: {
          "data-theseus-math": "block",
          "data-latex": (match[1] ?? match[2] ?? "").trim(),
        },
        children: [],
      });
    } else if (match[3] !== undefined || match[4] !== undefined) {
      nodes.push({
        type: "element",
        tagName: "span",
        properties: {
          "data-theseus-math": "inline",
          "data-latex": (match[3] ?? match[4] ?? "").trim(),
        },
        children: [],
      });
    } else if (match[5] !== undefined) {
      nodes.push({
        type: "element",
        tagName: "mark",
        properties: {},
        children: [{ type: "text", value: match[5] }],
      });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex === 0) {
    return [{ type: "text", value: text }];
  }
  if (lastIndex < text.length) {
    nodes.push({ type: "text", value: text.slice(lastIndex) });
  }
  return nodes;
}

export function parseSafeImgRaw(
  raw: string,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): any | null {
  const imgMatch = raw.trim().match(/^<img\b([\s\S]*?)\/?>$/i);
  if (!imgMatch) return null;
  const attrs = parseTagAttrs(imgMatch[1]);
  if (!attrs.src || !isSafeImageSrc(attrs.src, urlTransform)) return null;

  const properties: Record<string, any> = {
    src: attrs.src,
  };
  if (attrs.alt !== undefined) properties.alt = attrs.alt;
  if (attrs.title) properties.title = attrs.title;
  if (attrs.width) {
    const parsedW = parseInt(attrs.width, 10);
    if (!Number.isNaN(parsedW) && parsedW > 0) properties.width = parsedW;
  }
  const align = extractSafeAlign(attrs);
  if (align) properties["data-align"] = align;

  return {
    type: "element",
    tagName: "img",
    properties,
    children: [],
  };
}

function tryOpenAllowlistedInlineTag(
  rawValue: string,
  allowExtendedInline: boolean,
  urlTransform: UrlTransformFn,
): { tagName: string; properties: Record<string, any> } | null {
  const trimmed = rawValue.trim();

  // Simple opening tag: <u>, <mark>, <sup>, <sub> (plus <strong>, <em>, <s>, <code> inside aligned HTML blocks)
  const simpleMatch = trimmed.match(/^<([a-zA-Z][a-zA-Z0-9]*)\s*>$/);
  if (simpleMatch) {
    const tag = simpleMatch[1].toLowerCase();
    if (
      tag === "u" ||
      tag === "mark" ||
      tag === "sup" ||
      tag === "sub" ||
      (allowExtendedInline && SIMPLE_INLINE_TAGS.has(tag))
    ) {
      return { tagName: tag, properties: {} };
    }
    return null;
  }

  // <span ...> with safe font-size OR mathNode attributes
  const spanMatch = trimmed.match(/^<span\b([\s\S]*?)>$/i);
  if (spanMatch) {
    const attrs = parseTagAttrs(spanMatch[1]);
    if (attrs["data-type"]?.toLowerCase() === "mathnode" && attrs["data-latex"]) {
      let decoded = attrs["data-latex"];
      try {
        decoded = decodeURIComponent(decoded);
      } catch {}
      return {
        tagName: "span",
        properties: {
          "data-theseus-math":
            attrs["data-display"] === "yes" ? "block" : "inline",
          "data-latex": decoded,
        },
      };
    }
    const fontSize = extractSafeFontSize(attrs);
    if (fontSize) {
      return {
        tagName: "span",
        properties: { style: `font-size: ${fontSize}` },
      };
    }
    return null;
  }

  // <a href="..."> inside aligned HTML blocks
  if (allowExtendedInline) {
    const aMatch = trimmed.match(/^<a\b([\s\S]*?)>$/i);
    if (aMatch) {
      const attrs = parseTagAttrs(aMatch[1]);
      const safeHref = attrs.href ? urlTransform(attrs.href) : "";
      if (safeHref) {
        return { tagName: "a", properties: { href: safeHref } };
      }
    }
    const supFnMatch = trimmed.match(/^<sup\b([\s\S]*?)>$/i);
    if (supFnMatch) {
      return { tagName: "sup", properties: {} };
    }
  }

  return null;
}

export function transformInlineChildren(
  children: any[],
  allowExtendedInline = false,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): any[] {
  type Frame = {
    tagName: string;
    properties: Record<string, any>;
    rawOpen: string;
    children: any[];
  };

  const rootChildren: any[] = [];
  const stack: Frame[] = [];

  const append = (node: any) => {
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      rootChildren.push(node);
    }
  };

  for (const child of children) {
    if (child.type === "raw" && typeof child.value === "string") {
      const trimmed = child.value.trim();

      // Self-closing <br>
      if (/^<br\s*\/?>$/i.test(trimmed)) {
        append({ type: "element", tagName: "br", properties: {}, children: [] });
        continue;
      }

      // Self-closing or standalone safe <img>
      const safeImg = parseSafeImgRaw(trimmed, urlTransform);
      if (safeImg) {
        append(safeImg);
        continue;
      }

      // Closing tag
      const closeMatch = trimmed.match(/^<\/([a-zA-Z][a-zA-Z0-9]*)\s*>$/);
      if (closeMatch) {
        const closeTag = closeMatch[1].toLowerCase();
        const matchIdx = stack.findLastIndex((f) => f.tagName === closeTag);
        if (matchIdx !== -1) {
          // Unwind any unclosed inner frames as text
          while (stack.length - 1 > matchIdx) {
            const unclosed = stack.pop()!;
            append({ type: "text", value: unclosed.rawOpen });
            for (const c of unclosed.children) append(c);
          }
          const frame = stack.pop()!;
          const element = {
            type: "element",
            tagName: frame.tagName,
            properties: frame.properties,
            children: frame.properties["data-theseus-math"]
              ? []
              : frame.children,
          };
          append(element);
          continue;
        }
      }

      // Opening allowlisted inline tag
      const opened = tryOpenAllowlistedInlineTag(
        trimmed,
        allowExtendedInline,
        urlTransform,
      );
      if (opened) {
        stack.push({
          tagName: opened.tagName,
          properties: opened.properties,
          rawOpen: child.value,
          children: [],
        });
        continue;
      }

      // Any non-allowlisted raw HTML stays escaped as plain text
      append({ type: "text", value: child.value });
      continue;
    }

    if (child.type === "text" && typeof child.value === "string") {
      const insideCode = stack.some((f) => f.tagName === "code");
      const insideMath = stack.some((f) =>
        Boolean(f.properties["data-theseus-math"]),
      );
      if (insideMath) {
        // Fallback text inside <span data-type="mathNode">\(..\)</span> is discarded; data-latex is used.
        continue;
      }
      if (insideCode) {
        append(child);
      } else {
        for (const piece of splitTextWithMathAndHighlight(child.value)) {
          append(piece);
        }
      }
      continue;
    }

    if (child.type === "element") {
      const tag = (child.tagName || "").toLowerCase();
      if (tag !== "code" && tag !== "pre" && Array.isArray(child.children)) {
        child.children = transformInlineChildren(
          child.children,
          allowExtendedInline,
          urlTransform,
        );
      }
      append(child);
      continue;
    }

    append(child);
  }

  // Flush any unclosed frames safely as plain text + children
  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    const target =
      stack.length > 0 ? stack[stack.length - 1].children : rootChildren;
    target.push({ type: "text", value: unclosed.rawOpen }, ...unclosed.children);
  }

  return rootChildren;
}

/**
 * Strictly allowlisted inline HTML parser for the inner HTML of aligned <p>/<h1-h6> blocks
 * and braceGroup labels emitted by TipTap's Markdown serializer.
 * Any unknown tag or unsafe attribute is escaped as text.
 */
export function parseSafeInlineHtml(
  html: string,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): any[] {
  const tokenRegex = /(<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>]*\/?>)/g;
  const parts = html.split(tokenRegex).filter((p) => p.length > 0);
  const hastChildren: any[] = [];

  for (const part of parts) {
    if (part.startsWith("<") && part.endsWith(">")) {
      hastChildren.push({ type: "raw", value: part });
    } else {
      hastChildren.push({ type: "text", value: decodeBasicEntities(part) });
    }
  }

  return transformInlineChildren(hastChildren, true, urlTransform);
}

/**
 * Strictly allowlisted block HTML parser for `braceGroupContent`.
 * Handles nested lists, paragraphs, headings, and blockquotes safely without dropping text.
 */
export function parseSafeBlockHtml(
  html: string,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): any[] {
  const tokenRegex = /(<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>]*\/?>)/g;
  const parts = html.split(tokenRegex).filter((p) => p.length > 0);
  type Frame = {
    tagName: string;
    properties: Record<string, any>;
    children: any[];
  };
  const rootChildren: any[] = [];
  const stack: Frame[] = [];

  const append = (node: any) => {
    if (stack.length > 0) stack[stack.length - 1].children.push(node);
    else rootChildren.push(node);
  };

  for (const part of parts) {
    if (part.startsWith("<") && part.endsWith(">")) {
      const closeMatch = part.trim().match(/^<\/([a-zA-Z][a-zA-Z0-9]*)\s*>$/);
      if (closeMatch) {
        const closeTag = closeMatch[1].toLowerCase();
        if (SIMPLE_BLOCK_TAGS.has(closeTag)) {
          const matchIdx = stack.findLastIndex((f) => f.tagName === closeTag);
          if (matchIdx !== -1) {
            while (stack.length - 1 > matchIdx) {
              const unclosed = stack.pop()!;
              append({
                type: "element",
                tagName: unclosed.tagName,
                properties: unclosed.properties,
                children: unclosed.children,
              });
            }
            const frame = stack.pop()!;
            append({
              type: "element",
              tagName: frame.tagName,
              properties: frame.properties,
              children: frame.children,
            });
            continue;
          }
        }
        append({ type: "raw", value: part });
        continue;
      }

      const openMatch = part
        .trim()
        .match(/^<([a-zA-Z][a-zA-Z0-9]*)\b([\s\S]*?)>$/);
      if (openMatch) {
        const openTag = openMatch[1].toLowerCase();
        if (SIMPLE_BLOCK_TAGS.has(openTag)) {
          const attrs = parseTagAttrs(openMatch[2]);
          const properties: Record<string, any> = {};
          const align = extractSafeAlign(attrs);
          if (align) properties.style = `text-align: ${align}`;
          stack.push({ tagName: openTag, properties, children: [] });
          continue;
        }
      }
      append({ type: "raw", value: part });
    } else {
      append({ type: "text", value: decodeBasicEntities(part) });
    }
  }

  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    const target =
      stack.length > 0 ? stack[stack.length - 1].children : rootChildren;
    target.push({
      type: "element",
      tagName: unclosed.tagName,
      properties: unclosed.properties,
      children: unclosed.children,
    });
  }

  const normalizeInline = (nodes: any[]): any[] =>
    nodes.map((node) => {
      if (node.type === "element" && Array.isArray(node.children)) {
        const hasBlockChild = node.children.some(
          (c: any) => c.type === "element" && SIMPLE_BLOCK_TAGS.has(c.tagName),
        );
        return {
          ...node,
          children: hasBlockChild
            ? normalizeInline(node.children)
            : transformInlineChildren(node.children, true, urlTransform),
        };
      }
      return node;
    });

  return normalizeInline(rootChildren);
}

/**
 * Parses a raw `<div data-type="braceGroup">...</div>` HTML block into safe hast nodes.
 */
export function tryTransformBraceGroupRaw(
  trimmed: string,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): any | null {
  const outerMatch = trimmed.match(/^<div\b([^>]*)>([\s\S]*)<\/div>$/i);
  if (!outerMatch) return null;
  const outerAttrs = parseTagAttrs(outerMatch[1]);
  if (outerAttrs["data-type"]?.toLowerCase() !== "bracegroup") return null;

  const inner = outerMatch[2];
  const sections: Record<string, string> = {};
  const divTagRegex = /<\/?div\b[^>]*>/gi;
  let depth = 0;
  let currentType: string | null = null;
  let contentStart = 0;
  let tagMatch: RegExpExecArray | null;

  while ((tagMatch = divTagRegex.exec(inner)) !== null) {
    const tag = tagMatch[0];
    const isClose = /^<\/div/i.test(tag);
    if (!isClose) {
      if (depth === 0) {
        const attrMatch = tag.match(/^<div\b([^>]*)>$/i);
        const attrs = attrMatch ? parseTagAttrs(attrMatch[1]) : {};
        currentType = attrs["data-type"]?.toLowerCase() || null;
        contentStart = tagMatch.index + tag.length;
      }
      depth++;
    } else {
      depth--;
      if (depth === 0 && currentType) {
        sections[currentType] = inner.slice(contentStart, tagMatch.index);
        currentType = null;
      }
    }
  }

  const contentHtml = sections["bracegroupcontent"] ?? "";
  const labelHtml = sections["bracegrouplabel"] ?? "";

  return {
    type: "element",
    tagName: "div",
    properties: { "data-theseus-brace": "group" },
    children: [
      {
        type: "element",
        tagName: "div",
        properties: { "data-theseus-brace": "content" },
        children: parseSafeBlockHtml(contentHtml, urlTransform),
      },
      {
        type: "element",
        tagName: "div",
        properties: { "data-theseus-brace": "label" },
        children: parseSafeInlineHtml(labelHtml, urlTransform),
      },
    ],
  };
}

export function tryTransformBlockRaw(
  rawValue: string,
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
): any | null {
  const trimmed = rawValue.trim();

  // Standalone brace group (<div data-type="braceGroup">...</div>)
  const braceGroupEl = tryTransformBraceGroupRaw(trimmed, urlTransform);
  if (braceGroupEl) return braceGroupEl;

  // Standalone resized/aligned <img>
  const safeImg = parseSafeImgRaw(trimmed, urlTransform);
  if (safeImg) return safeImg;

  // Aligned or indented <p ...>...</p> or <h1..h6 ...>...</h1..h6>
  const blockMatch = trimmed.match(
    /^<(p|h[1-6])\b([^>]*)>([\s\S]*?)<\/\1>$/i,
  );
  if (blockMatch) {
    const tagName = blockMatch[1].toLowerCase();
    const attrs = parseTagAttrs(blockMatch[2]);
    const align = extractSafeAlign(attrs);
    const rawIndent = attrs["data-indent"];
    const indentNum = rawIndent ? parseInt(rawIndent, 10) : 0;
    const safeIndent =
      !isNaN(indentNum) && indentNum > 0 ? Math.min(indentNum, 8) : 0;
    if (align || safeIndent > 0) {
      const properties: Record<string, any> = {};
      if (align) properties.style = `text-align: ${align}`;
      if (safeIndent > 0) properties["data-indent"] = String(safeIndent);
      return {
        type: "element",
        tagName,
        properties,
        children: parseSafeInlineHtml(blockMatch[3], urlTransform),
      };
    }
  }

  return null;
}

/**
 * Lightweight zero-dependency rehype plugin for safe TipTap formatting round-trip:
 * supports underline (<u>), highlight (<mark> and ==...==), font-size (<span style="font-size: ...">),
 * aligned blocks (<p>/<h1-6 style="text-align: ...">), brace groups, resized <img>, and KaTeX math ($...$, $$...$$).
 * Non-allowlisted raw HTML is converted to plain text to prevent XSS.
 */
export function rehypeTheseusFormatting(
  urlTransform: UrlTransformFn = defaultSafeUrlTransform,
) {
  return function transform(tree: any) {
    const walkContainer = (node: any) => {
      if (!node || !Array.isArray(node.children)) return;
      const tag =
        node.type === "element" ? (node.tagName || "").toLowerCase() : "";
      if (tag === "code" || tag === "pre") return;

      // First convert any block-level allowlisted raw HTML nodes
      const mapped: any[] = [];
      for (const child of node.children) {
        if (child.type === "raw" && typeof child.value === "string") {
          const blockEl = tryTransformBlockRaw(child.value, urlTransform);
          if (blockEl) {
            mapped.push(blockEl);
            continue;
          }
        }
        mapped.push(child);
      }

      if (
        node.type === "root" ||
        tag === "blockquote" ||
        tag === "ul" ||
        tag === "ol" ||
        tag === "table" ||
        tag === "thead" ||
        tag === "tbody" ||
        tag === "tr"
      ) {
        node.children = mapped.map((child) => {
          if (child.type === "raw" && typeof child.value === "string") {
            return { type: "text", value: child.value };
          }
          walkContainer(child);
          return child;
        });
      } else {
        node.children = transformInlineChildren(mapped, false, urlTransform);
      }
    };

    walkContainer(tree);
  };
}
