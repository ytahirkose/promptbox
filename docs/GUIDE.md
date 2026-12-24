# promptbox Guide & Recipes

Complete guide for **`promptbox` v1.8.0** — zero-dependency headless AI prompt composer (`~22.6 KB` min+gzip core / `~26.5 KB` min+gzip with React 18/19 bindings; `sideEffects: false`, so unused serializers/helpers are tree-shaken).

- **[Live React 19 Interactive Demo →](https://ytahirkose.github.io/promptbox/)**
- **[Changelog →](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md)**

---

## Why `promptbox`?

| Capability | Naive `<textarea>` | Raw `contentEditable` | TipTap / Lexical | `promptbox` |
| --- | --- | --- | --- | --- |
| Bundle size (min + gzip) | ~0 KB | ~0 KB | ~90–284 KB | **~22.6 KB core / ~26.5 KB React** |
| Runtime dependencies | 0 | 0 | Many (ProseMirror, plugins) | **0** |
| Atomic `@mention` / `/command` chips | Broken | Fragile DOM | Yes | **Yes (linear token stream)** |
| Inline pill highlights (`HighlightOverlay`) | No | Fragile spans | Yes | **Yes (metric-synced hit-testable `<span>`)** |
| Interactive token preview (`TokenPreview`) | No | Fragile | Custom | **Built-in (`onTokenClick`/`onTokenHover`)** |
| Smart Paste-Collapse (`tray` & `inline`) | No | No | Custom plugin | **Built-in (`JSON`/`Code`/`Log`)** |
| IME / CJK Enter safety (JA/ZH/KO) | Manual | Notoriously buggy | Partial | **Built-in (4-layer guard)** |
| `Cmd/Ctrl+Z` restores chips & pastes | No | Lost on DOM edits | Yes | **Yes (`UndoStack`)** |
| `ArrowUp`/`ArrowDown` history + draft | Manual | Manual | Manual | **Built-in (`maxSentHistory`, preserves chips)** |
| Voice dictation (`Web Speech`) | Manual | Manual | Plugin | **Built-in (`createWebSpeechDictation`, `<PromptBox.VoiceButton />`)** |
| Multimodal AI SDK serializers | Manual | Manual | Manual | **Built-in (`toVercelAIUIMessage`, `toVercelAIMessage`, `toOpenAIContentParts`, `toOpenAIResponsesContent`, `toAnthropicContentBlocks`, `readAttachmentsAsDataUrls`, `uploadAttachments`)** |
| MCP prompts / resources in the composer | Manual | Manual | Manual | **Built-in (`mcpPromptsToTriggerItems`, `mcpResourcesToTriggerItems`, `getMcpReferences`)** |
| Streaming / Stop ergonomics | Manual | Manual | Manual | **Built-in (`isStreaming`, `onStop`, `<PromptBox.SubmitButton />` send/stop toggle, `<PromptBox.StopButton />`)** |
| Failed async `onSubmit` rollback | Manual | Manual | Manual | **Built-in (`isSubmitting` + restore)** |
| Email / URL non-trigger (`a@b.com`) | Manual regex | Manual | Plugin config | **Built-in boundary check** |
| React 18/19 + `<StrictMode>` + SSR | Yes | Hydration mismatches | Heavy setup | **Yes (`useSyncExternalStore`)** |

---

## Installation & Setup

### npm

```bash
npm install promptbox
```

Optional peer dependencies (only needed for `promptbox/react`): `react >= 18.0.0`, `react-dom >= 18.0.0`.

### shadcn/ui v4 Registry Block

```bash
npx shadcn@latest add https://ytahirkose.github.io/promptbox/registry/prompt-composer.json
# or: https://raw.githubusercontent.com/ytahirkose/promptbox/main/registry/prompt-composer.json
```

### Next.js App Router

`promptbox/react` emits `"use client";` at the top of both ESM and CJS bundles and is 100% SSR-safe (`renderToString` compatible). Use it directly inside Client Components without extra dynamic imports.

---

## Headless Tailwind v4 / shadcn Recipe

`promptbox` ships zero CSS and exposes ARIA attributes plus `data-*` state hooks:
- Root: `data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`, `data-streaming`.
- `<PromptBox.SubmitButton>`: `data-promptbox-submit`, `data-status="ready|submitting|streaming"`, `data-action="submit|stop"`. `<PromptBox.AttachButton>`: `data-promptbox-attach` (hidden input: `data-promptbox-file-input`). `<PromptBox.StopButton>`: `data-promptbox-stop`, `data-streaming`. `<PromptBox.VoiceButton>`: `data-promptbox-voice`, `data-state`, `data-listening`, `data-supported`, `data-interim`. `<PromptBox.Trigger>`: `data-promptbox-trigger`, `data-active`.
- `<PromptBox.Popover>`: `data-open`, `data-loading`, `data-placement="top|bottom"`; options: `data-active`, `aria-selected`.
- Overlay, chips & attachments: `data-highlight-overlay`, `data-token-kind="text|mention|command|paste|attachment"`, `data-promptbox-token-id`, `data-hovered`, `data-paste-kind`, `data-attachment-preview`, `data-promptbox-token-preview`.

```tsx
"use client";

import { PromptBox } from "promptbox/react";
import type { PromptSubmitPayload, TriggerConfig } from "promptbox";

const triggers: TriggerConfig[] = [
  {
    char: "@",
    items: async (query, signal) => {
      const res = await fetch(`/api/files?q=${encodeURIComponent(query)}`, { signal });
      return res.json();
    },
  },
  {
    char: "/",
    tokenKind: "command",
    items: [
      { id: "review", label: "review", value: "review", description: "Review staged diff" },
      { id: "tests", label: "tests", value: "tests", description: "Generate unit tests" },
    ],
  },
];

export function AiPromptBar({
  onSend,
}: {
  onSend: (payload: PromptSubmitPayload) => Promise<boolean | void>;
}) {
  return (
    <PromptBox
      triggers={triggers}
      accept="image/*,.ts,.md"
      maxFiles={5}
      maxFileSize={5 * 1024 * 1024}
      onSubmit={onSend}
      className="relative rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm transition data-[disabled=true]:opacity-60 data-[dragging=true]:border-blue-500 data-[dragging=true]:bg-blue-50/40 dark:border-zinc-800 dark:bg-zinc-950"
    >
      {() => (
        <>
          <PromptBox.Attachments className="mb-2 flex flex-wrap gap-1.5 empty:hidden" />

          <div className="relative">
            <PromptBox.HighlightOverlay className="text-sm leading-6" />
            <PromptBox.Input
              minRows={2}
              maxRows={8}
              placeholder="Message AI... Type @ for files, / for commands"
              className="relative z-10 w-full resize-none bg-transparent text-sm leading-6 text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <PromptBox.Trigger
                char="@"
                className="rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 data-[active=true]:bg-zinc-900 data-[active=true]:text-white dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                @ Context
              </PromptBox.Trigger>
              <PromptBox.Trigger
                char="/"
                className="rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 data-[active=true]:bg-zinc-900 data-[active=true]:text-white dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                / Command
              </PromptBox.Trigger>
            </div>

            <PromptBox.SubmitButton className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 data-[action=stop]:bg-red-600 dark:bg-zinc-100 dark:text-zinc-900">
              {({ status, isStopAction }) =>
                isStopAction ? "Stop" : status === "submitting" ? "Sending..." : "Send"
              }
            </PromptBox.SubmitButton>
          </div>

          <PromptBox.Popover
            portal
            className="z-50 w-72 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900"
          >
            {({ items, loading, getOptionProps }) =>
              loading ? (
                <div className="px-3 py-2 text-xs text-zinc-500">Searching...</div>
              ) : items.length === 0 ? (
                <div className="px-3 py-2 text-xs text-zinc-500">No matches</div>
              ) : (
                items.map((item, index) => (
                  <button
                    key={item.id}
                    {...getOptionProps(item, index)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-800 data-[active=true]:bg-zinc-100 dark:text-zinc-100 dark:data-[active=true]:bg-zinc-800"
                  >
                    <span className="font-medium">{item.label}</span>
                    {item.description ? (
                      <span className="text-zinc-400">{item.description}</span>
                    ) : null}
                  </button>
                ))
              )
            }
          </PromptBox.Popover>

          <PromptBox.TokenPreview portal />
        </>
      )}
    </PromptBox>
  );
}
```

---

## Core Architecture & Features

### 1. Smart Paste-Collapse (`pasteMode: "tray"` vs `"inline"`)
Large multi-line pastes (defaults: `collapsePasteLines: 12` or `collapsePasteChars: 800`) are classified automatically as **`JSON`**, **`Code`**, **`Log`**, or **`Pasted text`**:
- **`pasteMode: "tray"` (default)**: Stores collapsed pastes as `PasteAttachment` items (`kind: "paste"`) inside `<PromptBox.Attachments>` with **Preview**, **Expand** (into editor text), and **Remove** actions — keeping the `<textarea>` clean.
- **`pasteMode: "inline"`**: Inserts atomic `[JSON · 42 lines]` `PasteToken` chips inside the token stream.
- On submit, `payload.text` expands every tray and inline paste alongside canonical `mention.value` paths.

### 2. Bulletproof IME / CJK Composition Safety
Four-layer protection prevents Japanese, Chinese, and Korean IME confirmation (`Enter`) from prematurely submitting:
1. Active `compositionstart` .. `compositionend` tracking
2. `nativeEvent.isComposing`
3. `keyCode === 229`
4. Safari/WebKit's `< 50ms` post-`compositionend` timing window

If a keyboard layout or IME never fires `compositionend` (dead keys, some Android keyboards), blurring the textarea clears the composing flag so `Enter` keeps working.

### 3. `<PromptBox.HighlightOverlay />` Alignment, Zero Ghosting & Interactive Inspection
`<PromptBox.HighlightOverlay />` mirrors every layout-affecting computed CSS property (`fontFamily`, `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing`, `wordSpacing`, `tabSize`, `whiteSpace`, `wordBreak`, `overflowWrap`, `padding`, `border`, `clientWidth`, `clientHeight`, `scrollTop`, `scrollLeft`) from `<PromptBox.Input />` via `ResizeObserver` + passive `scroll`.
- The overlay and every span inside it (including token chips) are `pointer-events: none`, so typing, caret placement, and mouse text selection always reach the `<textarea>`.
- Token chips (`data-promptbox-token-id`, `data-token-kind="mention|command|paste"`) are still clickable: pointer events received by the `<textarea>` are hit-tested against chip rects, so a plain click on a chip opens `<PromptBox.TokenPreview />` and fires `onTokenClick` / `onTokenHover` (drags/selections are ignored; the textarea cursor becomes `pointer` over chips). Disable with `interactiveTokens={false}`.
- The overlay is `aria-hidden` and contains no focusable elements. For an accessible, keyboard-reachable alternative render `<PromptBox.Attachments />` (chips with labelled Remove/Expand buttons) or call `inspectToken(token)` from your own controls.
- **Rule:** Never add horizontal `padding` or `margin` to `[data-token-kind]` inside the overlay; doing so shifts character widths out of sync with the `<textarea>` caret.

### 4. Keyboard Shortcuts & Atomic Navigation

| Shortcut / Key | Behavior |
| --- | --- |
| `Enter` | Select active popover item (when open) or submit prompt (when closed; `submitMode="enter"`, the default) |
| `Cmd/Ctrl + Enter` | Submit (`submitMode="enter"` or `"mod-enter"`) |
| `Shift + Enter` | Insert newline (with `submitMode="mod-enter"`, plain `Enter` also inserts a newline; with `newlineOnTouchEnter`, plain `Enter` inserts a newline on touch / coarse-pointer devices) |
| `Tab` | Select active popover item when trigger menu is open |
| `Escape` | Dismiss trigger popover / token preview; otherwise call `onStop` while streaming |
| `ArrowUp` / `ArrowDown` | Navigate popover items (when open) or submitted prompt history (from the first/last visual row, preserving chips & draft) |
| `ArrowLeft` / `ArrowRight` | Snap cleanly outside atomic `@mention` / `/command` / `paste` chip boundaries |
| `Backspace` / `Delete` | Delete entire atomic chip in one keystroke when adjacent |
| `Cmd/Ctrl + Z` | Undo (restores deleted atomic chips and collapsed pastes) |
| `Cmd/Ctrl + Shift + Z` | Redo |

### 5. Async Rollback & File Validation
- **Concurrent submit guard & rollback**: While an async `onSubmit` promise is pending, `state.isSubmitting` blocks double submits (override via `allowConcurrentSubmit: true`). If `onSubmit` throws or returns/resolves to `false` (unless `clearOnSubmit="always"`), pre-submit tokens, attachments, and undo snapshots restore automatically — unless the user already typed new input while the async submit was pending, in which case that input is kept and the failed prompt stays reachable via `ArrowUp`.
- **Submit errors are surfaced**: pass `onSubmitError({ reason: "error" | "cancelled", error, payload, restored })` to handle failures (e.g. show a toast or retry with `payload`). Without it, thrown/rejected errors are logged via `console.error`; `submit()` never rethrows.
- **Preview URL cleanup**: after a cleared submission settles successfully, `blob:` `previewUrl`s of the submitted attachments are revoked (use `payload.attachments[i].file` for uploads). Set `revokePreviewUrlsOnSubmit: false` if you keep rendering those URLs (you then own revocation).
- **Enter with an open popover but nothing to select** (async results loading or "No matches") dismisses the popover instead of submitting the raw `@query`; press Enter again to submit.
- **File picker**: `<PromptBox.AttachButton />` (or `addFiles(fileList)` / `createFileAttachments(fileList)`) runs picked files through the same validation as paste and drop.
- **Office / spreadsheet pastes**: Excel, Google Sheets, Word and Numbers put copied cells on the clipboard as text, HTML **and** a rendered image, so a default paste adds both the text and an image attachment (the same problem is reported for other composers, e.g. vercel/ai-elements#509). Pass `pasteFilesWithText="prefer-text"` to keep only the text when the clipboard has non-empty text plus an HTML flavour; screenshots and copied image files still attach normally. The default stays `"both"`.
- **MIME inference**: browsers often report an empty `File.type` for `.md`, `.csv` or `.json`. With `inferMimeType` (default `true`) promptbox infers the type from the extension (`inferMimeTypeFromName`) so `accept="text/*"` and `readAttachmentsAsDataUrls` treat those files correctly. Known types reported by the browser are never changed; pass `inferMimeType: false` to keep `application/octet-stream`.
- **File & clipboard handling**: Configure `accept`, `maxFileSize`, `maxFiles`, `onFilesAdded`, and `onFileRejected`. Image `blob:` preview URLs are revoked automatically on removal, `clear({ clearAttachments: true })`, and `destroy()`. A URL that a pending async submit still uses is revoked once that submit succeeds. Synthetic filename text accompanying pasted clipboard images is deduped via `shouldSkipSyntheticFilenamePaste`.

---

## Compound Components & Hook Reference (`promptbox/react`)

### `<PromptBox>`
Accepts all `PromptBoxOptions` plus `engine?: PromptEngine`, `onTokenClick?: (token, event) => void`, `onTokenHover?: (token | null, event?) => void`, and `children` (`ReactNode | ((ctx: UsePromptBoxReturn) => ReactNode)`).
Exposes `data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`, `data-streaming`.

### `<PromptBox.Input>`
Props: `autoResize?: boolean` (default `true`), `minRows?: number`, `maxRows?: number` (default `8`), plus standard `<textarea>` attributes. Exposes ARIA `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`.

### `<PromptBox.HighlightOverlay>`
Props: `tokenClassName?: string | ((token: AtomicToken) => string)`, `unstyled?: boolean`, `onTokenClick?: (token, event) => void`, `onTokenHover?: (token | null, event?) => void`. `interactiveTokens?: boolean` (default `true`). The whole overlay is `pointerEvents: "none"`; chip clicks/hovers (`data-promptbox-token-id={token.id}`) are detected by hit-testing pointer events on the `<textarea>`, so selection is never blocked.

### `<PromptBox.TokenPreview>`
Floating/anchored inspection card rendered when `activePreviewToken` is set (supports `portal?: boolean | HTMLElement`, `unstyled?: boolean`, and `renderToken?: (token, { remove, close }) => ReactNode`). Default card displays trigger badge, label, canonical value, `token.data` / `meta` metadata & snippet, **Remove Token**, and **Close** (`×`), dismissing cleanly on `Escape` or outside click.

### `<PromptBox.Trigger>`
Props: `char?: string` (default `"@"`). Exposes `data-promptbox-trigger="true"`, `data-active="true|false"`, `aria-pressed`.

### `<PromptBox.Popover>`
Props: `portal?: boolean | HTMLElement`, `followCaret?: boolean`, `keepMounted?: boolean`, `emptyContent?: ReactNode`, `loadingContent?: ReactNode`, `children` render-prop `{ items, activeIndex, loading, query, char, caret, selectItem, getOptionProps }`.
Automatically exposes CSS vars `--promptbox-caret-top`, `--promptbox-caret-left`, `--promptbox-caret-height`, handles outside-click dismiss, `onMouseMove` hover sync, and `scrollIntoView({ block: "nearest" })`.

### `<PromptBox.Attachments>` & `<PromptBox.Chip>`
`<PromptBox.Attachments showTokens={true}>` renders inline atomic chips, tray `PasteAttachment` items (Preview / Expand / Remove), and `<img>` file thumbnails, or accepts a render-prop `{ tokens, attachments, removeToken, expandPaste, removeAttachment }`.

### `<PromptBox.SubmitButton>`
Send button. Disabled unless `state.canSubmit` (non-empty text/attachments, not `disabled` or `readOnly`, no pending submit, not streaming). With `stopWhenStreaming` (default `true`) it turns into a stop control while `state.canStop` (`isStreaming` + `onStop`), also in `readOnly` mode. After a click it moves focus back to the textarea (`refocusInput`, default `true`; pass `refocusInput={false}` to keep focus on the button). `readOnly` only blocks UI submission (button and `Enter`); a programmatic `engine.submit()` still sends. Exposes `data-promptbox-submit`, `data-status="ready|submitting|streaming"`, `data-action="submit|stop"`; children may be a render prop `({ status, canSubmit, isStopAction })`.

### `<PromptBox.AttachButton>`
Opens a hidden (`display: none`) `<input type="file">` (`accept` defaults to the composer's `accept`; `multiple` defaults to `maxFiles !== 1`; extra `inputProps`) and adds picked files via `addFiles()`. Prop changes (`accept`, `maxFiles`) apply on the same render.

### `<PromptBox.StopButton>` & `<PromptBox.VoiceButton>`
Standalone stop control (`hideWhenIdle`) and Web Speech / custom `DictationAdapter` dictation toggle.

### `usePromptBox(options)`
Returns `{ engine, state, options, inputRef, listboxId, getOptionId, isDragging, getCaretCoordinates, getTokenEstimate, getRootProps, getInputProps, submit, stop, addFiles, focus, clear, undo, redo, removeToken, expandPaste, removeAttachment, selectTriggerItem, openTrigger, activePreviewToken, inspectToken, dismissTokenPreview, onTokenClick, onTokenHover }`. `options` holds the options resolved for the current render (props, or `engine.getOptions()` for an external `engine`); read it in custom controls instead of `engine.getOptions()`, which is synced after render.

---

### Draft Persistence

```ts
import { createPromptEngine, createStorageDraftAdapter } from "promptbox";

const drafts = createStorageDraftAdapter("chat:42", undefined, {
  excludePastes: true, // don't persist raw pasted logs/code/secrets
  maxAge: 7 * 24 * 60 * 60 * 1000, // expire after a week
});
const engine = createPromptEngine({ onChange: () => drafts.save(engine.getSnapshot()) });
engine.loadDraft(drafts.load()); // restores chips + tray pastes (undoable)
```

- `engine.loadDraft(draft | json | null)` returns `false` for missing/invalid drafts; `engine.setTokens(tokens, { pasteAttachments?, cursorOffset? })` replaces content programmatically (keeps file attachments).
- Drafts store pasted content verbatim unless `excludePastes` is set; `File` objects are never persisted.

## Framework-Agnostic Core (`promptbox`)

```ts
import { createPromptEngine } from "promptbox";

const engine = createPromptEngine({
  triggers: [{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }],
});

engine.setText("@app", 4);
engine.selectTriggerItem(engine.getSnapshot().triggerItems[0]!);
const payload = engine.submit(); // { text, displayText, tokens, mentions, commands, pastes, attachments }
```

Core exports include:
- **Engine**: `createPromptEngine`, `PromptEngine`
- **Token stream**: `insertText`, `insertToken`, `deleteBackward`, `deleteForward`, `removeToken`, `expandPasteToken`, `reconcileTextChange`, `serializeTokens`, `getDisplayText`, `getTokenSpans`, `snapOffsetOutsideAtomicToken`, `getCursorTextOffset`, `getCursorFromTextOffset`, `normalizeTokens`, `cloneToken`, `cloneTokens`, `countLines`
- **Paste & files**: `analyzePaste`, `classifyPasteKind`, `extractFilesFromClipboard`, `createFileAttachments(files, { inferMimeType })`, `inferMimeTypeFromName`, `shouldSkipSyntheticFilenamePaste`, `matchesAccept`, `validateAttachments`, `revokeAttachmentPreviewUrl`, `normalizePastedText`, `isPasteAttachment`, `isFileAttachment`
- **Triggers, caret & history**: `detectActiveTrigger`, `fuzzyFilterItems`, `getCaretCoordinates`, `UndoStack`, `PromptHistory`

---

## Recipe: Vercel AI SDK `useChat` (AI SDK 5, 6 and 7)

```tsx
"use client";
import { useChat } from "@ai-sdk/react";
import { readAttachmentsAsDataUrls, toVercelAIUIMessage } from "promptbox";
import { PromptBox } from "promptbox/react";

export function Composer() {
  const { sendMessage, status, stop } = useChat();
  return (
    <PromptBox
      isStreaming={status === "submitted" || status === "streaming"}
      onStop={stop}
      accept="image/*,.pdf,.txt,.md,.csv,.json"
      onSubmit={async (payload) => {
        // Reads each attachment's File into a data: URL (images, PDF, text; <= 20 MiB each by default).
        // Text files are then sent as text parts, which every provider accepts.
        const ready = await readAttachmentsAsDataUrls(payload);
        await sendMessage(toVercelAIUIMessage(ready)); // { role: "user", parts: [text, FileUIPart...] }
      }}
    >
      <PromptBox.Attachments />
      <PromptBox.Input placeholder="Ask anything…" />
      <PromptBox.AttachButton />
      <PromptBox.SubmitButton />
    </PromptBox>
  );
}
```

- On the server use `convertToModelMessages(messages)` as usual (async since AI SDK 6). If you build model messages yourself, `toVercelAIMessage(ready)` returns a `{ role: "user" }` message that type-checks as an AI SDK `ModelMessage` (`streamText({ messages: [msg] })`, no cast). Image parts default to `{ type: "image", image, mediaType }` (legacy `mimeType` kept for AI SDK 4); AI SDK 7 deprecated that part, so pass `imagePart: "file"` to emit `{ type: "file", data, mediaType: "image/png" }`.
- **Text attachments** (`text/plain`, `text/markdown`, `text/csv`, `text/tab-separated-values`, `application/json`) are decoded and sent as a text part `<file name="notes.txt" type="text/plain">…</file>` (`textAttachments: "inline"`, the default). The OpenAI APIs and the AI SDK OpenAI provider reject `text/plain` file parts, so this works with every provider. Inlined text is capped by `maxInlineTextChars` (default `100_000`) with a visible `[… truncated after N characters]` marker; decoding honours the data URL `charset` (base64 and percent-encoded), strips a BOM, ANSI colour codes and C1 control characters, never splits a surrogate pair, and tolerates a few stray control characters; NUL bytes or mostly-binary data fall back to the `[Attached file: …]` placeholder. `textAttachments: "file"` restores file parts. File contents are user input: treat them as untrusted on the server (prompt injection). The `<file>` wrapper is framing for the model, not a security boundary; a `</file` inside the content (any case, fullwidth `＜／ｆｉｌｅ`, or with whitespace / invisible default-ignorable characters around the slash or inside the word) is rewritten to `<\/file` so a file cannot close the wrapper and fake another attachment.
- `readAttachmentsAsDataUrls(payload, { maxBytes, maxTotalBytes, concurrency, filter })`: `maxTotalBytes` caps the total inlined bytes (files that do not fit stay placeholders); `concurrency` (default `4`; `Infinity` = all at once) bounds parallel reads. Numeric options fall back to their defaults for `NaN` or negative values (and for `Infinity` where unbounded makes no sense, e.g. `maxInlineTextChars`).
- Server-side `validateUIMessages` needs an id: `toVercelAIUIMessage(ready, { id, metadata })`. `sendMessage` generates one when omitted.
- `useChat().sendMessage` does not reject on network/model errors (they land in `error`), so the composer is not restored automatically. Show `error` and let users recall the prompt with `ArrowUp`, or keep `clearOnSubmit` and re-insert `payload` yourself.
- Files that should not be inlined (large videos, archives) stay as text placeholders (`[Attached file: name (type)]`). Upload them yourself and supply `resolveAttachmentUrl: (file) => uploadedUrls.get(file.id)`.
- `toOpenAIContentParts(ready)` (Chat Completions: images, PDF `file` parts, text inlined), `toOpenAIResponsesContent(ready)` (Responses API: `input_text`, `input_image`, `input_file` with `file_data` or `file_url`) and `toAnthropicContentBlocks(ready)` (base64 image, PDF and plain-text document blocks) pick up the same inlined data.

## Recipe: hosted uploads instead of base64

```ts
import { uploadAttachments, toVercelAIUIMessage } from "promptbox";

const hosted = await uploadAttachments(
  payload,
  async (att) => (await fetch("/api/upload", { method: "POST", body: att.file })).text(), // returns an https: URL
  { concurrency: 3, onError: (att, err) => console.warn(att.name, err) },
);
await sendMessage(toVercelAIUIMessage(hosted)); // file parts point at the hosted URLs
```

Returned URLs must be `https:`/`http:` (validated with `sanitizeUrl`); anything else is reported to `onError` and the attachment is left unchanged. Return `null`/`undefined` to skip a file without an error. The URL is stored in `meta.url`, which serializers use when there is no inlined `dataUrl`; it wins over a browser-local `blob:` preview, even with `allowBlobUrls: true`.

## Recipe: MCP prompts as `/commands`, resources as `@mentions`

```tsx
import { getMcpReferences, mcpPromptsToTriggerItems, mcpResourcesToTriggerItems } from "promptbox";

// Client: lists come from your MCP client (e.g. @modelcontextprotocol/sdk, use-mcp, an API route).
const triggers = [
  { char: "/", items: mcpPromptsToTriggerItems(await client.listPrompts(), { server: "github" }) },
  { char: "@", items: mcpResourcesToTriggerItems(await client.listResources(), { server: "github" }) },
];
<PromptBox triggers={triggers} onSubmit={(payload) => send(payload)} />;

// Server: resolve what the user referenced before calling the model.
const { prompts, resources } = getMcpReferences(payload);
// prompts:   [{ type: "prompt", name, server, arguments: [{ name, required }] }] -> prompts/get
// resources: [{ type: "resource", uri, server, mimeType }]                      -> resources/read
```

- Accepts either the list result (`{ prompts }` / `{ resources }`) or the array. Structural types only: no dependency on the MCP SDK.
- Names, titles and descriptions come from MCP servers and are untrusted: control and bidi characters become spaces, Unicode tag characters (U+E0000–E007F) and other default-ignorable code points (zero-width space, soft hyphen, fillers, …) are removed, except ZWNJ/ZWJ and U+FE0E/U+FE0F, which are kept in titles and descriptions, whitespace is collapsed, and lengths are capped (`maxLabelLength` 80, `maxDescriptionLength` 200; at most 64 arguments per prompt). Items with invalid names/URIs (empty, whitespace, control/bidi/default-ignorable characters, URIs without a scheme, `javascript:`/`vbscript:`/`data:` URIs) are skipped. promptbox renders them as text, never HTML, and never fetches resource URIs; do not turn a resource URI into a link in a custom `renderToken` without `sanitizeUrl`.
- `getMcpReferences()` returns client-submitted data as is: on the server, re-validate `server`, `name`/`uri` and arguments against your own `listPrompts()` / `listResources()` results before calling `prompts/get` / `resources/read`.
- Prompt items insert `/name` commands; resource items insert `@uri` mentions (the chip shows the title/name).

---

## Recipe: let a browser agent use the composer (dom2mcp)

```tsx
import { AgentGuard, AgentProvider, useAgentBridge } from "dom2mcp/react"; // npm install dom2mcp
import { registerPromptTools } from "promptbox/dom2mcp";
import { PromptBox, usePromptBoxContext } from "promptbox/react";
import { useEffect } from "react";

function AgentTools() {
  const bridge = useAgentBridge();
  const { engine } = usePromptBoxContext();
  useEffect(() => registerPromptTools(bridge, engine), [bridge, engine]);
  return null;
}

<AgentProvider>
  <PromptBox onSubmit={send}>
    <AgentTools />
    <PromptBox.Input aria-label="Prompt" />
  </PromptBox>
  <AgentGuard /> {/* asks the user before anything is sent */}
</AgentProvider>;
```

| Tool | What it does | Approval |
| --- | --- | --- |
| `prompt_read` | Draft text, attachment names, available triggers | No |
| `prompt_write` | Appends text, or replaces the draft (undoable) | No |
| `prompt_find_references` | Searches the items of a trigger | No |
| `prompt_add_reference` | Adds one of those items as a chip | No |
| `prompt_submit` | Sends the draft | Always |

- `prompt_submit` gets the draft text as an argument, so the approval shows what will be sent. If the draft or the number of attachments changed in the meantime, nothing is sent.
- The agent can read the user's unsent draft, but not the contents of files and collapsed pastes. Use `tools: ["write"]` to register only some tools.
- Two composers on one page: give each its own `name` (`registerPromptTools(bridge, engine, { name: "reply" })`).
- While the user composes text with an IME, write calls fail with a message to try again.

`examples/agent-composer` is a complete app. It also shows layout checks with [layout-scan](https://www.npmjs.com/package/layout-scan).
