# Changelog

## 0.6.0

### Added
- `check --ignore <pattern>` excludes files and folders from the scan. It can be repeated, `--ignore=<pattern>` also works, and it supports `*`, `?` and `**` globs. Patterns are project-relative and anchored at the root, so use `**/` to match at any depth. An ignored directory also excludes files passed to `check` explicitly ([#5](https://github.com/idanlevi1/rtlify/issues/5), [#15](https://github.com/idanlevi1/rtlify/pull/15), thanks [@Eljees](https://github.com/Eljees)).

### Fixed
- i18n mode now flags hardcoded Hebrew/Arabic text that follows a self-closing tag such as `<br />` inside the same element ([#12](https://github.com/idanlevi1/rtlify/issues/12), [#13](https://github.com/idanlevi1/rtlify/pull/13), thanks [@DEMONCODEX](https://github.com/DEMONCODEX)).
- i18n mode now flags hardcoded Hebrew/Arabic JSX text mixed with an expression, such as `שלום {name}`. Lines that are only expressions or `t(...)` calls stay unflagged ([#11](https://github.com/idanlevi1/rtlify/issues/11), [#14](https://github.com/idanlevi1/rtlify/pull/14), thanks [@mahabub407](https://github.com/mahabub407)).

## 0.5.1

### Fixed
- i18n mode now flags hardcoded Hebrew/Arabic text that sits on its own line inside a JSX element (e.g. `<p>` on one line, the text on the next). Comments, template strings and `t(...)` calls are ignored, and hardcoded mode is unchanged ([#6](https://github.com/idanlevi1/rtlify/issues/6), [#10](https://github.com/idanlevi1/rtlify/pull/10), thanks [@Roronoa-Donald](https://github.com/Roronoa-Donald)).

## 0.5.0

### Added
- `check` flags Tailwind `space-x-*` / `divide-x-*` without `rtl:space-x-reverse` / `rtl:divide-x-reverse` on Tailwind v3, and flags those reverse classes as unnecessary on v4, where the utilities already use logical properties ([#3](https://github.com/idanlevi1/rtlify/issues/3), [#8](https://github.com/idanlevi1/rtlify/pull/8), thanks [@haseemajaz](https://github.com/haseemajaz)).
- Tailwind version detection reads the installed `node_modules/tailwindcss` version and `package.json` (dependencies, devDependencies, peerDependencies, `@tailwindcss/*`), walking up from the current folder so monorepos and subfolders work.

### Changed
- When the Tailwind version can't be detected, the `space-x-*` / `divide-x-*` checks are skipped instead of assuming v3, so v4 projects are never told to add `rtl:*-reverse`.

## 0.4.0

### Fixed
- **Windows:** `check` found no files because of a hard-coded `/` in the project-root check ([#1](https://github.com/idanlevi1/rtlify/issues/1)). Paths are now compared with `path.relative`, and output paths always use `/`.
- `init` crashed with `EISDIR` when `.clinerules` is a directory. RTLify now writes `.clinerules/rtlify.md`.
- camelCase styles (`marginLeft`, `paddingRight`, `borderLeftWidth`, `textAlign: 'left'`, …) were never flagged, including in React Native.
- Lines starting with `export` were skipped entirely.
- Tailwind `ml-auto`, `pl-px`, `-right-1/2`, `border-l`, `rounded-tl`, variant prefixes (`md:ml-4`) and `!important` (`!ml-4`) were missed.
- Classes after a URL on the same line (`href="https://…" className="ml-4"`) were dropped.
- `cond ? left : right` and CSS custom properties (`--gutter-left:`) were flagged by mistake.
- The i18n mode was silently lost if `.rtlify-rules.md` had CRLF line endings.
- Wrong versions printed by `init` (`v0.2.0`) and `help` (`v0.1.0`); `init` referred to a non-existent `.rtlifyrc.json`.
- `fix` now copies to the clipboard on Windows (`clip`) and Wayland (`wl-copy`, `xsel`).
- `init` no longer overwrites a `/rtlify` skill you edited.

### Added
- Scans `.css`, `.scss`, `.sass`, `.less`, `.vue`, `.svelte`, `.astro`, `.html`, `.mjs`, `.cjs`, `.mts`, `.cts` (skips `.d.ts` and `.min.*`).
- `check [paths...]` to scan only some folders or files.
- `check --json` for CI and tooling.
- Ignore comments: `rtlify-ignore`, `rtlify-ignore-next-line`, `rtlify-ignore-file`.
- `init --i18n` / `--hardcoded` to switch modes, `--editors claude,cursor,…` for non-interactive setup, `--no-skill`.
- Cursor: writes `.cursor/rules/rtlify.mdc` (keeps using `.cursorrules` if present). Windsurf: writes `.windsurf/rules/rtlify.md` (keeps using `.windsurfrules` if present).
- `--version`. `NO_COLOR` / `FORCE_COLOR` support; no ANSI codes when piped.
- Test suite and CI on Linux, macOS and Windows (Node 18, 20, 22).

### Changed
- `check` exits with code **2** when no scannable files are found (was 0), so a misconfigured CI job can't pass silently.
- More build folders skipped (`out`, `.output`, `.svelte-kit`, `.turbo`, `.vercel`, `.expo`, `Pods`, `vendor`, …).
