const BRACE_LANGUAGES = new Set([
  "java",
  "c",
  "cpp",
  "c++",
  "cplusplus",
  "csharp",
  "cs",
  "javascript",
  "js",
  "jsx",
  "typescript",
  "ts",
  "tsx",
  "go",
  "rust",
  "kotlin",
  "swift",
  "php",
  "dart",
  "scala",
  "groovy",
  "graphql",
]);

const MARKUP_LANGUAGES = new Set(["html", "xml", "svg"]);
const CSS_LANGUAGES = new Set(["css", "scss", "less"]);
const PYTHON_LANGUAGES = new Set(["python", "py"]);

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const RAW_TEXT_HTML_TAGS = new Set(["pre", "script", "style", "textarea"]);
const BLOCK_HTML_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hgroup",
  "hr",
  "html",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

function normalizeNewlines(input: string): string {
  return input.replace(/\r\n?/g, "\n");
}

function normalizeCommonIndentation(
  code: string,
  tabSpaces: number,
  maxBlankLines: number,
): string {
  const spaceStr = " ".repeat(tabSpaces);
  const lines = normalizeNewlines(code).split("\n").map((line) =>
    line.replace(/\t/g, spaceStr).replace(/[ \t]+$/g, ""),
  );

  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length === 0) return "";

  let minIndent = Infinity;
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = line.match(/^ */);
    const len = match ? match[0].length : 0;
    if (len < minIndent) minIndent = len;
  }
  if (!Number.isFinite(minIndent)) minIndent = 0;

  const out: string[] = [];
  let blankRun = 0;
  for (const raw of lines) {
    if (!raw.trim()) {
      blankRun++;
      if (blankRun <= maxBlankLines) {
        out.push("");
      }
      continue;
    }
    blankRun = 0;
    out.push(raw.slice(minIndent));
  }
  return out.join("\n");
}

function formatJson(code: string): string {
  try {
    const parsed = JSON.parse(code);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return formatBraceLanguage(code, "json");
  }
}

function formatMarkup(code: string): string {
  const src = normalizeNewlines(code).trim();
  if (!src) return code;

  const tokens: Array<{ type: "tag" | "comment" | "decl" | "text"; raw: string }> =
    [];
  let i = 0;
  const n = src.length;

  while (i < n) {
    if (src[i] === "<") {
      if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        const closeIdx = end === -1 ? n : end + 3;
        tokens.push({ type: "comment", raw: src.slice(i, closeIdx) });
        i = closeIdx;
        continue;
      }
      if (src.startsWith("<!", i) || src.startsWith("<?", i)) {
        const closeMarker = src.startsWith("<?", i) ? "?>" : ">";
        const end = src.indexOf(closeMarker, i + 2);
        const closeIdx = end === -1 ? n : end + closeMarker.length;
        tokens.push({ type: "decl", raw: src.slice(i, closeIdx) });
        i = closeIdx;
        continue;
      }
      let j = i + 1;
      let quote: string | null = null;
      while (j < n) {
        const ch = src[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          j++;
          break;
        }
        j++;
      }
      const tagRaw = src.slice(i, j);
      tokens.push({ type: "tag", raw: tagRaw });
      i = j;

      const openMatch = tagRaw.match(/^<([a-zA-Z0-9:-]+)(?:[\s>]|$)/);
      if (openMatch && !tagRaw.endsWith("/>")) {
        const tagName = openMatch[1].toLowerCase();
        if (RAW_TEXT_HTML_TAGS.has(tagName)) {
          const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
          const rest = src.slice(i);
          const m = closeRe.exec(rest);
          if (m) {
            const inner = rest.slice(0, m.index);
            if (inner) tokens.push({ type: "text", raw: inner });
            tokens.push({
              type: "tag",
              raw: rest.slice(m.index, m.index + m[0].length),
            });
            i += m.index + m[0].length;
          }
        }
      }
      continue;
    }

    const nextTag = src.indexOf("<", i);
    const end = nextTag === -1 ? n : nextTag;
    tokens.push({ type: "text", raw: src.slice(i, end) });
    i = end;
  }

  const lines: string[] = [];
  let indent = 0;

  const isClosingTag = (raw: string) => /^<\//.test(raw);
  const getTagName = (raw: string) => {
    const m = raw.match(/^<\/?([a-zA-Z0-9:-]+)/);
    return m ? m[1].toLowerCase() : "";
  };
  const isSelfClosing = (raw: string) =>
    /\/>\s*$/.test(raw) || VOID_HTML_TAGS.has(getTagName(raw));

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];

    if (tok.type === "text") {
      const collapsed = tok.raw.replace(/\s+/g, " ").trim();
      if (collapsed) {
        lines.push(`${"  ".repeat(indent)}${collapsed}`);
      }
      continue;
    }

    if (tok.type === "comment" || tok.type === "decl") {
      const commentLines = tok.raw.split("\n").map((l) => l.trim());
      for (const cl of commentLines) {
        if (cl) lines.push(`${"  ".repeat(indent)}${cl}`);
      }
      continue;
    }

    // Tag
    const raw = tok.raw.trim();
    if (isClosingTag(raw)) {
      indent = Math.max(0, indent - 1);
      lines.push(`${"  ".repeat(indent)}${raw}`);
      continue;
    }

    const tagName = getTagName(raw);

    // Keep raw-text blocks untouched inside their tags
    if (RAW_TEXT_HTML_TAGS.has(tagName) && !isSelfClosing(raw)) {
      const next = tokens[idx + 1];
      const after = tokens[idx + 2];
      if (
        next?.type === "text" &&
        after?.type === "tag" &&
        isClosingTag(after.raw) &&
        getTagName(after.raw) === tagName
      ) {
        if (tagName === "pre") {
          lines.push(`${"  ".repeat(indent)}${raw}${next.raw}${after.raw.trim()}`);
        } else {
          const innerTrim = next.raw.trim();
          if (!innerTrim.includes("\n") && innerTrim.length <= 60) {
            lines.push(`${"  ".repeat(indent)}${raw}${innerTrim}${after.raw.trim()}`);
          } else {
            lines.push(`${"  ".repeat(indent)}${raw}`);
            const formattedInner =
              tagName === "style"
                ? formatCss(innerTrim)
                : formatBraceLanguage(innerTrim, "javascript");
            for (const il of formattedInner.split("\n")) {
              lines.push(il ? `${"  ".repeat(indent + 1)}${il}` : "");
            }
            lines.push(`${"  ".repeat(indent)}${after.raw.trim()}`);
          }
        }
        idx += 2;
        continue;
      }
    }

    // Compact inline-only elements like <h1>Title</h1> or <p>Hello <b>world</b></p>
    if (!isSelfClosing(raw)) {
      let closeIdx = -1;
      let inlineText = "";
      let validShortInline = true;
      let innerDepth = 0;

      for (let k = idx + 1; k < tokens.length; k++) {
        const candidate = tokens[k];
        if (candidate.type === "comment" || candidate.type === "decl") {
          validShortInline = false;
          break;
        }
        if (candidate.type === "text") {
          inlineText += candidate.raw.replace(/\s+/g, " ");
        } else {
          const cRaw = candidate.raw.trim();
          const cName = getTagName(cRaw);
          if (isClosingTag(cRaw)) {
            if (innerDepth === 0 && cName === tagName) {
              closeIdx = k;
              break;
            }
            if (BLOCK_HTML_TAGS.has(cName)) {
              validShortInline = false;
              break;
            }
            innerDepth--;
            inlineText += cRaw;
          } else {
            if (BLOCK_HTML_TAGS.has(cName)) {
              validShortInline = false;
              break;
            }
            if (!isSelfClosing(cRaw)) innerDepth++;
            inlineText += cRaw;
          }
        }
        if (inlineText.length > 72 || inlineText.includes("\n")) {
          validShortInline = false;
          break;
        }
      }

      if (validShortInline && closeIdx !== -1) {
        const compactInner = inlineText.trim();
        const closingRaw = tokens[closeIdx].raw.trim();
        lines.push(`${"  ".repeat(indent)}${raw}${compactInner}${closingRaw}`);
        idx = closeIdx;
        continue;
      }
    }

    lines.push(`${"  ".repeat(indent)}${raw}`);
    if (!isSelfClosing(raw)) {
      indent++;
    }
  }

  return lines.join("\n");
}

function formatCss(code: string): string {
  const src = normalizeNewlines(code).trim();
  if (!src) return code;

  const lines: string[] = [];
  let current = "";
  let indent = 0;
  let i = 0;
  const n = src.length;

  const flushLine = (extraIndent = 0) => {
    const trimmed = current.replace(/\s+/g, " ").trim();
    current = "";
    if (!trimmed) return;
    lines.push(`${"  ".repeat(Math.max(0, indent + extraIndent))}${trimmed}`);
  };

  while (i < n) {
    const ch = src[i];

    // Comments
    if (ch === "/" && src[i + 1] === "*") {
      flushLine();
      const end = src.indexOf("*/", i + 2);
      const closeIdx = end === -1 ? n : end + 2;
      const comment = src.slice(i, closeIdx).trim();
      for (const cl of comment.split("\n")) {
        const t = cl.trim();
        if (t) lines.push(`${"  ".repeat(indent)}${t}`);
      }
      i = closeIdx;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      current += src.slice(i, j);
      i = j;
      continue;
    }

    if (ch === "{") {
      const selector = current.replace(/\s+/g, " ").trim();
      current = "";
      lines.push(`${"  ".repeat(indent)}${selector ? `${selector} {` : "{"}`);
      indent++;
      i++;
      continue;
    }

    if (ch === "}") {
      const decl = current.replace(/\s+/g, " ").trim();
      current = "";
      if (decl) {
        lines.push(`${"  ".repeat(indent)}${normalizeCssDeclaration(decl)}`);
      }
      indent = Math.max(0, indent - 1);
      lines.push(`${"  ".repeat(indent)}}`);
      if (indent === 0) {
        lines.push("");
      }
      i++;
      continue;
    }

    if (ch === ";") {
      const decl = current.replace(/\s+/g, " ").trim();
      current = "";
      if (decl) {
        const formattedDecl = indent > 0 ? normalizeCssDeclaration(decl) : decl;
        lines.push(`${"  ".repeat(indent)}${formattedDecl};`);
      }
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  flushLine();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

function normalizeCssDeclaration(decl: string): string {
  // Preserve CSS variables and property: value spacing without corrupting functions like url(...)
  const colonIdx = decl.indexOf(":");
  if (colonIdx === -1) return decl;
  const prop = decl.slice(0, colonIdx).trim();
  const val = decl.slice(colonIdx + 1).trim();
  if (!prop || !val) return decl;
  // Do not split pseudo-selectors if any slipped in
  if (prop.includes("{") || prop.includes(">")) return decl;
  return `${prop}: ${val}`;
}

const SQL_CLAUSES = [
  "LEFT OUTER JOIN",
  "RIGHT OUTER JOIN",
  "FULL OUTER JOIN",
  "INNER JOIN",
  "LEFT JOIN",
  "RIGHT JOIN",
  "CROSS JOIN",
  "GROUP BY",
  "ORDER BY",
  "INSERT INTO",
  "DELETE FROM",
  "CREATE TABLE",
  "ALTER TABLE",
  "DROP TABLE",
  "UNION ALL",
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "ON",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "VALUES",
  "UPDATE",
  "SET",
  "UNION",
  "AND",
  "OR",
];

function formatSql(code: string): string {
  const src = normalizeNewlines(code).trim();
  if (!src) return code;

  // Tokenize strings, backtick/bracket identifiers, comments, and plain text
  const parts: Array<{ protected: boolean; text: string }> = [];
  let i = 0;
  const n = src.length;
  let plainBuf = "";

  const flushPlain = () => {
    if (plainBuf) {
      parts.push({ protected: false, text: plainBuf });
      plainBuf = "";
    }
  };

  while (i < n) {
    const ch = src[i];
    if (ch === "-" && src[i + 1] === "-") {
      flushPlain();
      const nl = src.indexOf("\n", i);
      const end = nl === -1 ? n : nl;
      parts.push({ protected: true, text: `\n${src.slice(i, end)}\n` });
      i = end + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      flushPlain();
      const end = src.indexOf("*/", i + 2);
      const closeIdx = end === -1 ? n : end + 2;
      parts.push({ protected: true, text: ` ${src.slice(i, closeIdx)} ` });
      i = closeIdx;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      flushPlain();
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (src[j] === "\\" || (src[j] === quote && src[j + 1] === quote)) {
          j += 2;
          continue;
        }
        if (src[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      parts.push({ protected: true, text: src.slice(i, j) });
      i = j;
      continue;
    }
    plainBuf += ch;
    i++;
  }
  flushPlain();

  // Protect clauses using placeholders on plain text segments
  const clauseRegex = new RegExp(
    `\\b(${SQL_CLAUSES.map((c) => c.replace(/\s+/g, "\\s+")).join("|")})\\b`,
    "gi",
  );

  const rebuilt = parts
    .map((p) => {
      if (p.protected) return p.text;
      let text = p.text.replace(/\s+/g, " ");
      text = text.replace(/\s*,\s*/g, ", ");
      text = text.replace(clauseRegex, (_, kw: string) => {
        const normalized = kw.replace(/\s+/g, " ").toUpperCase();
        if (normalized === "AND" || normalized === "OR") {
          return `\n  ${normalized}`;
        }
        if (normalized === "ON") {
          return `\n  ON`;
        }
        return `\n${normalized}`;
      });
      text = text.replace(/;\s*/g, ";\n\n");
      return text;
    })
    .join("");

  const lines = rebuilt
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/g, ""))
    .filter((l, idx, arr) => {
      if (l.trim() !== "") return true;
      return idx > 0 && arr[idx - 1].trim() !== "";
    });

  return lines.join("\n").trim();
}

type BraceTokenType =
  | "word"
  | "number"
  | "string"
  | "regex"
  | "lineComment"
  | "blockComment"
  | "preproc"
  | "punct"
  | "op"
  | "newline";

interface BraceToken {
  type: BraceTokenType;
  value: string;
}

const CONTROL_PARENS = new Set(["if", "for", "while", "switch", "catch"]);
const INLINE_BRACE_PREDECESSORS = new Set([
  "=",
  ":",
  "(",
  "[",
  ",",
  "return",
  "import",
  "export",
  "from",
  "const",
  "let",
  "var",
  "=>",
]);

function tokenizeBraceCode(src: string, lang: string): BraceToken[] {
  const tokens: BraceToken[] = [];
  const n = src.length;
  let i = 0;
  let atLineStart = true;

  const isJsLike =
    lang === "javascript" ||
    lang === "js" ||
    lang === "jsx" ||
    lang === "typescript" ||
    lang === "ts" ||
    lang === "tsx";

  const canStartRegex = () => {
    for (let k = tokens.length - 1; k >= 0; k--) {
      const t = tokens[k];
      if (t.type === "newline" || t.type === "lineComment" || t.type === "blockComment") {
        continue;
      }
      if (t.type === "word") {
        return ["return", "typeof", "case", "throw", "in", "of", "else", "yield", "await"].includes(
          t.value,
        );
      }
      if (t.type === "punct") {
        return ["(", "[", "{", ",", ";", ":"].includes(t.value);
      }
      if (t.type === "op") {
        return true;
      }
      return false;
    }
    return true;
  };

  while (i < n) {
    const ch = src[i];

    if (ch === "\n") {
      tokens.push({ type: "newline", value: "\n" });
      atLineStart = true;
      i++;
      continue;
    }

    if (ch === " " || ch === "\t") {
      i++;
      continue;
    }

    // Preprocessor directive (#include, #define, #region, etc.)
    if (atLineStart && ch === "#") {
      let j = i;
      while (j < n && src[j] !== "\n") {
        if (src[j] === "\\" && src[j + 1] === "\n") {
          j += 2;
          continue;
        }
        j++;
      }
      tokens.push({ type: "preproc", value: src.slice(i, j).trimEnd() });
      atLineStart = false;
      i = j;
      continue;
    }

    atLineStart = false;

    // Line comments
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      const end = nl === -1 ? n : nl;
      tokens.push({ type: "lineComment", value: src.slice(i, end).trimEnd() });
      i = end;
      continue;
    }

    // Block comments
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const closeIdx = end === -1 ? n : end + 2;
      tokens.push({ type: "blockComment", value: src.slice(i, closeIdx) });
      i = closeIdx;
      continue;
    }

    // Triple-quoted strings (Java text blocks, Kotlin/Scala/Dart)
    if (src.startsWith('"""', i)) {
      const end = src.indexOf('"""', i + 3);
      const closeIdx = end === -1 ? n : end + 3;
      tokens.push({ type: "string", value: src.slice(i, closeIdx) });
      i = closeIdx;
      continue;
    }

    // Quotes & template literals
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (quote === "`" && src[j] === "$" && src[j + 1] === "{") {
          // Skip template interpolation carefully
          j += 2;
          let depth = 1;
          while (j < n && depth > 0) {
            if (src[j] === "\\") {
              j += 2;
              continue;
            }
            if (src[j] === "{") depth++;
            else if (src[j] === "}") depth--;
            j++;
          }
          continue;
        }
        if (src[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ type: "string", value: src.slice(i, j) });
      i = j;
      continue;
    }

    // JS/TS regex literals
    if (isJsLike && ch === "/" && src[i + 1] !== "/" && src[i + 1] !== "*" && canStartRegex()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && src[j] !== "\n") {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "[") inClass = true;
        else if (src[j] === "]" && inClass) inClass = false;
        else if (src[j] === "/" && !inClass) {
          j++;
          while (j < n && /[a-z]/i.test(src[j])) j++;
          closed = true;
          break;
        }
        j++;
      }
      if (closed) {
        tokens.push({ type: "regex", value: src.slice(i, j) });
        i = j;
        continue;
      }
    }

    // Identifiers / keywords
    if (/[a-zA-Z_$@]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_$]/.test(src[j])) j++;
      tokens.push({ type: "word", value: src.slice(i, j) });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxXoObB._eE]/.test(src[j])) {
        if ((src[j] === "e" || src[j] === "E") && (src[j + 1] === "+" || src[j + 1] === "-")) {
          j += 2;
          continue;
        }
        j++;
      }
      tokens.push({ type: "number", value: src.slice(i, j) });
      i = j;
      continue;
    }

    // Punctuation
    if ("{}()[];,.".includes(ch)) {
      if (src.startsWith("...", i)) {
        tokens.push({ type: "op", value: "..." });
        i += 3;
        continue;
      }
      tokens.push({ type: "punct", value: ch });
      i++;
      continue;
    }

    // Multi-char operators
    const threeChar = src.slice(i, i + 3);
    if (["===", "!==", ">>>", "<<=", ">>=", "??=", "&&=", "||="].includes(threeChar)) {
      tokens.push({ type: "op", value: threeChar });
      i += 3;
      continue;
    }
    const twoChar = src.slice(i, i + 2);
    if (
      [
        "==",
        "!=",
        "<=",
        ">=",
        "=>",
        "->",
        "::",
        "&&",
        "||",
        "??",
        "++",
        "--",
        "+=",
        "-=",
        "*=",
        "/=",
        "%=",
        "&=",
        "|=",
        "^=",
        "<<",
        ">>",
        "?.",
        "**",
      ].includes(twoChar)
    ) {
      tokens.push({ type: "op", value: twoChar });
      i += 2;
      continue;
    }

    tokens.push({ type: "op", value: ch });
    i++;
  }

  return tokens;
}

function tryMeasureInlineBraceGroup(
  tokens: BraceToken[],
  openIdx: number,
): { closeIdx: number; text: string } | null {
  const prevSignificant = (() => {
    for (let k = openIdx - 1; k >= 0; k--) {
      if (tokens[k].type !== "newline") return tokens[k];
    }
    return null;
  })();

  const isInlineContext =
    prevSignificant &&
    INLINE_BRACE_PREDECESSORS.has(prevSignificant.value);

  // Also allow empty `{}` anywhere
  let nextSignificantIdx = openIdx + 1;
  while (
    nextSignificantIdx < tokens.length &&
    tokens[nextSignificantIdx].type === "newline"
  ) {
    nextSignificantIdx++;
  }
  if (tokens[nextSignificantIdx]?.value === "}") {
    return { closeIdx: nextSignificantIdx, text: "{}" };
  }

  if (!isInlineContext) return null;

  let parts: string[] = [];
  let prevTok: BraceToken | null = null;
  for (let k = openIdx + 1; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type === "newline") continue;
    if (t.type === "lineComment" || t.type === "blockComment" || t.type === "preproc") {
      return null;
    }
    if (t.value === "{" || t.value === ";") {
      return null;
    }
    if (t.value === "}") {
      const joined = parts.join("").trim();
      if (joined.length <= 56) {
        return { closeIdx: k, text: `{ ${joined} }` };
      }
      return null;
    }

    const piece = formatInlineJoin(prevTok, t);
    parts.push(piece);
    prevTok = t;
    if (parts.join("").length > 60) return null;
  }
  return null;
}

function formatInlineJoin(prev: BraceToken | null, curr: BraceToken): string {
  if (!prev) return curr.value;
  if (curr.value === "," || curr.value === ";") return curr.value;
  if (prev.value === ",") return ` ${curr.value}`;
  if (prev.value === ":") return ` ${curr.value}`;
  if (curr.value === ":") return ":";
  if (prev.value === "." || curr.value === "." || prev.value === "::" || curr.value === "::") {
    return curr.value;
  }
  if (prev.value === "(" || prev.value === "[" || curr.value === ")" || curr.value === "]") {
    return curr.value;
  }
  if (curr.value === "(" && (prev.type !== "word" || !CONTROL_PARENS.has(prev.value))) {
    return curr.value;
  }
  if (prev.value === "++" || prev.value === "--" || curr.value === "++" || curr.value === "--") {
    return curr.value;
  }
  if (prev.value === "!" || prev.value === "~") return curr.value;
  if (prev.type === "word" && curr.type === "word") return ` ${curr.value}`;
  if (curr.type === "op" || prev.type === "op") {
    if (prev.value === "<" || curr.value === "<" || curr.value === ">") {
      return curr.value;
    }
    return ` ${curr.value}`;
  }
  return ` ${curr.value}`;
}

function formatBlockComment(raw: string, indent: number): string[] {
  if (!raw.includes("\n")) {
    return [`${"  ".repeat(indent)}${raw}`];
  }
  const rawLines = raw.split("\n");
  const out: string[] = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    const trimmed = rawLines[idx].trim();
    if (idx === 0) {
      out.push(`${"  ".repeat(indent)}${trimmed}`);
    } else if (trimmed.startsWith("*")) {
      out.push(`${"  ".repeat(indent)} ${trimmed}`);
    } else {
      out.push(`${"  ".repeat(indent)}${trimmed}`);
    }
  }
  return out;
}

function formatBraceLanguage(code: string, lang: string): string {
  const src = normalizeNewlines(code).trim();
  if (!src) return code;

  const tokens = tokenizeBraceCode(src, lang);
  const lines: string[] = [];
  let currentLine = "";
  let indent = 0;
  let parenDepth = 0;
  let switchDepthStack: number[] = [];
  let pendingNewlineAfterPrev = false;
  let blankLinesSeen = 0;
  let lastLineTok: BraceToken | null = null;
  let prevSignificantTok = null as BraceToken | null;
  let prevPrevSignificantTok = null as BraceToken | null;
  let genericDepth = 0;

  const currentIndentSpaces = (extraOffset = 0) =>
    "  ".repeat(Math.max(0, indent + extraOffset));

  const pushCurrentLine = (extraOffset = 0) => {
    const trimmed = currentLine.trimEnd();
    currentLine = "";
    lastLineTok = null;
    if (!trimmed) return;
    lines.push(`${currentIndentSpaces(extraOffset)}${trimmed}`);
  };

  const appendTokenText = (tok: BraceToken) => {
    if (!currentLine) {
      currentLine = tok.value;
      lastLineTok = tok;
      return;
    }

    const prev = lastLineTok!;
    let needSpace = true;

    if (
      tok.value === "," ||
      tok.value === ";" ||
      tok.value === ")" ||
      tok.value === "]" ||
      tok.value === "." ||
      prev.value === "." ||
      prev.value === "::" ||
      tok.value === "::" ||
      prev.value === "?." ||
      tok.value === "?." ||
      prev.value === "(" ||
      prev.value === "[" ||
      tok.value === "[" ||
      prev.value === "!" ||
      prev.value === "~" ||
      prev.value === "@" ||
      tok.value === "++" ||
      tok.value === "--" ||
      prev.value === "++" ||
      prev.value === "--"
    ) {
      needSpace = false;
    } else if (tok.value === "(") {
      needSpace =
        prev.type === "word"
          ? CONTROL_PARENS.has(prev.value) || prev.value === "return"
          : prev.type === "op" && prev.value !== "!" && prev.value !== ">";
    } else if (tok.value === ":") {
      needSpace = prev.value === "?";
    } else if (prev.value === ":" && tok.type !== "newline") {
      needSpace = true;
    } else if (
      prev.value === "<" &&
      ((tok.type === "word" && /^[A-Z?]/.test(tok.value)) || tok.value === "?" || tok.value === ">")
    ) {
      needSpace = false;
    } else if (
      prev.type === "word" &&
      /^[A-Z]/.test(prev.value) &&
      tok.value === "<"
    ) {
      needSpace = false;
    } else if (tok.value === ">" && genericDepth > 0) {
      needSpace = false;
    } else if (prev.value === ">" && (tok.value === "(" || tok.value === "," || tok.value === ";")) {
      needSpace = false;
    } else if (
      (prev.value === "-" || prev.value === "+") &&
      (tok.type === "number" || tok.type === "word")
    ) {
      // Distinguish unary -x / +1 from binary a - b using the token before +/-
      const beforeSign = prevPrevSignificantTok;
      const isUnary =
        !beforeSign ||
        beforeSign.type === "op" ||
        (beforeSign.type === "punct" &&
          ["(", "[", "{", ",", ";", ":"].includes(beforeSign.value)) ||
        (beforeSign.type === "word" &&
          ["return", "case", "throw", "else"].includes(beforeSign.value));
      needSpace = !isUnary;
    } else if (prev.value === "*" && tok.type === "word") {
      needSpace = false;
    }

    currentLine += (needSpace ? " " : "") + tok.value;
    lastLineTok = tok;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.type === "newline") {
      blankLinesSeen++;
      if (parenDepth === 0 && currentLine) {
        // Keep line continuation if last token is an operator or opening delimiter
        const tail = lastLineTok?.value;
        if (
          tail &&
          !["&&", "||", "+", "-", "*", "/", "=", "?", ":", "=>", "->", "."].includes(
            tail,
          ) &&
          !["(", "[", ","].includes(tail)
        ) {
          pushCurrentLine();
        }
      } else if (
        parenDepth === 0 &&
        !currentLine &&
        blankLinesSeen === 2 &&
        lines.length > 0 &&
        lines[lines.length - 1] !== ""
      ) {
        lines.push("");
      }
      pendingNewlineAfterPrev = true;
      continue;
    }

    blankLinesSeen = 0;

    if (tok.type === "preproc") {
      pushCurrentLine();
      lines.push(tok.value);
      pendingNewlineAfterPrev = false;
      continue;
    }

    if (tok.type === "lineComment") {
      if (currentLine && !pendingNewlineAfterPrev) {
        currentLine += `  ${tok.value}`;
        pushCurrentLine();
      } else {
        pushCurrentLine();
        lines.push(`${currentIndentSpaces()}${tok.value}`);
      }
      pendingNewlineAfterPrev = false;
      continue;
    }

    if (tok.type === "blockComment") {
      if (tok.value.includes("\n")) {
        pushCurrentLine();
        lines.push(...formatBlockComment(tok.value, indent));
      } else if (currentLine && !pendingNewlineAfterPrev) {
        currentLine += ` ${tok.value}`;
      } else {
        pushCurrentLine();
        currentLine = tok.value;
        lastLineTok = tok;
      }
      pendingNewlineAfterPrev = false;
      continue;
    }

    pendingNewlineAfterPrev = false;

    if (tok.value === "(") parenDepth++;
    if (tok.value === ")") parenDepth = Math.max(0, parenDepth - 1);

    if (tok.value === "{") {
      const inlineGroup = tryMeasureInlineBraceGroup(tokens, i);
      if (inlineGroup) {
        const inlineTok: BraceToken = { type: "punct", value: inlineGroup.text };
        if (currentLine && lastLineTok && lastLineTok.value !== "(" && lastLineTok.value !== "[") {
          currentLine += " " + inlineGroup.text;
        } else {
          currentLine += inlineGroup.text;
        }
        lastLineTok = inlineTok;
        prevPrevSignificantTok = prevSignificantTok;
        prevSignificantTok = inlineTok;
        i = inlineGroup.closeIdx;
        continue;
      }

      if (prevSignificantTok?.value === ")") {
        // Check if switch(...) {
        let pDepth = 0;
        for (let k = i - 1; k >= 0; k--) {
          if (tokens[k].value === ")") pDepth++;
          else if (tokens[k].value === "(") {
            pDepth--;
            if (pDepth === 0) {
              if (tokens[k - 1]?.value === "switch") {
                switchDepthStack.push(indent + 1);
              }
              break;
            }
          }
        }
      }

      if (currentLine) {
        currentLine += " {";
        pushCurrentLine();
      } else {
        lines.push(`${currentIndentSpaces()}{`);
      }
      indent++;
      prevPrevSignificantTok = prevSignificantTok;
      prevSignificantTok = tok;
      continue;
    }

    if (tok.value === "}") {
      pushCurrentLine();
      if (
        switchDepthStack.length > 0 &&
        switchDepthStack[switchDepthStack.length - 1] === indent
      ) {
        switchDepthStack.pop();
      }
      indent = Math.max(0, indent - 1);

      // Look ahead for else / catch / finally / while / ; / , / )
      let nextIdx = i + 1;
      while (nextIdx < tokens.length && tokens[nextIdx].type === "newline") {
        nextIdx++;
      }
      const nextTok = tokens[nextIdx];
      if (
        nextTok &&
        nextTok.type === "word" &&
        ["else", "catch", "finally", "while"].includes(nextTok.value)
      ) {
        currentLine = "}";
        lastLineTok = tok;
      } else if (nextTok && (nextTok.value === ";" || nextTok.value === "," || nextTok.value === ")")) {
        currentLine = "}";
        lastLineTok = tok;
      } else {
        lines.push(`${currentIndentSpaces()}}`);
      }
      prevPrevSignificantTok = prevSignificantTok;
      prevSignificantTok = tok;
      continue;
    }

    if (tok.value === ";" && parenDepth === 0) {
      currentLine += ";";
      // Keep trailing same-line comment on this line before flushing
      let k = i + 1;
      if (tokens[k]?.type === "lineComment") {
        currentLine += `  ${tokens[k].value}`;
        i = k;
      }
      pushCurrentLine();
      prevPrevSignificantTok = prevSignificantTok;
      prevSignificantTok = tok;
      continue;
    }

    // Outdent case / default labels by 1 inside switch
    if (
      tok.value === ":" &&
      switchDepthStack.length > 0 &&
      indent === switchDepthStack[switchDepthStack.length - 1] &&
      /^(case\b|default$)/.test(currentLine.trim())
    ) {
      currentLine += ":";
      pushCurrentLine(-1);
      prevPrevSignificantTok = prevSignificantTok;
      prevSignificantTok = tok;
      continue;
    }

    if (tok.type === "word" && tok.value === "else" && lastLineTok?.value === "}") {
      currentLine += " else";
      lastLineTok = tok;
      prevPrevSignificantTok = prevSignificantTok;
      prevSignificantTok = tok;
      continue;
    }

    appendTokenText(tok);

    if (
      tok.value === "<" &&
      prevSignificantTok !== null &&
      prevSignificantTok.type === "word" &&
      /^[A-Z]/.test(prevSignificantTok.value)
    ) {
      genericDepth++;
    } else if (tok.value === ">" && genericDepth > 0) {
      genericDepth--;
    } else if (tok.value === ";" || tok.value === "{" || tok.value === "}") {
      genericDepth = 0;
    }

    prevPrevSignificantTok = prevSignificantTok;
    prevSignificantTok = tok;
  }

  pushCurrentLine();
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

function formatPython(code: string): string {
  const base = normalizeCommonIndentation(code, 4, 2);
  if (!base) return "";

  return base
    .split("\n")
    .map((line) => {
      const leadMatch = line.match(/^ */);
      const lead = leadMatch ? leadMatch[0] : "";
      const body = line.slice(lead.length);
      if (!body || body.startsWith("#")) return line;

      // Normalize comma spacing outside strings/comments
      let out = "";
      let i = 0;
      const n = body.length;
      while (i < n) {
        const ch = body[i];
        if (ch === "#") {
          out += body.slice(i);
          break;
        }
        if (ch === '"' || ch === "'") {
          const triple = body.slice(i, i + 3) === ch.repeat(3);
          const delim = triple ? ch.repeat(3) : ch;
          let j = i + delim.length;
          while (j < n) {
            if (body[j] === "\\") {
              j += 2;
              continue;
            }
            if (body.startsWith(delim, j)) {
              j += delim.length;
              break;
            }
            j++;
          }
          out += body.slice(i, j);
          i = j;
          continue;
        }
        if (ch === ",") {
          out = out.replace(/ +$/, "") + ",";
          i++;
          while (i < n && body[i] === " ") i++;
          if (i < n && body[i] !== ")" && body[i] !== "]" && body[i] !== "}") {
            out += " ";
          }
          continue;
        }
        out += ch;
        i++;
      }
      return lead + out.replace(/[ \t]+$/g, "");
    })
    .join("\n");
}

/**
 * Formats (beautifies) fenced code block contents using language-aware indentation and spacing rules.
 */
export function formatCode(code: string, language?: string): string {
  if (!code || !code.trim()) return code;
  const lang = (language || "").trim().toLowerCase();

  if (lang === "json") {
    return formatJson(code);
  }
  if (MARKUP_LANGUAGES.has(lang)) {
    return formatMarkup(code);
  }
  if (CSS_LANGUAGES.has(lang)) {
    return formatCss(code);
  }
  if (lang === "sql") {
    return formatSql(code);
  }
  if (BRACE_LANGUAGES.has(lang)) {
    return formatBraceLanguage(code, lang);
  }
  if (PYTHON_LANGUAGES.has(lang)) {
    return formatPython(code);
  }

  return normalizeCommonIndentation(code, 2, 1);
}
