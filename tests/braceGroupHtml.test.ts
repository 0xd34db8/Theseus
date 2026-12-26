import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeBasicEntities,
  parseSafeBlockHtml,
  serializeBraceGroupHtml,
  tryTransformBraceGroupRaw,
} from "@/lib/markdownHtml";

test("serializeBraceGroupHtml encodes LF and CRLF blank lines as &#10;", () => {
  const input =
    '<div data-type="braceGroup"><div data-type="braceGroupContent"><p>a\n\nb</p><p>c\r\n\r\nd</p></div><div data-type="braceGroupLabel">L1\nL2</div></div>';
  const encoded = serializeBraceGroupHtml(input);
  assert.equal(encoded.includes("\n"), false);
  assert.equal(encoded.includes("\r"), false);
  assert.equal(
    encoded,
    '<div data-type="braceGroup"><div data-type="braceGroupContent"><p>a&#10;&#10;b</p><p>c&#10;&#10;d</p></div><div data-type="braceGroupLabel">L1&#10;L2</div></div>',
  );
  assert.equal(decodeBasicEntities("a&#10;b&#x0a;c&amp;#10;d"), "a\nb\nc&#10;d");
});

test("tryTransformBraceGroupRaw parses lists, multiline labels, inline formatting, math, and decoded newlines", () => {
  const raw = serializeBraceGroupHtml(
    `<div data-type="BRACEGROUP"><div data-type="BraceGroupContent"><ul><li><p><strong>Point</strong> 1</p></li><li><p><em>Point</em> <code>2</code> with <a href="https://example.com">link</a></p></li></ul><p>line a\n\nline b</p></div><div data-type="braceGroupLabel">Top<br />Bottom <span data-type="mathNode" data-display="no" data-latex="x%5E2"></span></div></div>`,
  );

  const parsed = tryTransformBraceGroupRaw(raw);
  assert.ok(parsed);
  assert.equal(parsed.tagName, "div");
  assert.equal(parsed.properties["data-theseus-brace"], "group");

  const [contentNode, labelNode] = parsed.children;
  assert.equal(contentNode.properties["data-theseus-brace"], "content");
  assert.equal(contentNode.children[0].tagName, "ul");
  assert.equal(contentNode.children[0].children.length, 2);

  const secondLiP = contentNode.children[0].children[1].children[0];
  assert.equal(secondLiP.children[0].tagName, "em");
  assert.equal(secondLiP.children[2].tagName, "code");
  assert.equal(secondLiP.children[4].tagName, "a");
  assert.equal(secondLiP.children[4].properties.href, "https://example.com");

  // Encoded &#10;&#10; decoded back to raw newlines inside text node
  assert.equal(contentNode.children[1].children[0].value, "line a\n\nline b");

  // Multiline label with <br> and mathNode
  assert.equal(labelNode.properties["data-theseus-brace"], "label");
  assert.equal(labelNode.children[0].value, "Top");
  assert.equal(labelNode.children[1].tagName, "br");
  assert.equal(labelNode.children[2].value, "Bottom ");
  assert.equal(labelNode.children[3].tagName, "span");
  assert.equal(labelNode.children[3].properties["data-theseus-math"], "inline");
  assert.equal(labelNode.children[3].properties["data-latex"], "x^2");
});

test("tryTransformBraceGroupRaw escapes unsafe HTML and rejects dangerous URLs", () => {
  const xss =
    '<div data-type="braceGroup"><div data-type="braceGroupContent"><p><script>alert(1)</script><img src="x" onerror="alert(2)" /><a href="javascript:alert(3)">click</a><iframe srcdoc="<p>bad</p>"></iframe><custom-tag>ok</custom-tag></p></div><div data-type="braceGroupLabel"><a href="javascript:void(0)">bad</a></div></div>';

  const parsed = tryTransformBraceGroupRaw(xss);
  assert.ok(parsed);

  const elements: any[] = [];
  const walk = (node: any) => {
    if (!node) return;
    if (node.type === "element") {
      elements.push(node);
      for (const child of node.children || []) walk(child);
    }
  };
  walk(parsed);

  // Dangerous tags must never become element nodes
  const tagNames = new Set(elements.map((el) => el.tagName));
  assert.equal(tagNames.has("script"), false);
  assert.equal(tagNames.has("iframe"), false);
  assert.equal(tagNames.has("custom-tag"), false);
  assert.equal(tagNames.has("a"), false);

  // Dangerous attributes must never exist on any element node
  for (const el of elements) {
    const props = el.properties || {};
    assert.equal("onerror" in props, false);
    assert.equal("srcdoc" in props, false);
    assert.equal("href" in props, false);
  }

  // Only text nodes and the sanitized <img> remain inside <p>
  const pChildren = parsed.children[0].children[0].children;
  assert.ok(
    pChildren.every((c: any) => c.type === "text" || c.tagName === "img"),
  );
  const imgNode = pChildren.find((c: any) => c.tagName === "img");
  assert.deepEqual(imgNode?.properties, { src: "x" });
  const labelText = parsed.children[1].children
    .map((c: any) => c.value)
    .join("");
  assert.equal(labelText.includes("bad"), true);
});

test("parseSafeBlockHtml handles unclosed and mismatched tags without losing text", () => {
  const malformed = "<ul><li><p>First item<li><p>Second</p></ul>trailing";
  const nodes = parseSafeBlockHtml(malformed);
  const text = JSON.stringify(nodes);
  assert.equal(text.includes("First item"), true);
  assert.equal(text.includes("Second"), true);
  assert.equal(text.includes("trailing"), true);
});
