import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PATTERNS, filterPatterns, majorOf, detectTailwindMajor, scanContent, collectFiles, isInside, isScannable } from "../dist/scanner.js";

const LAYOUT = filterPatterns(PATTERNS, { enforceI18n: false, tailwindMajor: 3 });
const LAYOUT_V4 = filterPatterns(PATTERNS, { enforceI18n: false, tailwindMajor: 4 });
const flagged = (src, patterns = LAYOUT) => scanContent(src, patterns).length > 0;

test("flags physical CSS (kebab-case)", () => {
  for (const src of [
    ".a { margin-left: 4px; }",
    ".a { padding-right: 4px; }",
    ".a { border-left-width: 1px; }",
    ".a { border-top-left-radius: 4px; }",
    ".a { left: 0; }",
    ".a { text-align: right; }",
    ".a { float: left; }",
    "* { margin-left: 0 }",
  ]) assert.ok(flagged(src), src);
});

test("flags camelCase inline styles / React Native", () => {
  for (const src of [
    "const s = { marginLeft: 8 };",
    "<div style={{ paddingRight: '12px' }} />",
    "const s = { borderLeftWidth: 1 };",
    "const s = { borderTopRightRadius: 4 };",
    "const s = { textAlign: 'left' };",
    "const s = { position: 'absolute', right: 0 };",
  ]) assert.ok(flagged(src), src);
});

test("flags physical Tailwind classes, including variants and keywords", () => {
  for (const src of [
    '<div className="ml-4" />',
    '<div className="ml-auto" />',
    '<div className="pl-px" />',
    '<div className="-mr-2" />',
    '<div className="md:pl-4" />',
    '<div className="!pr-2" />',
    '<div className="left-0" />',
    '<div className="-right-1/2" />',
    '<div className="text-left" />',
    '<div className="float-right" />',
    '<div className="rounded-l-lg" />',
    '<div className="rounded-tl" />',
    '<div className="border-l" />',
    '<div className="border-r-2" />',
    '<div className="scroll-ml-4" />',
    "<div class=\"ml-4\"></div>",
  ]) assert.ok(flagged(src), src);
});

test("flags space-x-* / divide-x-* without rtl:*-reverse", () => {
  for (const src of [
    '<div className="flex space-x-4" />',
    '<div className="flex space-x-2 md:space-x-6" />',
    '<div className="divide-x" />',
    '<div className="divide-x-2" />',
    '<div className="flex space-x-4 divide-x-2" />',
    '<div className="flex space-x-4 rtl:divide-x-reverse" />',
    '<div className="divide-x-2 rtl:space-x-reverse" />',
  ]) assert.ok(flagged(src), src);
});

test("does not flag space-x-* / divide-x-* with rtl:*-reverse", () => {
  for (const src of [
    '<div className="flex space-x-4 rtl:space-x-reverse" />',
    '<div className="rtl:space-x-reverse flex space-x-4" />',
    '<div className="divide-x rtl:divide-x-reverse" />',
    '<div className="divide-x-2 rtl:divide-x-reverse" />',
    '<div className="divide-x-reverse" />',
    '<div className="flex space-x-4 rtl:space-x-reverse divide-x-2 rtl:divide-x-reverse" />',
  ]) assert.equal(flagged(src), false, src);
});

test("space-x-* / divide-x-* are not flagged on Tailwind v4, reverse class is", () => {
  for (const src of [
    '<div className="flex space-x-4" />',
    '<div className="divide-x-2" />',
  ]) assert.equal(flagged(src, LAYOUT_V4), false, src);
  for (const src of [
    '<div className="flex space-x-4 rtl:space-x-reverse" />',
    '<div className="divide-x-2 rtl:divide-x-reverse" />',
  ]) assert.ok(flagged(src, LAYOUT_V4), src);
});

test("unknown Tailwind version skips both space-x / divide-x checks", () => {
  const unknown = filterPatterns(PATTERNS, { enforceI18n: false, tailwindMajor: null });
  for (const src of [
    '<div className="flex space-x-4" />',
    '<div className="divide-x-2" />',
    '<div className="flex space-x-4 rtl:space-x-reverse" />',
  ]) assert.equal(flagged(src, unknown), false, src);
  assert.ok(flagged('<div className="ml-4" />', unknown), "other Tailwind checks still run");
});

test("majorOf reads versions and ranges", () => {
  for (const [spec, major] of [
    ["3.4.1", 3], ["^3.4.1", 3], ["~4.0.0", 4], [">=3.3.0", 3], ["4.0.0-beta.1", 4], ["v4", 4], ["4", 4],
    ["npm:tailwindcss@^3.4.0", 3], ["workspace:^4.1.0", 4],
    ["latest", null], ["*", null], ["workspace:*", null], ["github:tailwindlabs/tailwindcss", null], [undefined, null], [4, null],
  ]) assert.equal(majorOf(spec), major, String(spec));
});

async function tree(files) {
  const dir = await mkdtemp(join(tmpdir(), "rtlify-tw-"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

test("detectTailwindMajor reads package.json, installed version, and walks up", async () => {
  const cases = [
    [{ "package.json": { devDependencies: { tailwindcss: "^3.4.1" } } }, ".", 3],
    [{ "package.json": { dependencies: { tailwindcss: "^4.1.0" } } }, ".", 4],
    [{ "package.json": { devDependencies: { tailwindcss: "latest", "@tailwindcss/vite": "latest" } } }, ".", 4],
    [{ "package.json": { devDependencies: { "@tailwindcss/postcss": "^4.0.0" } } }, ".", 4],
    [{ "package.json": { peerDependencies: { tailwindcss: "^3.0.0" } } }, ".", 3],
    // Installed version beats a vague declared range.
    [{ "package.json": { devDependencies: { tailwindcss: "latest" } }, "node_modules/tailwindcss/package.json": { version: "3.4.17" } }, ".", 3],
    // Monorepo: run from a sub-package, Tailwind hoisted to the root.
    [{ "package.json": { private: true }, "node_modules/tailwindcss/package.json": { version: "4.1.3" }, "apps/web/package.json": { name: "web" }, "apps/web/src/a.tsx": "" }, "apps/web/src", 4],
    // Unknown.
    [{ "package.json": { devDependencies: { tailwindcss: "latest" } } }, ".", null],
    [{ "package.json": "{not json" }, ".", null],
    [{ "src/a.tsx": "" }, "src", null],
  ];
  for (const [files, sub, expected] of cases) {
    const dir = await tree(files);
    try {
      assert.equal(await detectTailwindMajor(join(dir, sub)), expected, JSON.stringify(files));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("space-x / divide-x boundaries and zero sizes are not flagged", () => {
  for (const src of [
    '<div className="divide-xyz" />',
    '<div className="my-space-x-4" />',
    ".space-x-4 { color: red; }",
    '<div className="flex space-x-0" />',
    '<div className="divide-x-0" />',
  ]) assert.equal(flagged(src), false, src);
  assert.ok(flagged('<div className="flex space-x-0.5" />'));
});

test("scans export lines", () => {
  assert.ok(flagged('export const Btn = () => <div className="ml-4 text-left">x</div>;'));
});

test("does not flag logical equivalents", () => {
  for (const src of [
    '<div className="ms-4 me-auto ps-2 pe-px start-0 end-0 text-start float-end rounded-s-lg border-s-2" />',
    ".a { margin-inline-start: 4px; inset-inline-end: 0; text-align: start; }",
    "const s = { marginStart: 8, paddingEnd: 4, textAlign: 'auto' };",
  ]) assert.equal(flagged(src), false, src);
});

test("avoids common false positives", () => {
  for (const src of [
    "const side = isRtl ? left : right;",
    "const x = cond ? left : 0;",
    ".a { --gutter-left: 4px; }",
    "import { marginLeft } from './styles';",
    "// margin-left: 4px",
    " * margin-left is bad",
    "/* ml-4 */",
    "<!-- ml-4 -->",
    'const leftover = 1; const sleft = { aleft: 1 };',
    'const url = "https://example.com"; // ml-4',
  ]) assert.equal(flagged(src), false, src);
});

test("keeps classes after URLs on the same line", () => {
  assert.ok(flagged('<a href="https://example.com" className="ml-4">x</a>'));
});

test("handles CRLF line endings", () => {
  const v = scanContent("const a = 1;\r\n<div className=\"ml-4\" />\r\n", LAYOUT);
  assert.equal(v.length, 1);
  assert.equal(v[0].line, 2);
  assert.ok(!v[0].content.includes("\r"));
});

test("supports ignore comments", () => {
  assert.equal(flagged('<div className="ml-4" /> {/* rtlify-ignore */}'), false);
  assert.equal(flagged('const s = { left: 0 }; // rtlify-ignore'), false);
  assert.equal(flagged('// rtlify-ignore-next-line\n<div className="ml-4" />'), false);
  assert.equal(flagged('/* rtlify-ignore-file */\n<div className="ml-4" />'), false);
  assert.ok(flagged('// rtlify-ignore-next-line\nconst a = 1;\n<div className="ml-4" />'));
});

test("hardcoded Hebrew/Arabic only in i18n mode", () => {
  const src = "<p>שלום עולם</p>\n<p>مرحبا</p>";
  assert.equal(scanContent(src, LAYOUT).length, 0);
  assert.equal(scanContent(src, PATTERNS).length, 2);
});

test("flags standalone JSX text lines only in i18n mode", () => {
  const src = [
    "const greeting = (",
    "  <>",
    "    <p>",
    "",
    "       ברוכים הבאים   ",
    "      שלום עולם",
    "    </p>",
    "    <Label",
    '      greeting="welcome"',
    "    >",
    "\tمرحبا بالعالم\t",
    "    </Label>",
    "  </>",
    ");",
  ].join("\r\n");
  const i18n = filterPatterns(PATTERNS, { enforceI18n: true, tailwindMajor: null });
  assert.deepEqual(scanContent(src, i18n).map(({ line, content, category }) => [line, content, category]), [
    [5, "ברוכים הבאים", "Hardcoded Hebrew"],
    [6, "שלום עולם", "Hardcoded Hebrew"],
    [11, "مرحبا بالعالم", "Hardcoded Arabic"],
  ]);
  assert.deepEqual(scanContent(src, LAYOUT), []);
});

test("distinguishes standalone JSX text from comments and translation calls", () => {
  const i18n = filterPatterns(PATTERNS, { enforceI18n: true, tailwindMajor: null });
  for (const src of [
    "const note = 0; // return <p>\nשלום עולם",
    "const note = 0; /*\n  <p>\n  שלום עולם\n  </p>\n*/",
    "<!--\n<p>\nمرحبا بالعالم\n</p>\n-->",
    "<p>\n  {/*\n    <strong>\n    ברוכים הבאים\n    </strong>\n  */}\n</p>",
    '<p>\n  {t(\n    "שלום עולם"\n  )}\n</p>',
    "const slogan = t(\x60\n  <p>\n  مرحبا بالعالم\n  </p>\n\x60);",
  ]) assert.deepEqual(scanContent(src, i18n), [], src);

  const afterComment = "<p>\n  {/* comment */}\n  שלום עולם\n</p>";
  assert.deepEqual(scanContent(afterComment, i18n).map(({ line }) => line), [3]);
});

test("flags JSX text lines that also hold an expression (#11)", () => {
  const i18n = filterPatterns(PATTERNS, { enforceI18n: true, tailwindMajor: null });
  const lines = (src) => scanContent(src, i18n).map(({ line, category }) => [line, category]);
  assert.deepEqual(lines("<p>\n  שלום {name}\n</p>"), [[2, "Hardcoded Hebrew"]]);
  assert.deepEqual(lines("<p>\n  {count} مرحبا بالعالم\n</p>"), [[2, "Hardcoded Arabic"]]);
  assert.deepEqual(lines("<p>\n  שלום {user.first} ו{user.last}\n  ברוכים הבאים\n</p>"), [
    [2, "Hardcoded Hebrew"],
    [3, "Hardcoded Hebrew"],
  ]);
  assert.deepEqual(lines("<p>\n  שלום {format({ name })}\n</p>"), [[2, "Hardcoded Hebrew"]]);
  assert.deepEqual(scanContent("<p>\n  שלום {name}\n</p>", LAYOUT), []);
});

test("leaves expression-only and translation lines inside JSX unflagged", () => {
  const i18n = filterPatterns(PATTERNS, { enforceI18n: true, tailwindMajor: null });
  for (const src of [
    "<p>\n  {t('greeting')}\n</p>",
    "<p>\n  {t('greeting')} {t('name')}\n</p>",
    "<p>\n  {name}\n</p>",
    '<p>\n  {t("greeting", { name: "שלום" })}\n</p>',
    "<p>\n  {\n    name\n  }\n</p>",
  ]) assert.deepEqual(scanContent(src, i18n), [], src);
});

test("does not infer JSX text after closing tags, self-closing tags, or comparisons", () => {
  const i18n = filterPatterns(PATTERNS, { enforceI18n: true, tailwindMajor: null });
  for (const src of [
    "<Icon />\nשלום עולם",
    "<Icon\n  size={16}\n/>\nשלום עולם",
    "</p>\nمرحبا بالعالم",
    "const limit = first >\nأربعة;",
  ]) assert.deepEqual(scanContent(src, i18n), [], src);
});

test("flags JSX text after a self-closing tag inside an open element", () => {
  const i18n = filterPatterns(PATTERNS, { enforceI18n: true, tailwindMajor: null });
  const src = [
    "<p>",
    "  שורה א",
    "  <br />",
    "  שורה ב",
    "  <Icon",
    '    name="x"',
    "  />",
    "  שורה ג",
    "</p>",
  ].join("\n");
  assert.deepEqual(scanContent(src, i18n).map(({ line, content, category }) => [line, content, category]), [
    [2, "שורה א", "Hardcoded Hebrew"],
    [4, "שורה ב", "Hardcoded Hebrew"],
    [8, "שורה ג", "Hardcoded Hebrew"],
  ]);
});

test("isInside works for nested, equal and outside paths", () => {
  const root = join(tmpdir(), "proj");
  assert.ok(isInside(root, root));
  assert.ok(isInside(root, join(root, "src", "a.ts")));
  assert.equal(isInside(root, join(tmpdir(), "proj-other", "a.ts")), false);
  assert.equal(isInside(root, tmpdir()), false);
});

test("isScannable filters extensions", () => {
  for (const f of ["a.ts", "a.tsx", "a.jsx", "a.mjs", "a.css", "a.scss", "a.vue", "a.svelte", "a.astro", "a.html"]) assert.ok(isScannable(f), f);
  for (const f of ["a.d.ts", "a.min.js", "a.min.css", "a.json", "a.md"]) assert.equal(isScannable(f), false, f);
});

test("collectFiles walks the tree, skips build dirs, accepts path args", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rtlify-"));
  try {
    await mkdir(join(dir, "src", "nested"), { recursive: true });
    await mkdir(join(dir, "node_modules", "x"), { recursive: true });
    await mkdir(join(dir, "dist"), { recursive: true });
    await writeFile(join(dir, "App.tsx"), "");
    await writeFile(join(dir, "src", "nested", "b.css"), "");
    await writeFile(join(dir, "src", "c.json"), "");
    await writeFile(join(dir, "node_modules", "x", "i.js"), "");
    await writeFile(join(dir, "dist", "o.js"), "");

    const all = (await collectFiles(dir)).map((f) => f.slice(dir.length + 1).replace(/\\/g, "/"));
    assert.deepEqual(all, ["App.tsx", "src/nested/b.css"]);

    const sub = (await collectFiles(dir, ["src"])).map((f) => f.slice(dir.length + 1).replace(/\\/g, "/"));
    assert.deepEqual(sub, ["src/nested/b.css"]);

    await assert.rejects(collectFiles(dir, ["missing"]), /Path not found/);
    await assert.rejects(collectFiles(join(dir, "src"), [".."]), /outside the project/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
