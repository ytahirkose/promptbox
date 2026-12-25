# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.8.5] - 2026-12-25

### Fixed
- Text with Windows line breaks (`\r\n`) from a value, draft, `insertText()` or history turned chips into plain text on the next edit. Line breaks are now always `\n`, also in the submitted text.
- Undo and redo shortcuts work on keyboard layouts without Latin letters, such as Russian or Greek.
- Undo restores the text before an IME composition, not its intermediate steps, and works for text typed right after a submit.
- Backspace on Android keyboards deletes a whole chip instead of its last character.
- `Shift+Tab` with an open popover moves the focus back instead of inserting the highlighted item. Leaving the input with `Tab` closes the popover.
- The input adjusts its height when its width changes or when it becomes visible.
- The input scrolls to the caret after a paste, undo or inserted text.
- Popover, token preview and caret work inside a shadow root.
- Dropping a file on a disabled or read-only composer no longer makes the browser open the file and leave the page.

### Changed
- `<PromptBox.Popover>` has the accessible name "Suggestions". While loading or without matches its role is `status` instead of `listbox`, and the input's `aria-expanded` is `false`.

## [1.8.4] - 2026-12-25

### Fixed
- `getCaretCoordinates()` returns the right row with `white-space: break-spaces` when a word ends exactly at the edge of the line.

## [1.8.3] - 2026-12-25

### Documentation
- Streamlined `README.md` for concise scannability.

## [1.8.2] - 2026-12-25

### Changed
- Split `HighlightOverlay` scroll and layout synchronization so keystrokes do not re-read `getComputedStyle`, while syncing metrics reliably once sibling refs mount.
- Added `--ignore-scripts` to `deploy-demo.yml`, aligned `SECURITY.md` version range with `scripts/check-versions.mjs`, and refreshed `README.md`, `AGENTS.md`, `llms.txt`, and `llms-full.txt`.

## [1.8.1] - 2026-12-25

### Fixed
- **The suggestion menu and the caret position were wrong in long prompts on Windows and Linux.** `getCaretCoordinates()` ignored the width of the scrollbar, so it wrapped lines in other places than the input. `ArrowUp`/`ArrowDown` could also recall history from the wrong row.
- `<PromptBox.HighlightOverlay>` was too wide for an input with `box-sizing: content-box` (the browser default), so chips could be drawn on another line than their text.

### Changed
- The package has no source maps any more: 160 kB instead of 411 kB to download.
- React DevTools shows the components by name (`PromptBox.Input`).

## [1.8.0] - 2026-12-25

### Added
- **`promptbox/dom2mcp`**: `registerPromptTools(bridge, engine)` lets a browser agent use the composer through [dom2mcp](https://www.npmjs.com/package/dom2mcp). The agent can read and extend the draft and insert the `@` / `/` items the app offers. Sending always needs the user's approval, and only the approved text is sent. The entry point has no dependency (2.1 KB gzip); the other bundles grow by about 0.4 KB.
- `engine.isComposing()` and `engine.setComposing()`: whether the user is composing text with an IME. `usePromptBox` keeps it up to date.
- `examples/agent-composer` uses promptbox, dom2mcp and layout-scan together; CI drives it in a real browser (`npm run check:example`).

### Fixed
- Text added at the end from outside (dictation, an agent) dropped the user's selection in the input.
- The default suggestion list joined label and description ("engine.tsState engine"), also for screen readers.

## [1.7.1] - 2026-12-24

### Fixed
- **Selecting text in `<PromptBox.Input>` collapsed to a caret** whenever the start of the selection moved: Shift+Arrow backwards, Cmd/Ctrl+A, double-click and right-to-left dragging, so select-all and type or Backspace did not replace the text. Present since the first release.
- In right-to-left inputs `ArrowLeft`/`ArrowRight` crossed chips in the wrong direction (`ArrowLeft` could not get past a chip).
- An unsent draft was lost after recalling a sent prompt and editing it. Undo now returns to the recalled prompt and then to the draft.
- Redo survived an edit made within 600 ms of an undo and could overwrite it.
- Removing a chip that sits before the caret moved the caret to different text.
- `engine.loadDraft(object)` with malformed tokens threw and could leave the engine unusable; malformed entries are now dropped, as for JSON drafts.
- Attachments whose type has parameters (`text/plain;charset=utf-8`) were not read or inlined. **Output change**: `mediaType`/`mimeType` no longer carry parameters.
- History recall on textareas that do not wrap (`wrap="off"`, `white-space: pre`), a 1.7.0 regression.
- Truncated MCP labels no longer end in half an emoji.

### Security
- `toOpenAIContentParts`: a hosted attachment URL inside `[Attached file: …]` is percent-encoded when it contains brackets, spaces or non-ASCII characters, so it cannot close the placeholder and continue as prompt text.
- Attachment names shown by `<PromptBox.Attachments>` and used in rejection and upload error messages are cleaned like the names sent to models; 1.7.0 covered only the serializers.
- Malformed media types become `application/octet-stream` instead of being passed through.
- Trigger search with a very long query over many items no longer lowercases the query once per item.

### Changed
- Build: the `"use client"` post-processing step is gone (tsdown keeps the directive); the dist smoke test checks it. Stricter TypeScript flags (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, …).

## [1.7.0] - 2026-12-24

### Fixed
- **`ArrowUp`/`ArrowDown` in a long, soft-wrapped prompt replaced the draft with a history entry** instead of moving the caret one row. History recall now needs the caret on the first (`ArrowUp`) or last (`ArrowDown`) visual row, not just the first or last line of text. **Behaviour change**: after recalling a prompt that wraps, `ArrowUp` first moves through its rows, as it already did for multi-line prompts.
- `getCaretCoordinates` split an emoji after the caret into half a surrogate pair, and measured a caret inside a word that wraps on the previous row.

### Security
- Attachment names: bidi controls become a space and invisible characters (zero-width, soft hyphen, Unicode tags, …) are removed everywhere names leave the library, with the same rules as MCP titles; ZWNJ/ZWJ and emoji presentation selectors are kept. `invoice\u202Egpj.exe` can no longer display as another file type.
- `[` and `]` in an attachment name become `(` and `)` inside `[Attached file: …]` / `[Attachment omitted: …]`, so a name cannot close the placeholder and continue as prompt text. **Output change** only for such names.

### Changed
- `promptbox` and `promptbox/react` now share one chunk instead of each bundling a copy of the core: importing both downloads the core once, and both see the same engine state (e.g. which `blob:` previews promptbox owns). Public exports are unchanged.
- Build: tsup → tsdown (Rolldown). Lint and format: ESLint → Biome. TypeScript 7, vitest 5, jsdom 30, `@types/node` 26; the `parse5` override is gone. jsdom 31 is held back: vitest 5.1 cannot read its `Blob`s.
- CI: full suite on Node 22, 24 and 26; dist smoke test on Node 18 and 20. `engines.node` stays `>=18`.

## [1.6.5] - 2026-12-24

### Fixed
- With `allowConcurrentSubmit`, a submit that failed after another one had succeeded also removed the successful prompt from the sent history. Only the failed prompt is taken out now.
- A submit that failed after `destroy()` (e.g. the component unmounted meanwhile) leaked the `blob:` preview of the restored attachment.

## [1.6.4] - 2026-12-24

### Fixed
- **A preview still shown in the composer could be revoked when a submit succeeded.** Re-adding a copy of a submitted attachment while an async submit was pending broke its thumbnail; previews are now compared by URL, not by object.
- **`removeAttachment()` and `clear({ clearAttachments: true })` during a pending submit** revoked a `previewUrl` the pending payload still used (and a failed submit then restored a broken thumbnail). The URL is now released when that submit succeeds; after a failed submit, or with `revokePreviewUrlsOnSubmit: false`, it belongs to the app, like the rest of the payload.
- With `revokePreviewUrlsOnSubmit: false`, attachments of a failed submit that was not restored (the user had typed something new, or `clearOnSubmit: "always"`) belong to the app, as 1.6.3 documents for submitted payloads. Re-adding them past `maxFiles` revoked their previews.

## [1.6.3] - 2026-12-23

### Fixed
- **`addAttachments()` leaked `blob:` previews on a disabled or read-only composer.** `engine.addAttachments(createFileAttachments(files))` returned early without releasing the object URLs it refused (each one keeps its `File` in memory until the page unloads). Refused items are now revoked like rejected ones. **Behaviour change** only for callers that keep using attachments the engine refused.
- **Rejected or refused attachments no longer revoke a preview that is still shown.** `addAttachments` and `validateAttachments` keep any `previewUrl` that is still used by an attachment in the composer, among the accepted items or in a pending async submit (before, re-adding a displayed attachment past `maxFiles` broke its thumbnail). With `revokePreviewUrlsOnSubmit: false` the app owns preview URLs: the engine then revokes only URLs promptbox created itself and never handed to the app (`addFiles`, the React paste/drop handlers), so files rejected past `maxFiles` still do not leak, while URLs the app created (`createFileAttachments`) or received in a submitted payload are left alone.
- **`deserializeDraft()` / `engine.loadDraft()` could throw.** A stored draft whose token `meta`/`data` was nested a few thousand levels deep (an 18 kB string) overflowed the stack (`RangeError`); a draft object passed to `loadDraft` did too. Token `meta`/`data` nested more than 100 levels deep is now dropped, and the token and the user's text are kept.

### Security
- The `</file` neutralisation in inlined text attachments also covers C1 control characters (U+0080–U+009F, e.g. `<\u0085/file>`), which the text decoder keeps. C1 control characters are removed from inlined text one by one (only 7-bit `ESC` sequences are parsed and stripped as a whole): 8-bit CSI/OSC parameters stay as visible text, and UTF-8 that was double-encoded through Latin-1 (`â€œ…â€\u009d`) keeps every other character. Not covered (the wrapper is framing, not a boundary): homoglyphs (`‹`, `〈`, Cyrillic `е`, `ﬁ`, …), combining marks, and format characters that are not default-ignorable (U+0600–0605, U+070F, U+FFF9–FFFB). **Output change** only for content containing such sequences.
- Attachment names map C1 controls and U+2028/U+2029 (line/paragraph separators) to a space, like C0 controls, everywhere they leave the library: placeholders, the `<file name="…">` attribute, Anthropic document titles (text, PDF, separate pastes), and the `filename` of Vercel AI SDK, UI-message and OpenAI file parts (which previously passed the raw name, newlines included). An empty name becomes `attachment`. The OpenAI URL placeholder also shows `application/octet-stream` for a non-token MIME type, like the other placeholders.

### Changed
- CI: `package-manager-cache: false` on every `setup-node` step of the release workflow and the Pages build, so a dependency cache can never feed a published artifact (setup-node enables caching automatically once `package.json` declares `packageManager`).
- Dependabot ignores tsup and `@types/node` majors (tsup 9 needs Node ≥ 22.18 and changes the `.d.ts` layout; `@types/node` stays on the 22.x line).
- Dev: typescript-eslint 8.76.0, globals 17.15.0.
- `SECURITY.md`: 1.6.2 and earlier have no npm provenance (published manually).

## [1.6.2] - 2026-12-22

### Security
- **Pasting whitespace-heavy text could freeze the page.** Two paste-classification patterns (`^\s+at …` and `^\s*<tag`) were quadratic under the `m` flag: classifying 80 000 characters of blank lines took ~17 s on the main thread. A page can put such text on the clipboard. They now match line-start indentation with `[ \t]` and run in linear time; classification results are unchanged for real stack traces and markup.
- **MCP lists with many colliding names were quadratic.** `mcpPromptsToTriggerItems` restarted its `~n` id suffix search for every collision: 20 000 server-provided names that map to the same id took ~27 s. The next suffix is now remembered per id (same ids as before).
- The `</file` neutralisation in inlined text attachments now also covers closing tags with whitespace or any Unicode default-ignorable code point (zero-width characters, bidi embeddings/overrides/isolates, soft hyphen, variation selectors, invisible operators, tag characters, fillers) around the slash or inside the word, e.g. `<\u200B/file>`, `<\u202E/file>`, `</fi\u00ADle>`, and fullwidth/compatibility forms (`＜` `﹤`, `／` `⁄` `∕` `⧸`, `ｆｉｌｅ`). HTML entities (`&lt;/file&gt;`) are deliberately left alone: the wrapper is plain text, not markup. **Output change** only for content containing such sequences.
- **MCP metadata could hide text.** Unicode tag characters (U+E0000–E007F, "ASCII smuggling") and other default-ignorable characters (soft hyphen, CGJ, variation selectors, invisible operators, Hangul filler) were accepted in prompt names and resource URIs, so `/summarize` could carry an invisible instruction into `payload.text`. Names/URIs containing any default-ignorable code point (checked per code point) are now skipped. Titles and descriptions drop tag characters and every other default-ignorable code point except ZWNJ/ZWJ (U+200C/U+200D, needed for Persian/Indic text and emoji sequences) and the variation selectors U+FE0E/U+FE0F, which are now kept. At most 64 arguments are kept per prompt.
- Placeholders (`[Attached file: name (type)]`) show `application/octet-stream` when an attachment's `type` is not a plain `type/subtype` token, so a programmatic `type` cannot add lines or brackets to the prompt text.

### Fixed
- Trigger detection was still quadratic for multi-character triggers with overlapping occurrences (for example `::` on a long run of `:`: ~0.5 s per keystroke at 100 000 characters). Results are unchanged.
- `sanitizeUrl({ allowBlob: true })` now requires a literal `blob:` scheme. `b lob:x` was accepted (and returned verbatim, which browsers treat as a relative path), and since 1.6.1 the result depended on how much padding preceded the scheme. The 1.6.1 prefix-based scheme check was reviewed with a differential fuzz against 1.6.0 (control/whitespace/Unicode padding beyond 256 characters, mixed case, `blob:`/`data:`/`javascript:`): no unsafe URL is accepted.
- A `blob:` preview URL with leading whitespace is recognised as `blob:` again, so it no longer shadows a hosted `meta.url`.
- The React bundle sourcemaps (`dist/react.{js,cjs}.map`) were one line off because `"use client";` was prepended after the map was written.

### Changed
- CI: actions pinned by commit SHA and moved to their Node 24 runtime majors, `persist-credentials: false`, job-level Pages permissions, concurrency and timeouts, `npm audit signatures`, and Node 26 in the test matrix (Node 18 dist smoke kept).
- New `release.yml`: tag-triggered publish with npm trusted publishing (OIDC, provenance, no `NPM_TOKEN`). A build job without OIDC permissions installs, tests and packs; the publish job (`environment: npm`, `id-token: write`) only publishes that tarball with `--ignore-scripts`, after checking the tag matches the version and is on `main`. Pre-release versions are published under the `next` dist-tag; an already-published version is skipped. See `RELEASING.md`.
- The Pages deploy is split into a read-only build job and a deploy job that runs no repository code.
- Dependabot for npm and GitHub Actions (grouped, 7-day cooldown).
- `SECURITY.md`: GitHub private vulnerability reporting, DoS and supply-chain notes.
- Dev: `@types/node` 22.20.8, `@types/react` 19.3.4.

## [1.6.1] - 2026-12-22

### Fixed
- Serializing a large `data:` URL no longer copies the whole string for scheme checks. `sanitizeUrl` inspects only a 256-character prefix for the scheme (blob URLs are still checked in full), and the OpenAI/Anthropic serializers lowercase only the scheme prefix. An 8 MB PDF data URL went from ~300 ms to ~15 ms per serializer call.
- The regression test for this measures the best of 5 calls against a 100 ms bound instead of a 3-call wall-clock total, which was flaky on CI runners.

## [1.6.0] - 2026-12-22

### Fixed
- **Text attachments broke OpenAI requests and were dropped by Anthropic.** The documented flow `readAttachmentsAsDataUrls()` → serializer turned `.txt` / `.md` / `.csv` / `.json` files into `text/plain` (etc.) file parts. The OpenAI APIs and the AI SDK OpenAI provider reject those (`UnsupportedFunctionalityError: 'file part media type text/plain'`), and `toAnthropicContentBlocks` replaced them with a placeholder. The new `textAttachments` option defaults to `"inline"`, so every serializer now sends text attachments as text: `<file name="…" type="…">…</file>`, or a plain-text `document` block for Anthropic.
  - Decoding is charset-aware and bounded by `maxInlineTextChars` (default `100_000`, visible `[… truncated after N characters]` marker; only the needed prefix of a base64 payload is decoded).
  - Decoding honours the data URL `charset` (base64 and percent-encoded), strips a BOM and ANSI colour codes, tolerates a few stray control characters and never splits a surrogate pair when truncating. NUL bytes or mostly-binary data mislabeled as text fall back to the `[Attached file: …]` placeholder. `.tsv` (`text/tab-separated-values`) is inlined too.
  - The wrapper is framing, not a security boundary: attribute values are escaped and any `</file` in the content is rewritten to `<\/file`, so a file cannot close the wrapper and pose as another attachment.
  - `textAttachments: "file"` restores the previous output.
  - **Output change:** this affects only attachments that carry a text `data:` URL.
- **`toVercelAIMessage()` did not type-check as an AI SDK `ModelMessage`.** Calls without a role (or with `role: "user"`) now return `VercelAIUserMessage` (`role: "user"`), so `streamText({ messages: [toVercelAIMessage(ready)] })` compiles without a cast. Existing `VercelAIMessage` annotations still compile.
- **`state.canSubmit` went stale when `allowEmptySubmit` or `allowConcurrentSubmit` was unset.** Removing either prop (the value becomes `undefined`) left `<PromptBox.SubmitButton />` enabled while `submit()` did nothing.
- **`<PromptBox.AttachButton />` ignored `accept` / `maxFiles` prop changes** until the next unrelated state change. It now reads the new render-time `options` returned by `usePromptBox`.
- **Trigger detection was O(n²)** on long text containing many non-boundary trigger characters (about 190 ms per keystroke at 100k characters). It now stops after the first rejected non-overlapping occurrence, giving identical results in linear time.
- **A browser-local `blob:` preview hid an attachment's `meta.url`** in the serializers, so hosted image URLs became placeholders. Disallowed `blob:` URLs are now skipped in favour of the next candidate, and a `meta.url` wins over a `blob:` preview even with `allowBlobUrls: true`. URL scheme checks only inspect a short prefix, so multi-megabyte data URLs are not copied for them.
- **A stuck IME composing flag** (a layout or IME that never fires `compositionend`) is now cleared on blur, so `Enter` keeps working.
- Dev only: `parse5` is overridden to `^8.1.1` (GHSA-wp8c-jm64-5g84, via `jsdom`). `npm audit` reports 0 vulnerabilities.

### Added
- `toOpenAIResponsesContent(payload, options)`: OpenAI **Responses API** content (`input_text`, `input_image`, `input_file` with `file_data` or `file_url`). `toOpenAIContentParts` remains the Chat Completions serializer.
- `imagePart: "file"` for `toVercelAIMessage`. AI SDK 7 deprecated the `image` content part, so this emits `{ type: "file", data, mediaType: "image/…" }` instead. Opt-in; the default is unchanged.
- `toVercelAIUIMessage(payload, { id, metadata })`. Server-side `validateUIMessages` requires an id.
- `readAttachmentsAsDataUrls` options `maxTotalBytes` (a total budget, applied in attachment order) and `concurrency` (default `4`, `Infinity` = unbounded). Every numeric option (`maxBytes`, `maxTotalBytes`, `concurrency`, `maxInlineTextChars`, MCP `maxLabelLength`/`maxDescriptionLength`) falls back to its default for `NaN` or negative values, and for `Infinity` where unbounded makes no sense.
- `uploadAttachments(payload, upload, { concurrency, filter, onError })`: uploads files with your own function and stores safe `http(s)` URLs in `meta.url`, for hosted-URL flows instead of base64. Return `null`/`undefined` to skip a file without an error.
- **MCP:** `mcpPromptsToTriggerItems()` maps MCP prompts to `/commands`, `mcpResourcesToTriggerItems()` maps resources to `@mentions`, and `getMcpReferences(payload)` collects the picked prompts and resources on the server.
  - Structural types only (no MCP SDK dependency).
  - Server-provided text is sanitised (control, bidi and zero-width characters stripped, lengths capped). Names and URIs containing such characters, scheme-less URIs and `javascript:`/`vbscript:`/`data:` URIs are skipped. Resource URIs are never fetched. Deduplication uses collision-free keys.
  - `getMcpReferences()` returns client-submitted data: re-validate it against your own MCP lists on the server.
- `pasteFilesWithText?: "both" | "prefer-text"` (default `"both"`). `"prefer-text"` drops the rendered image that Excel, Google Sheets, Word and Numbers put on the clipboard next to copied text and HTML.
- `newlineOnTouchEnter?: boolean` (default `false`): on coarse-pointer (touch) devices, `Enter` inserts a newline and `<PromptBox.SubmitButton />` sends.
- `inferMimeTypeFromName(name)`, `CreateFileAttachmentsOptions`, and the `inferMimeType` option (see Changed).
- `<PromptBox.SubmitButton refocusInput>` (see Changed).
- `usePromptBox().options`: the options resolved for the current render.
- Tooling and agent docs:
  - `type-tests/` compiles the documented snippets against real `ai@7` and `@ai-sdk/react` types (devDependencies only).
  - `scripts/smoke.mjs` is a dist smoke test.
  - `context7.json`.
  - The GitHub Pages site now serves `llms.txt`, `llms-full.txt`, `AGENTS.md` and `registry/prompt-composer.json`.

### Changed
- **`readOnly` now blocks UI submission:** `state.canSubmit` is `false`, so `<PromptBox.SubmitButton />` is disabled, matching `Enter`, which was already blocked. A programmatic `engine.submit()` still sends, and the Stop action still works while streaming.
- **`<PromptBox.SubmitButton />` moves focus back to the textarea after a click** (`refocusInput`, default `true`). Pass `refocusInput={false}` for the previous behaviour.
- **Empty `File.type` is inferred from the file extension** (`inferMimeType`, default `true`). For example, `notes.md` becomes `text/markdown` instead of `application/octet-stream`, which affects `accept` MIME matching and `readAttachmentsAsDataUrls`. Types reported by the browser are never changed. Pass `inferMimeType: false` (engine/`<PromptBox>`) or `createFileAttachments(files, { inferMimeType: false })` to opt out.
- CI:
  - Runs `typecheck:types`, the dist smoke test, publint and attw (node16 profile) on Node 20, 22 and 24.
  - A new job runs the dist smoke test on Node 18, so `engines.node >=18` is now tested.
- The shadcn registry block now depends on `promptbox@^1.6.0`. The demo shows MCP items, the Responses serializer and `pasteFilesWithText`, and pins `esm.sh/promptbox@1.6.0`.
- Measured bundle size (min+gzip): ~20.2 KB core (was 16.8 KB) and ~24.7 KB React (was 24.2 KB). The package is tree-shakeable: an app using `PromptBox`, `toVercelAIUIMessage` and `readAttachmentsAsDataUrls` bundles ~27.7 KB (was 25.6 KB).
- The README comparison now includes `prompt-area`, the closest zero-dependency alternative.

## [1.5.0] - 2026-12-21

### Added
- **`<PromptBox.SubmitButton />`** (`PromptBoxSubmitButton`): an accessible send button. It is disabled unless `state.canSubmit`. While `state.canStop` is true it becomes a stop control (`stopWhenStreaming`, default `true`). It exposes `data-status="ready|submitting|streaming"`, `data-action="submit|stop"`, and a render prop `({ status, canSubmit, isStopAction })`.
- **`<PromptBox.AttachButton />`** (`PromptBoxAttachButton`): a native file-picker button with a hidden `<input type="file">`. `accept` defaults to the composer's `accept`, and `multiple` defaults to `maxFiles !== 1`. Picked files go through the same validation as paste and drop.
- `engine.addFiles(files)`, plus `addFiles()` and `focus()` on `usePromptBox`.
- `createFileAttachments(fileList)`: converts `FileList` / `File[]` into `FileAttachment`s.
- **`submitMode?: "enter" | "mod-enter" | "none"`** option, and `engine.getSubmitMode()`. `"mod-enter"` keeps `Enter` for newlines and sends on `Cmd/Ctrl+Enter`. The default `"enter"` mode now also submits on `Cmd/Ctrl+Enter`. `submitOnEnter: false` still means `"none"`.
- `PromptEngineState.canSubmit`: accounts for disabled, empty, pending-submit, streaming, `allowEmptySubmit` and `allowConcurrentSubmit`.
- `PromptEngineState.canStop`: `isStreaming` and an `onStop` handler.
- **`toVercelAIUIMessage(payload)`**: an AI SDK 5+ UI message (`{ role, parts: [text, FileUIPart] }`) ready for `useChat().sendMessage()`.
- **`readAttachmentsAsDataUrls(payload, { maxBytes, filter })`** and `readFileAsDataUrl(blob)`: inline attachment bytes as `data:` URLs so remote models receive the file instead of an unreachable `blob:` URL. The default filter covers raster images, PDF, JSON, text, Markdown and CSV, up to 20 MiB.
- `FileAttachment.dataUrl`: every serializer now prefers it over `previewUrl`.
- `loadingContent` prop on `<PromptBox.Popover>`.
- `promptbox/llms-full.txt` package export.

### Fixed
- **AI SDK 5+ compatibility**: `toVercelAIMessage()` image and file parts now carry `mediaType`. AI SDK 5 renamed `mimeType` to `mediaType` and requires it on file parts. The legacy `mimeType` is still emitted for AI SDK 4.
- **Security – `sanitizeUrl({ allowRelative: true })`**: now rejects backslash "relative" URLs such as `/\evil.example/x.png`. Browsers normalise these to protocol-relative `//evil.example`, so attachment previews could load third-party images.
- `insertToken()` and `selectTriggerItem()` now clone the inserted token. Before, mutating the caller's token object, or a trigger item's `meta`/`data`, silently changed editor state.
- `cloneToken()` no longer adds an explicit `meta: undefined` key to mentions and commands without metadata.
- `UndoStack` / `maxUndoStack`: `NaN` and `Infinity` capacities previously made the undo stack unbounded. They now fall back to the default of 100.

### Changed
- Dev tooling: vitest `^4.1.12` and a patched esbuild. `npm audit` now reports 0 vulnerabilities, down from 2 critical, 1 moderate and 1 low, all dev-only.
- CI now runs `npm ci` on Node 20, 22 and 24, plus `npm run size`, `npm pack --dry-run` and `npm audit --audit-level=high`. The Pages deploy uses `npm ci` on Node 22.
- Docs, `llms.txt`, `llms-full.txt`, `AGENTS.md`, `skills/promptbox/SKILL.md`, the shadcn registry block and the demo now use `SubmitButton` / `AttachButton` and show the `useChat` recipe.
- Measured bundle size (min+gzip) is ~16.8 KB core and ~24.2 KB React. Before this release it was 16.0 KB and 23.4 KB; the older README figures were stale.

## [1.4.1] - 2026-12-21

### Security & Fixes
- **Strict `blob:` & `data:` URI validation (`src/core/url.ts`):** `sanitizeUrl()` now validates `blob:` URLs via `new URL()` and rejects spoofed nested schemes (e.g. `blob:javascript:`, `blob:vbscript:`, `blob:data:`, `blob:file:`, `blob:blob:`) while remaining compatible with synthetic `blob:<id>` test mocks; `parseBase64DataUrl()` verifies the `data:` prefix before slicing.
- **Demo:** Updated demo version labels and CDN URLs to `v1.4.1`.

## [1.4.0] - 2026-12-20

### Added
- **Shell-style sent-prompt history**: Added `maxSentHistory` option (`0` disables recording, takes precedence over `maxHistory`), `recallPreviousPrompt()`, `recallNextPrompt()`, and `getSentHistory()` on `PromptEngine` and `usePromptBox`, plus `PromptHistory.clear()`. Preserves structured drafts when stepping up and restores them when stepping back down past the newest sent entry, respecting `clear()`, multiline caret position, open popovers, and IME composition.
- **Zero-dependency voice dictation (`src/core/dictation.ts`)**: Exported `DictationAdapter`, `DictationCallbacks`, `DictationError`, `DictationState`, `WebSpeechDictationOptions`, minimal Web Speech interfaces, `isWebSpeechSupported()`, and `createWebSpeechDictation()` with SSR safety, duplicate-start guard, interim/final separation, and full listener detachment on `stop()`, `abort()`, and `onend`.
- **`<PromptBox.VoiceButton />`** (`PromptBoxVoiceButton`): Accessible (`aria-pressed`, `aria-label`, SSR hydration-safe `isSupported` check) dictation button supporting custom `DictationAdapter`s, interim preview (`data-interim`, `onInterimTranscript`, render prop), non-clobbering undoable caret insertion, and auto-abort on unmount or when `disabled`/`readOnly`/`isStreaming` becomes `true`.
- **AI SDK multimodal serializers (`src/core/serializers.ts`)**: Exported `toVercelAIMessage()`, `toOpenAIContentParts()`, `toAnthropicContentBlocks()`, and their TypeScript types. Never mutates input payloads, supports `includeContext`, `resolveAttachmentUrl`, `allowBlobUrls` (default `false`), `onUnsafeUrl` (`"omit" | "placeholder" | "throw"`), `includeFilePlaceholders`, `imageDetail`, and `includeSeparatePastes`.
- **Streaming / stop ergonomics**: Added `isStreaming?: boolean` and `onStop?: () => void` on `PromptBoxOptions`, `isStreaming: boolean` on `PromptEngineState`, `data-streaming` on root, `engine.stop()` / `ctx.stop()`, double-submit guarding on `Enter`/`submit()` while streaming, `Escape` stop (after closing any open popover or token preview), and **`<PromptBox.StopButton />`** (`PromptBoxStopButton`, with `hideWhenIdle`).
- **URL allowlist utility (`src/core/url.ts`)**: Exported `sanitizeUrl()` and `SanitizeUrlOptions` rejecting `javascript:`, `vbscript:`, `file:`, `data:text/html`, `data:application/xhtml+xml`, `data:image/svg+xml`, and ASCII control-character obfuscation (e.g. `java\tscript:`).
- Added `SECURITY.md` to published `package.json` `files` and refreshed `llms.txt`, `llms-full.txt`, `AGENTS.md`, `SECURITY.md`, `skills/promptbox/SKILL.md`, `README.md` (with competitor comparison table vs `assistant-ui` and Vercel AI Elements), and `demo/index.html`.

### Fixed
- **Prototype pollution & circular-reference safety (`src/core/tokens.ts`, `src/core/draft.ts`)**: `cloneTokens()` now strips `__proto__`, `constructor`, and `prototype` keys and tracks visited objects with a `WeakMap`; `deserializeDraft()` recursively sanitizes `meta` and `data` records.
- **Unsafe image preview URL hardening (`src/react/PromptBox.tsx`)**: `<PromptBox.Attachments>` validates `previewUrl` via `sanitizeUrl()` (allowing `blob:`, `http:`, `https:`, safe raster `data:image/*`, and single-slash/dot-relative URLs while omitting dangerous schemes).
- **ReDoS hardening (`src/core/paste.ts`)**: Replaced SQL `/\bSELECT\b[\s\S]+\bFROM\b/i` with linear O(n) `exec` + `slice` matching and tightened `/;\s*$/m` to `/;[ \t]*$/m`. Guarded undefined `file.type` in `extractFilesFromClipboard()`.
- **UTF-16 surrogate pair integrity (`src/core/tokens.ts`)**: Prevented `reconcileTextChange()` and `reconcileSerializedChange()` prefix/suffix diffs from splitting surrogate pairs (e.g. `😀` vs `😎`). Guarded `NaN`/`Infinity` in `getCursorFromTextOffset()`.
- **Fuzzy ranking bug (`src/core/triggers.ts`)**: Fixed `fuzzyFilterItems` so `valueScore` only replaces `bestScore` when `valueScore - 10 > bestScore`.
- **Engine edge cases (`src/core/engine.ts`)**: Reset history navigation on `removeToken()` and inline `expandPaste()`; swap reversed `selectionRange` (`start > end`) on `paste()`; guard non-array trigger provider responses and negative `maxResults`; clear `abortController` on settle; avoid clobbering concurrent submit history on failure; support `maxSentHistory: 0`.
- **React & iframe edge cases (`src/react/PromptBox.tsx`, `src/react/usePromptBox.ts`)**: Fixed stuck `pointer` cursor in `HighlightOverlay` when hovering a stale chip; used `ownerDocument.getElementById` in `PromptBoxPopover` `scrollIntoView`; safely formatted circular/`BigInt` metadata in `TokenPreview`; handled `DOMStringList` drag types without `.includes`; replaced fallback selector escaping in `inspectToken` with attribute scan when `CSS.escape` is absent; guarded `\r|\n` on `ArrowUp`/`ArrowDown`.

## [1.3.0] - 2026-12-13

### Added
- `PromptEngine.setTokens(tokens, { pasteAttachments?, cursorOffset? })` and `PromptEngine.loadDraft(draft | json | null)` to restore persisted drafts into a live editor (undoable, fires `onChange`).
- `createStorageDraftAdapter(key, storage?, { excludePastes?, maxAge? })` and `serializeDraft(input, { excludePastes? })`: opt out of persisting raw pasted content and expire stale drafts (`DraftSerializeOptions`, `StorageDraftAdapterOptions`).
- `onSubmitError?: (failure: PromptSubmitFailure) => void` option (`reason: "error" | "cancelled"`, `error`, `payload`, `restored`).
- `revokePreviewUrlsOnSubmit?: boolean` option (default `true`).
- `reconcileSerializedChange(tokens, nextSerializedText)` helper.
- `interactiveTokens?: boolean` prop on `<PromptBox.HighlightOverlay>` (default `true`); `data-placement="top|bottom"` on `<PromptBox.Popover>`.

### Fixed
- **Iframes**: `getCaretCoordinates` now uses the textarea's `ownerDocument`/`defaultView` (mirror appended to the owning document). Popover/TokenPreview portals, outside-click/Escape listeners, `inspectToken` lookup and focus checks also use the owner document.
- **Failed async submit no longer clobbers new input**: if the user typed while an async `onSubmit` was pending, a rejection or `false` keeps the current input (the failed prompt remains in `ArrowUp` history and is passed to `onSubmitError`). Untouched/empty composers are still restored.
- **Submit errors are no longer swallowed**: sync throws and async rejections are reported to `onSubmitError`, or logged with `console.error` when no handler is set. `submit()` still never rethrows (non-breaking).
- **Blob URL leaks**: preview URLs of submitted attachments are revoked once `onSubmit` settles successfully (kept on failure/rollback).
- **StrictMode / `<Activity>` remount**: `resume()` recreates `blob:` previews revoked by `destroy()`, so still-displayed attachment thumbnails keep working.
- **Enter with an open popover and no selectable items** (loading or no matches) dismisses the popover instead of submitting the raw `@query`; the next Enter submits.
- **Hook hygiene**: `usePromptBox` no longer mutates refs during render and syncs options in an isomorphic layout effect, so a controlled `value` never lags a commit.
- **Controlled `value` preserves chips**: external value changes are diffed in serialized space; only chips touched by the change degrade to text (previously every chip was wiped).
- **HighlightOverlay no longer blocks the textarea**: the overlay and all chips are `pointer-events: none`; chip click/hover is resolved by hit-testing textarea pointer events (drags/selections ignored). No interactive elements remain inside the `aria-hidden` overlay (removed dead `onBlur`); use `<PromptBox.Attachments>` as the accessible alternative.
- **Popover positioning**: re-measures on scroll (any scroll container, capture) and window resize of the owner window, and flips above the caret when there is not enough room below.
- **TokenPreview** uses `position: absolute` (relative to its offset parent) when not portaled; `position: fixed` is only used for portals.
- **Clipboard dedupe** only drops the *same* `File` object; distinct images sharing a name/size/type (e.g. `image.png`) are kept.
- **Trigger item equality** now includes `keywords`, `meta`, and `data`, so results re-filter when only those change.
- **Triggers never open mid-path**: a query containing its own trigger character (e.g. `/usr/local/bin`) is literal text.
- **Undo/redo attachment order**: file and paste attachments keep their original interleaved order.
- **Read-only composers** no longer open the (unusable) trigger popover; toggling `readOnly`/`disabled` re-evaluates the trigger.
- `isSubmitting` is tracked with a pending counter so `allowConcurrentSubmit` no longer clears it while another submit is still pending.
- **Package exports**: `require` condition now resolves `.d.cts` types for `.` and `./react` (correct CJS typings under `"type": "module"`).
- Docs/demo/llms/skill files updated to v1.2.0; README size claims updated to measured `~13 KB` core / `~20 KB` React (min+gzip).

### Behaviour changes
- HighlightOverlay chips are no longer `pointer-events: auto`; custom CSS relying on chip `:hover` should use the `data-hovered="true"` attribute instead.
- Submitted attachment `blob:` previews are revoked after a successful submit (set `revokePreviewUrlsOnSubmit: false` to keep them).
- Unhandled submit errors now produce a `console.error` (provide `onSubmitError` to handle them).
- Enter on an open-but-empty popover dismisses it rather than submitting.

## [1.2.0] - 2026-12-07

### Added
- **Token & Character Budget Estimator (`src/core/budget.ts`)**: Exported `estimateTextTokens`, `estimatePromptTokens`, `TokenEstimateOptions`, `TokenEstimate`, `TokenEstimateInput`, and `TokenCounter`, plus `getTokenEstimate(options?: TokenEstimateOptions): TokenEstimate` on `usePromptBox`. Handles CJK, Latin/numeric, punctuation, inline `PasteToken`s, tray `PasteAttachment`s, and `FileAttachment`s without double-counting, and supports custom `tokenizer` and `maxTokens` / `isOverBudget`.
- **Rich Token Draft Persistence (`src/core/draft.ts`)**: Exported `SerializedPromptDraft`, `DraftStorageLike`, `DraftAdapter`, `DraftInput`, `serializeDraft`, `deserializeDraft`, and `createStorageDraftAdapter`. Serializes version 1 JSON preserving `@mentions`, `/commands`, `PasteToken`s, and tray `PasteAttachment`s while safely omitting `File` objects, and gracefully handles corrupt JSON, `QuotaExceededError`, and SSR `null` storage.

### Fixed
- **Cross-Document / Iframe Computed Styles (`src/react/PromptBox.tsx`)**: Replaced `window.getComputedStyle(...)` in `PromptBoxInput` auto-resize and `PromptBoxHighlightOverlay` metric syncing with `(el.ownerDocument.defaultView ?? window).getComputedStyle(...)` so editors rendered inside iframes or portal documents read styles from the owning window.

## [1.1.0] - 2026-12-05

### Added
- **Interactive Inline Token Inspection & `<PromptBox.TokenPreview>`**:
  - Added `activePreviewToken`, `inspectToken(token, rect?)`, and `dismissTokenPreview()` to `usePromptBox` / `PromptBoxContext` (`ActivePreviewToken`, `TokenPreviewRect`).
  - Added `onTokenClick` and `onTokenHover` callbacks on `<PromptBox>` and `<PromptBox.HighlightOverlay>`.
  - Updated `PromptBoxHighlightOverlay` to render hit-testable token `<span>` chips (`pointerEvents: "auto"`, `cursor: "pointer"`, `data-promptbox-token-id`, `zIndex: 20`) while keeping wrapper and non-token text `pointerEvents: "none"` so typing and text selection work normally.
  - Added `<PromptBox.TokenPreview>` (`PromptBoxTokenPreview` exported from `promptbox/react`) with floating/portal positioning, Escape/outside-click dismissal, default preview card (trigger badge, label, `token.data`/`meta` metadata & snippet, Remove Token + Close buttons), and custom `renderToken(token, { remove, close })` support.
  - Added optional `data?: Record<string, unknown>` on `MentionToken`, `CommandToken`, `PasteToken`, and `TriggerItem` (cloned and propagated by `PromptEngine`).
- **Live React 19 Demo (`demo/index.html`)**: Upgraded the GitHub Pages playground to mount real React 19 + `./dist/react.js` via `<script type="importmap">` (with pure-engine offline fallback and status badge) showcasing `<PromptBox.TokenPreview />`, `<PromptBox.HighlightOverlay />`, `<PromptBox.Popover />`, and `<PromptBox.Attachments />`.

## [1.0.0] - 2026-12-05

### Added
- **Documentation & Live Playground**: Added comprehensive [`docs/GUIDE.md`](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md), slimmed `README.md`, and upgraded `demo/index.html` with Copy JSON buttons, overflow scroll cues, and a one-click Sample Prompt preset.
- **Stable `1.0.0` Release**: Finalized headless core (`10,203 B` min+gzip) and React 18/19 compound primitive APIs (`14,815 B` min+gzip) with GitHub Pages demo homepage (`https://ytahirkose.github.io/promptbox/`).

### Fixed
- **HighlightOverlay Zero-Ghosting Alignment (`PromptBoxHighlightOverlay` & `demo/index.html`)**: Synced `whiteSpace`, `wordBreak`, `overflowWrap`, and scrollbar-aware `clientWidth`/`clientHeight` dimensions, and enforced `color: transparent` across all overlay text spans and `<mark>` pills so characters never double-render or ghost across OS/zoom levels.
- **Demo Initial Live Payload**: Live Payload Inspector (`getSubmitPayload()`) now renders immediately on initial load alongside `esm.sh/promptbox@1.0.0` and inline fallback support.

## [0.2.0] - 2026-12-05

### Fixed
- **P0-1 Infinite Re-render Loop**: `PromptEngine.updateOptions()` now structurally compares `triggers` configuration keys and item entries rather than array/function references, stores inline callbacks without spurious commits, and bails out of `commit()` when snapshots are unchanged.
- **P0-2 React `<StrictMode>` Double-Invocation**: `usePromptBox` owns its internal engine via lazy `useState` and cleanly separates `abortPendingSearches()` / `resume()` from listener teardown so `useSyncExternalStore` stays wired across StrictMode mount/cleanup/remount cycles.
- **P0-3 Structured History & Failed Async Submit Rollback**: `PromptHistory` stores deep-cloned `PromptToken[]` snapshots preserving `@mention` and `PasteToken` chips on `ArrowUp`/`ArrowDown` and draft recovery. `engine.submit()` guards against concurrent double submits (`isSubmitting`) and restores pre-submit tokens, attachments, and undo stack when `onSubmit` throws or returns/resolves to `false`.
- **P0-4 Caret-Anchored Reconciliation & Atomic Navigation**: `reconcileTextChange` anchors insertions/deletions to `selectionOffset` (fixing `@@app.ts` prefix teleportation), added `deleteForward` for atomic `Delete` key removal, and snapped `ArrowLeft`, `ArrowRight`, `onClick`, and `onSelect` outside atomic chip spans.
- **P0-5 Blob URL Leaks**: `removeAttachment()`, `clear({ clearAttachments: true })`, and `destroy()`/`dispose()` revoke `blob:` `previewUrl` entries via `URL.revokeObjectURL`.
- **P0-6 Stable Ref Merging**: `usePromptBox` caches merged `<textarea>` ref callbacks per user ref identity so typing never tears down or re-attaches refs.

### Added
- **Smart Paste Tray Mode (`pasteMode?: "tray" | "inline"`, default `"tray"`)**: Collapsed pastes become `PasteAttachment` items (`kind: "paste"`, `label`, `lineCount`, `charCount`, `pasteKind`, `content`) in `<PromptBox.Attachments>` with **Preview**, **Expand**, and **Remove** actions while keeping `"inline"` mode fully supported.
- **`<PromptBox.HighlightOverlay />`**: Zero-dependency scroll- and metric-synced mirror overlay painting pill highlights (`data-token-kind="mention|command|paste"`) behind inline tokens using `getTokenSpans()`.
- **Auto-Resize `<PromptBox.Input>`**: Smooth automatic height growth between `minRows` and `maxRows` (`autoResize = true` by default).
- **Caret-Following & Portal Popover**: Added `getCaretCoordinates(textarea, offset)` (`src/core/caret.ts`), optional `portal?: boolean | HTMLElement` and `followCaret` on `<PromptBox.Popover>`, outside-click dismiss, `onMouseMove` hover selection sync, and `scrollIntoView({ block: "nearest" })`.
- **Production Form & File Validation**: Added `disabled`, `readOnly`, controlled `value` / `defaultValue`, `clearOnSubmit`, `allowConcurrentSubmit`, `maxFiles`, `maxFileSize`, `accept` (`onFileRejected`), clipboard image-filename dedupe (`shouldSkipSyntheticFilenamePaste`), and `<img>` thumbnail rendering in `<PromptBox.Attachments>`.
- **Distribution & Tooling**: Added `registry/prompt-composer.json` (shadcn v4 block), standalone `demo/index.html` playground, `llms-full.txt`, expanded `llms.txt`, `sourcemap: true`, `npm run size` script, and package exports for `./llms.txt` and `./package.json`.

## [0.1.0] - 2026-12-04

### Added
- Zero-dependency linear token stream engine (`insertText`, `insertToken`, `deleteBackward`, `removeToken`, `expandPasteToken`, `serializeTokens`).
- Smart Paste-Collapse (`analyzePaste`) with automatic `JSON`, `Code`, `Log`, and `Pasted text` classification plus clipboard/drop file extraction (`extractFilesFromClipboard`).
- Boundary-safe trigger detection (`detectActiveTrigger`) ignoring inline punctuation like `user@example.com` and zero-dep ranked fuzzy matcher (`fuzzyFilterItems`).
- Bounded `UndoStack` (preserving atomic chips and collapsed paste tokens) and terminal-style `PromptHistory` with draft preservation.
- Framework-agnostic `createPromptEngine` / `PromptEngine` compatible with `useSyncExternalStore` and stale-guarded async trigger providers.
- React 18/19 headless bindings (`usePromptBox`, `PromptBox`, `PromptBox.Input`, `PromptBox.Trigger`, `PromptBox.Popover`, `PromptBox.Attachments`, `PromptBox.Chip`) with full IME/CJK composition safety and ARIA combobox/listbox semantics.
- Full SSR safety (`renderToString` compatible, `"use client"` on React entrypoint).
