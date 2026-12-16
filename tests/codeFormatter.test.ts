import test from "node:test";
import assert from "node:assert/strict";
import { formatCode } from "@/lib/codeFormatter";

test("formatCode preserves empty or whitespace-only inputs", () => {
  assert.equal(formatCode("", "java"), "");
  assert.equal(formatCode("   \n  ", "js"), "   \n  ");
});

test("formatCode pretty-prints valid JSON and formats malformed JSON safely without throwing", () => {
  const formatted = formatCode('{"a":1,"b":[2,3]}', "json");
  assert.equal(formatted, '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}');

  const invalid = '{"a": 1,';
  assert.equal(formatCode(invalid, "json"), '{\n  "a": 1,');
});

test("formatCode formats Java/brace code preserving unary minus, generics, for loops, strings, and comments", () => {
  const messy = [
    "public class Main {",
    "public static void main(String[] args){",
    "List<Integer> nums = new ArrayList<>();",
    "int neg = -5;",
    "// a+b stays untouched",
    'String s = "a+b";',
    "for(int i=0;i<10;i++){",
    "int sum=a+b-neg;",
    "}",
    "}",
    "}",
  ].join("\n");

  const formatted = formatCode(messy, "java");
  assert.match(formatted, /List<Integer> nums = new ArrayList<>\(\);/);
  assert.match(formatted, /int neg = -5;/);
  assert.match(formatted, /\/\/ a\+b stays untouched/);
  assert.match(formatted, /String s = "a\+b";/);
  assert.match(formatted, /for \(int i = 0; i < 10; i\+\+\) \{/);
  assert.match(formatted, /int sum = a \+ b - neg;/);
});

test("formatCode preserves JS/TS destructuring braces, arrow functions, and template literals", () => {
  const messy = [
    "const fn=(items)=>{",
    "const {id,name}=items;",
    "const msg=`hello ${name}`;",
    "return id;",
    "};",
  ].join("\n");

  const formatted = formatCode(messy, "ts");
  assert.match(formatted, /const fn = \(items\) => \{/);
  assert.match(formatted, /const \{ id, name \} = items;/);
  assert.match(formatted, /const msg = `hello \$\{name\}`;/);
});

test("formatCode formats HTML block, void, inline, and pre raw-text elements", () => {
  const html =
    "<div><h1>Title</h1><p>Hello <strong>world</strong></p><br><pre>  keep\n    indent</pre></div>";
  const formatted = formatCode(html, "html");
  assert.ok(formatted.includes("<div>\n  <h1>Title</h1>"));
  assert.ok(formatted.includes("<p>Hello <strong>world</strong></p>"));
  assert.ok(formatted.includes("  <br>\n"));
  assert.ok(formatted.includes("<pre>  keep\n    indent</pre>"));
});

test("formatCode formats CSS, SQL, and Python cleanly", () => {
  const css = "body{color:red;margin:0;padding:8px;}";
  assert.equal(
    formatCode(css, "css"),
    "body {\n  color: red;\n  margin: 0;\n  padding: 8px;\n}",
  );

  const sql = "select id,name from users where active=1 order by name;";
  const sqlOut = formatCode(sql, "sql");
  assert.ok(sqlOut.startsWith("SELECT id, name"));
  assert.ok(sqlOut.includes("\nFROM users"));
  assert.ok(sqlOut.includes("\nWHERE active=1"));
  assert.ok(sqlOut.includes("\nORDER BY name;"));

  const py = "    def add(a,b):\n        return a+b";
  assert.equal(formatCode(py, "python"), "def add(a, b):\n    return a+b");
});
