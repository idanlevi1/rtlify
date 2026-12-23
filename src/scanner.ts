import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface Pattern {
  regex: RegExp;
  category: string;
  message: string;
  i18nOnly?: boolean;
  /** Only applies to Tailwind v3 and below (v4 uses logical properties here). */
  tailwindV3Only?: boolean;
  /** Only applies to Tailwind v4 and above. */
  tailwindV4Only?: boolean;
}

export interface Violation {
  line: number;
  content: string;
  category: string;
  message: string;
}

// Tailwind class boundaries: a class starts after whitespace, a quote, `{`,
// a variant colon (`md:ml-4`) or the important modifier (`!ml-4`).
const TW_START = String.raw`(?:^|[\s"'\`{:!])`;
const TW_END = String.raw`(?=[\s"'\`}]|$)`;
const tw = (body: string) => new RegExp(TW_START + body);

export const PATTERNS: Pattern[] = [
  // --- CSS (kebab-case) ---
  { regex: /\b(?:margin|padding|border|scroll-margin|scroll-padding)-(?:left|right)\b/, category: "Physical CSS", message: "Use logical properties (margin-inline-start, padding-inline-end, border-inline-start)" },
  { regex: /\bborder-(?:top|bottom)-(?:left|right)-radius\b/, category: "Physical CSS", message: "Use border-start-start-radius / border-start-end-radius / border-end-start-radius / border-end-end-radius" },

  // --- Inline styles / React Native (camelCase) ---
  { regex: /\b(?:margin|padding|border|scrollMargin|scrollPadding)(?:Left|Right)(?![a-z])/, category: "Physical Style", message: "Use marginStart / paddingEnd (React Native) or marginInlineStart / paddingInlineEnd (web)" },
  { regex: /\bborder(?:Top|Bottom)(?:Left|Right)Radius\b/, category: "Physical Style", message: "Use borderTopStartRadius / borderTopEndRadius (React Native) or borderStartStartRadius (web)" },

  // --- Alignment & float (both syntaxes) ---
  { regex: /\btext-?align\s*:\s*["'`]?(?:left|right)\b/i, category: "Physical CSS", message: "Use text-align: start / end" },
  { regex: /\bfloat\s*:\s*["'`]?(?:left|right)\b/, category: "Physical CSS", message: "Use float: inline-start / inline-end" },

  // --- Positioning (`left:` / `right:`), but not ternaries (`a ? left : b`) or custom properties ---
  { regex: /(?<!\?\s*)(?<![\w$.-])left\s*:/, category: "Physical CSS", message: "Use inset-inline-start (CSS) or start (React Native) instead of left" },
  { regex: /(?<!\?\s*)(?<![\w$.-])right\s*:/, category: "Physical CSS", message: "Use inset-inline-end (CSS) or end (React Native) instead of right" },

  // --- Tailwind ---
  { regex: tw(String.raw`-?(?:ml|mr|pl|pr)-(?:\d|\[|auto|px)`), category: "Tailwind Physical", message: "Use logical classes (ms-*, me-*, ps-*, pe-*)" },
  { regex: tw(String.raw`-?(?:left|right)-(?:\d|\[|auto|px|full)`), category: "Tailwind Physical", message: "Use logical classes (start-*, end-*)" },
  { regex: tw(String.raw`(?:text|float|clear)-(?:left|right)` + TW_END), category: "Tailwind Physical", message: "Use *-start / *-end (text-start, float-start, clear-start)" },
  { regex: tw(String.raw`rounded-(?:[lr]|[tb][lr])(?:-|` + TW_END + ")"), category: "Tailwind Physical", message: "Use logical rounding (rounded-s-*, rounded-e-*, rounded-ss-*, rounded-se-*, etc.)" },
  { regex: tw(String.raw`border-[lr](?:-|` + TW_END + ")"), category: "Tailwind Physical", message: "Use border-s-* / border-e-*" },
  { regex: tw(String.raw`-?scroll-[mp][lr]-`), category: "Tailwind Physical", message: "Use scroll-ms-* / scroll-me-* / scroll-ps-* / scroll-pe-*" },

  // --- Tailwind space-x / divide-x ---
  // v3 and below: physical margin/border, needs rtl:*-reverse on the same line.
  // v4 uses logical properties, so there the reverse class is the problem.
  // Zero sizes (space-x-0 / divide-x-0) have no gap to flip and are skipped.
  { regex: new RegExp(String.raw`^(?!.*${TW_START}rtl:space-x-reverse${TW_END}).*?${TW_START}-?space-x-(?!0${TW_END})(?:\d|\[|px|auto)`), category: "Tailwind Physical", message: "Add rtl:space-x-reverse (or use gap-* on flex containers) so space-x-* gaps flip in RTL", tailwindV3Only: true },
  { regex: new RegExp(String.raw`^(?!.*${TW_START}rtl:divide-x-reverse${TW_END}).*?${TW_START}divide-x(?:-(?!0${TW_END})(?:\d|\[|px|auto)|${TW_END})`), category: "Tailwind Physical", message: "Add rtl:divide-x-reverse so divide-x borders flip in RTL", tailwindV3Only: true },
  { regex: tw(String.raw`rtl:(?:space|divide)-x-reverse` + TW_END), category: "Tailwind Physical", message: "Remove rtl:space-x-reverse / rtl:divide-x-reverse: Tailwind v4 space-x-* / divide-x-* already use logical properties", tailwindV4Only: true },

  // --- Hardcoded RTL text (i18n mode only) ---
  { regex: /[>}]\s{0,20}[^<{]{0,500}[֐-׿]{2,}/, category: "Hardcoded Hebrew", message: "Hardcoded Hebrew text — extract to i18n translation function", i18nOnly: true },
  { regex: /[>}]\s{0,20}[^<{]{0,500}[؀-ۿ]{2,}/, category: "Hardcoded Arabic", message: "Hardcoded Arabic/Persian text — extract to i18n translation function", i18nOnly: true },
];

/**
 * Patterns active for a project. Tailwind v4 space-x-* / divide-x-* use logical
 * properties, so the v3 missing-reverse check only runs when the project is known
 * to be on v3 or below, and the v4 unnecessary-reverse check only on v4+. When the
 * version is unknown both are skipped: suggesting rtl:*-reverse to a v4 project
 * would introduce the bug it is meant to prevent.
 */
export function filterPatterns(
  patterns: Pattern[],
  opts: { enforceI18n: boolean; tailwindMajor: number | null },
): Pattern[] {
  const major = opts.tailwindMajor;
  return patterns.filter((p) => {
    if (p.i18nOnly && !opts.enforceI18n) return false;
    if (p.tailwindV3Only && (major === null || major >= 4)) return false;
    if (p.tailwindV4Only && (major === null || major < 4)) return false;
    return true;
  });
}

/** Major version from a version or range ("^3.4.1", "~4.0.0-beta.1", "npm:tailwindcss@^3", "workspace:^4"). */
export function majorOf(spec: unknown): number | null {
  if (typeof spec !== "string") return null;
  const m = spec.trim().replace(/^(?:npm:.+@|workspace:)/, "").match(/^[\^~=>v\s]*(\d+)(?:[.\s-]|$)/);
  return m ? parseInt(m[1], 10) : null;
}

async function readJson(file: string): Promise<Record<string, any> | null> {
  try {
    const value = JSON.parse(await readFile(file, "utf-8"));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Tailwind major version for the project at `cwd`, or null when it can't be told.
 * Walks up from `cwd` (so monorepo roots and subfolders work). In each folder the
 * installed `node_modules/tailwindcss` version wins, then the declared range in
 * package.json, then any `@tailwindcss/*` dependency (v4-only packages).
 */
export async function detectTailwindMajor(cwd: string): Promise<number | null> {
  let dir = resolve(cwd);
  for (;;) {
    const installed = majorOf((await readJson(join(dir, "node_modules", "tailwindcss", "package.json")))?.version);
    if (installed !== null) return installed;

    const pkg = await readJson(join(dir, "package.json"));
    if (pkg) {
      const deps: Record<string, unknown> = { ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies };
      const declared = majorOf(deps.tailwindcss);
      if (declared !== null) return declared;
      if (Object.keys(deps).some((d) => d.startsWith("@tailwindcss/"))) return 4;
    }

    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", "coverage",
  ".next", ".nuxt", ".output", ".svelte-kit", ".turbo", ".vercel", ".expo", ".cache",
  "Pods", "vendor",
]);

export const SCAN_EXTENSIONS = new Set([
  ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
  ".css", ".scss", ".sass", ".less",
  ".vue", ".svelte", ".astro", ".html",
]);

const MAX_LINE_LENGTH = 2000;
const IGNORE_FILE = "rtlify-ignore-file";
const IGNORE_NEXT_LINE = "rtlify-ignore-next-line";
const IGNORE_LINE = /rtlify-ignore(?![-\w])/;

export function isScannable(name: string): boolean {
  if (name.endsWith(".d.ts") || /\.min\.(js|css)$/.test(name)) return false;
  return SCAN_EXTENSIONS.has(extname(name).toLowerCase());
}

/** True when `child` is `root` itself or lives inside it. Works with both `/` and `\` separators. */
export function isInside(root: string, child: string): boolean {
  const rel = relative(root, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isCommentLine(line: string): boolean {
  if (/^\s*(\/\/|\/\*|<!--)/.test(line)) return true;
  // JSDoc / block comment continuation — but not a CSS universal selector like `* { ... }`
  return /^\s*\*(?:\s|\/|$)/.test(line) && !line.includes("{");
}

/**
 * A line that reads as JSX text, alone or around `{expression}` parts (`שלום {name}`): no tag, quote or template
 * literal, no `t(...)` call, and every brace closed on the same line. An expression that runs on to the next line, or
 * holds a string, is left alone.
 */
function isJsxTextLine(text: string): boolean {
  if (/[<>"'\x60]/.test(text) || /\bt\s*\(/.test(text)) return false;
  let rest = text;
  for (let before = ""; before !== rest; ) {
    before = rest;
    rest = rest.replace(/\{[^{}]*\}/g, "");
  }
  return !/[{}]/.test(rest);
}

// Track only enough JSX context for plain text immediately inside an opening
// tag. Do not feed comments or template strings into the added context.
function standaloneJsxTextLines(lines: string[]): Set<number> {
  const result = new Set<number>();
  const jsxOpen = /(?:^|[=([{?:]|=>|&&|\|\||\breturn)\s*<(?:[a-z][\w.:-]*(?=[\s/>]|$)|(?=>))/i;
  let inOpeningTag = false;
  let afterOpeningTag = false;
  let blockEnd: "*/" | "-->" | undefined;
  let inTemplate = false;

  for (const [i, line] of lines.entries()) {
    if (line.length > MAX_LINE_LENGTH) {
      inOpeningTag = afterOpeningTag = false;
      continue;
    }
    const text = line.trim();
    let code = text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "");
    if (blockEnd) {
      const end = code.indexOf(blockEnd);
      if (end === -1) continue;
      code = code.slice(end + blockEnd.length).replace(/^\s*}/, "").trim();
      blockEnd = undefined;
    }

    if (!inTemplate) {
      const comment = /\/\*|<!--|(?<![:\w"'\x60/])\/\//;
      for (let marker = comment.exec(code); marker; marker = comment.exec(code)) {
        const start = marker.index;
        if (marker[0] === "//") {
          code = code.slice(0, start);
          break;
        }
        const close = marker[0] === "/*" ? "*/" : "-->";
        const end = code.indexOf(close, start + marker[0].length);
        const prefix = code.slice(0, start);
        const jsxComment = close === "*/" && /\{\s*$/.test(prefix);
        const before = jsxComment ? prefix.replace(/\{\s*$/, "") : prefix;
        if (end === -1) {
          blockEnd = close;
          code = before;
          break;
        }
        const after = code.slice(end + close.length);
        code = before + (jsxComment ? after.replace(/^\s*}/, "") : after);
      }
    }

    const toggle = (code.match(/(?<!\\)\x60/g)?.length ?? 0) % 2 !== 0;
    if (inTemplate || toggle) {
      if (toggle) inTemplate = !inTemplate;
      inOpeningTag = afterOpeningTag = false;
      continue;
    }
    code = code.trim();
    if (!code) continue;
    const wasAfterOpeningTag: boolean = afterOpeningTag;
    if (!inOpeningTag && afterOpeningTag && isJsxTextLine(text)) {
      result.add(i);
      continue;
    }
    const opening: boolean = inOpeningTag || jsxOpen.test(code);
    const selfClosing = opening && code.endsWith("/>");
    inOpeningTag = opening && !code.includes(">");
    if (!inOpeningTag) {
      afterOpeningTag = selfClosing
        ? wasAfterOpeningTag
        : opening && code.endsWith(">") && !/<\/[\w.:-]*\s*>$/.test(code);
    }
  }
  return result;
}

export function scanContent(content: string, patterns: Pattern[]): Violation[] {
  const violations: Violation[] = [];
  const lines = content.split(/\r?\n/);
  if (lines.slice(0, 5).some((l) => l.includes(IGNORE_FILE))) return violations;
  const jsxTextLines = patterns.some((p) => p.i18nOnly) ? standaloneJsxTextLines(lines) : undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > MAX_LINE_LENGTH) continue;
    if (IGNORE_LINE.test(line)) continue;
    if (i > 0 && lines[i - 1].includes(IGNORE_NEXT_LINE)) continue;
    if (isCommentLine(line)) continue;
    if (/^\s*(import\s|@import\s|@use\s)/.test(line) || /\brequire\(/.test(line)) continue;

    // Strip trailing `//` comments (but keep URLs like https://) and inline block comments.
    const cleaned = line
      .replace(/\/\*.*?\*\//g, "")
      .replace(/<!--.*?-->/g, "")
      .replace(/(?<![:\w"'`/])\/\/.*$/, "");

    for (const pattern of patterns) {
      const candidate = pattern.i18nOnly && jsxTextLines?.has(i) ? ">" + cleaned.trim() : cleaned;
      if (pattern.regex.test(candidate)) {
        violations.push({ line: i + 1, content: line.trim(), category: pattern.category, message: pattern.message });
        break;
      }
    }
  }
  return violations;
}

// A globstar moves across whole path components; other wildcards stay within one.
function compileIgnore(glob: string): (RegExp | null)[] {
  const parts = glob.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "").split("/");
  if (!glob.trim() || isAbsolute(glob) || /^[a-z]:/i.test(glob) || glob.includes("\\") ||
      parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error("--ignore expects a project-relative pattern using / separators");
  }
  return parts.map((part) => part === "**" ? null : new RegExp(
    "^" + part.replace(/[.\\+^$()[\]{}|]/g, "\\$&")
      .replace(/\*+/g, "[^/]*").replace(/\?/g, "[^/]") + "$",
  ));
}

function matchesIgnore(path: string[], pattern: (RegExp | null)[]): boolean {
  let positions = [0];
  for (const component of pattern) {
    if (component === null) {
      const start = positions[0];
      positions = Array.from({ length: path.length - start + 1 }, (_, i) => start + i);
    } else {
      positions = positions.filter((i) => i < path.length && component.test(path[i])).map((i) => i + 1);
      if (positions.length === 0) return false;
    }
  }
  // A match at an ancestor excludes its descendants, including explicit targets.
  return true;
}

async function walk(
  dir: string, root: string, out: string[], isIgnored: (path: string) => boolean,
): Promise<void> {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (isIgnored(fullPath)) continue;

    // Resolve symlinks and verify they stay within the project root
    let real: string;
    try { real = await realpath(fullPath); } catch { continue; }
    if (!isInside(root, real)) continue;

    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      try { isDir = (await stat(real)).isDirectory(); } catch { continue; }
      if (isDir && real === root) continue; // link back to root — avoid loops
    }

    if (isDir) await walk(fullPath, root, out, isIgnored);
    else if (isScannable(entry.name)) out.push(fullPath);
  }
}

/**
 * Collect scannable files under `targets` (files or directories), relative to `cwd`.
 * Everything must stay inside the real path of `cwd`.
 */
export async function collectFiles(
  cwd: string, targets: string[] = ["."], ignore: string[] = [],
): Promise<string[]> {
  const patterns = ignore.map(compileIgnore);
  const isIgnored = (path: string) => {
    if (patterns.length === 0) return false;
    const name = relative(cwd, path);
    if (name === "") return false;
    const components = name.split(sep);
    return patterns.some((pattern) => matchesIgnore(components, pattern));
  };
  const root = await realpath(cwd);
  const files = new Set<string>();
  for (const target of targets) {
    const abs = resolve(cwd, target);
    let real: string;
    try { real = await realpath(abs); } catch { throw new Error(`Path not found: ${target}`); }
    if (!isInside(root, real)) throw new Error(`Path is outside the project: ${target}`);
    if (isIgnored(abs)) continue;
    const s = await stat(real);
    if (s.isDirectory()) {
      const found: string[] = [];
      await walk(abs, root, found, isIgnored);
      found.forEach((f) => files.add(f));
    } else if (isScannable(abs)) {
      files.add(abs);
    }
  }
  return [...files].sort();
}
