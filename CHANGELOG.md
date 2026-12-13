# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
