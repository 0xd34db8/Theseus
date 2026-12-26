### 1. No Taglines or Unnecessary UI Additions

- **Strictly NO taglines, slogans, promotional text, or unsolicited subtitles** anywhere in the app (e.g., no "Power AI syllabus formatting & notes", no "AI Ready" badges, no marketing pills).
- The app name is strictly **'Theseus'**—no extra text, no subtitles under headings.
- Do not introduce unsolicited decorative elements or unsolicited informational subtexts.
- Do not add the sparkle icon
- ai related feature buttons will be colored green, like the currently existing ones
- NEVER use emojis
- Never use the Sparkles icon

### 2. Universal LLM Support (Never Lock to Gemini)

- **Do NOT lock the app to Google Gemini** or any single provider.
- The app must allow users to plug in **any** LLM API (OpenAI, Gemini, Anthropic Claude, OpenRouter, Groq, or any custom OpenAI-compatible endpoint with custom base URL and model).
- Gemini is only one provider option for dev/testing, never a hardcoded requirement.
- Always respect custom model names and endpoints entered by the user.

### 3. Never Overwrite or Revert Manual User Changes

- **Do NOT modify, overwrite, or revert** code, text, or UI elements that the user has manually changed, removed, or cleaned up.
- Always check the latest disk state before editing files to preserve manual changes.

### 4. Strict Adherence to User Scope

- Stick strictly to requested scope without adding unsolicited features, extra buttons, or unrequested UI widgets.

### 5. Prevent Floating Menus, Popovers, and Dropdown Overflow Clipping

- **Never rely on `absolute` positioning inside containers with `overflow-hidden`, `overflow-x-auto`, or `overflow-y-auto`** (such as ribbons, toolbars, headers, cards, or scrollable sidebars). Floating popovers, combobox dropdowns, and context menus placed inside these containers will inevitably get clipped or cut off by the container boundary.
- **Always render floating menus, dropdown popovers, and context pickers using React Portals (`createPortal(..., document.body)`) with `position: fixed`** calculated via `.getBoundingClientRect()`.
- **Always handle dismissals and viewport synchronization cleanly**: attach `mousedown`/`touchstart` click-outside listeners, dismiss on outside scroll/resize, and clean up listeners on unmount.

### 6. Never create backwards compatibilities unless asked by the user

### 7. State Integrity, Persistence & Round-Trip Checklist (Mandatory)

Whenever adding or modifying any persisted field, note metadata, custom editor node, or anchor/tracking state, audit the **entire** lifecycle before finishing so nothing is silently dropped, overwritten, or orphaned:

1. **End-to-End Persistence Audit:**
   - Types (`types/syllabus.ts`)
   - Note builder (`lib/syllabusUtils.ts` → `buildTopicNote` preserves all existing fields)
   - Save merge (`app/edit/page.tsx` → `handleSaveNote` merges optional metadata when `undefined` instead of wiping it)
   - Autosave (`components/editor/hooks/useNoteAutosave.ts` passes `undefined` for sibling metadata it does not own so debounced saves never revert concurrent updates)
   - Storage & bundle import/export (`lib/storage.ts`, `lib/db.ts`)
   - `.theseus` archive export/import (`lib/archive.ts`, including rewriting `theseus-asset://` ↔ `assets/` URIs and collecting referenced asset IDs)
   - Markdown/HTML serialization and allowlisted parsing (`components/editor/extensions/markdownPlugins.ts`, `lib/markdownHtml.ts`, `components/ui/MarkdownRenderer.tsx`)
2. **Zero Silent Data Loss:**
   - Never leave unmatched/orphaned records unreachable in storage; surface them with a way to inspect or delete them.
   - Never emit raw blank lines (`\n\n`) inside HTML-in-Markdown blocks (`markdown-it` terminates type-6 HTML blocks at blank lines). Encode newlines (e.g. `&#10;`) during serialization and decode them safely on parse.
   - Keep custom HTML parsers in zero-React `lib/` modules with strict tag/attribute/URL allowlists so they can be unit-tested in Node.
3. **Tracking & DOM Performance Hygiene:**
   - Gate TipTap `transaction` listeners on `transaction.docChanged` or the specific `PluginKey` meta they depend on; never rescan the document on every cursor move or selection click.
   - Throttle pointer/hover tracking with `requestAnimationFrame`, prefer cached DOM containment (`dom.contains(event.target)`), and avoid calling `collect*()` + `getBoundingClientRect()` on every `mousemove` event.
   - Avoid duplicating full-document block scans across sibling overlays when cached targets can be reused.
4. **Mandatory Round-Trip Tests:**
   - Every new persisted field, `.theseus` archive change, serializer/parser, or matching helper must have focused round-trip unit tests in `tests/` (verifying both normal data and edge cases such as blank lines, duplicate targets, media URIs, and malformed/unsafe input).

### 8. Strict Design Token Compliance

- Use only semantic CSS tokens defined in `app/globals.css` (`@theme` and all 6 theme blocks: `light`, `dark`, `sepia`, `nord`, `midnight`, `forest`).
- Never invent undefined token classes (such as `text-accent-foreground`) or hardcode raw color palettes for standard UI buttons, borders, or surfaces.
- Standard primary/active buttons use `bg-primary text-primary-foreground hover:bg-primary-hover`; AI actions use `bg-ai-bg text-ai-fg hover:bg-ai-hover`.
- Status color tokens (`--status-done-*`, `--status-partial-*`, `--status-barely-*`, `--status-untouched-*`, `--status-oos-*`) are immutable semantic colors (Done = blue, Partially = green, Barely = red, Untouched / Out of scope = neutral gray) and must never be re-tinted to match theme accents.
- Always verify any new token class exists in `app/globals.css` across all themes before using it.

- lock status color tokens to immutable semantic colors across all themes
- Keep status tokens identical across light, dark, nord, midnight, forest, sepia themes (Done = blue, Partially = green, Barely = red, Untouched / Out of scope = neutral gray) instead of re-tinting them to match theme accents

# Commit Message Syntax

**Standard Format:**
When generating commit messages for this repository, ALWAYS use the following plain-text format. Do NOT use markdown. Start with a lowercase commit type (e.g. `feat:`, `fix:`, `chore:`), followed by a brief description. Then, on the next lines, provide a bulleted list of specific changes using an indent and single hyphens (`- `).

Example:

```text
feat: improve package management and download UX
- Optimistic UI on Global Pkgs uninstall
- Display size of each package in global packages & the total size of all pacakges
- Show npm version sizes on the Version Manager page & Download page
```

# Commit Message Workflow

**Writing Commits to .gitmessage:**
When changes are substantial enough to warrant a commit, agents should record the commit message in the `.gitmessage` file (create if not found & add to gitignore).

- **Mutate & Consolidate Existing Commit Blocks:** When continuing work on the current uncommitted changes or adding related changes, do NOT spawn a new title block every time. Instead, update/broaden the existing title to reflect the combined scope and add new bullet points under the existing list.

  _Example (Preferred):_

  ```text
  docs: update design system documentation
  - previous work description
  - new incremental change
  ```

  _Avoid (Do not create fragmented title blocks for the same ongoing work):_

  ```text
  docs: previous title
  - previous work description

  docs: new title
  - new incremental change
  ```

- **When to Start a New Block:** Only create a separate commit block if the changes represent a completely distinct logical type (e.g. `feat:` vs `fix:`) or after a commit has been finalized by the user.
- **Preserve Prior History:** Never delete or wipe out previous finalized commit messages already present in `.gitmessage`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
