# promptbox Guide & Recipes

Complete guide for **`promptbox` v1.4.0** — zero-dependency headless AI prompt composer (`~15.9 KB` min+gzip core / `~23.4 KB` min+gzip with React 18/19 bindings).

- **[Live React 19 Interactive Demo →](https://ytahirkose.github.io/promptbox/)**
- **[Changelog →](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md)**

---

## Why `promptbox`?

| Capability | Naive `<textarea>` | Raw `contentEditable` | TipTap / Lexical | `promptbox` |
| --- | --- | --- | --- | --- |
| Bundle size (min + gzip) | ~0 KB | ~0 KB | ~90–284 KB | **~15.9 KB core / ~23.4 KB React** |
| Runtime dependencies | 0 | 0 | Many (ProseMirror, plugins) | **0** |
| Atomic `@mention` / `/command` chips | Broken | Fragile DOM | Yes | **Yes (linear token stream)** |
| Inline pill highlights (`HighlightOverlay`) | No | Fragile spans | Yes | **Yes (metric-synced hit-testable `<span>`)** |
| Interactive token preview (`TokenPreview`) | No | Fragile | Custom | **Built-in (`onTokenClick`/`onTokenHover`)** |
| Smart Paste-Collapse (`tray` & `inline`) | No | No | Custom plugin | **Built-in (`JSON`/`Code`/`Log`)** |
| IME / CJK Enter safety (JA/ZH/KO) | Manual | Notoriously buggy | Partial | **Built-in (4-layer guard)** |
| `Cmd/Ctrl+Z` restores chips & pastes | No | Lost on DOM edits | Yes | **Yes (`UndoStack`)** |
| `ArrowUp`/`ArrowDown` history + draft | Manual | Manual | Manual | **Built-in (`maxSentHistory`, preserves chips)** |
| Voice dictation (`Web Speech`) | Manual | Manual | Plugin | **Built-in (`createWebSpeechDictation`, `<PromptBox.VoiceButton />`)** |
| Multimodal AI SDK serializers | Manual | Manual | Manual | **Built-in (`toVercelAIMessage`, `toOpenAIContentParts`, `toAnthropicContentBlocks`)** |
| Streaming / Stop ergonomics | Manual | Manual | Manual | **Built-in (`isStreaming`, `onStop`, `<PromptBox.StopButton />`)** |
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
npx shadcn@latest add https://raw.githubusercontent.com/ytahirkose/promptbox/main/registry/prompt-composer.json
```

### Next.js App Router

`promptbox/react` emits `"use client";` at the top of both ESM and CJS bundles and is 100% SSR-safe (`renderToString` compatible). Use it directly inside Client Components without extra dynamic imports.

---

## Headless Tailwind v4 / shadcn Recipe

`promptbox` ships zero CSS and exposes ARIA attributes plus `data-*` state hooks (`data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`, `data-active`, `data-token-kind`).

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
      {({ submit, state }) => (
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

            <button
              type="button"
              disabled={state.isEmpty || state.isSubmitting}
              onClick={() => submit()}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {state.isSubmitting ? "Sending..." : "Send"}
            </button>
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

### 3. `<PromptBox.HighlightOverlay />` Alignment, Zero Ghosting & Interactive Inspection
`<PromptBox.HighlightOverlay />` mirrors every layout-affecting computed CSS property (`fontFamily`, `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing`, `wordSpacing`, `tabSize`, `whiteSpace`, `wordBreak`, `overflowWrap`, `padding`, `border`, `clientWidth`, `clientHeight`, `scrollTop`, `scrollLeft`) from `<PromptBox.Input />` via `ResizeObserver` + passive `scroll`.
- The overlay and every span inside it (including token chips) are `pointer-events: none`, so typing, caret placement, and mouse text selection always reach the `<textarea>`.
- Token chips (`data-promptbox-token-id`, `data-token-kind="mention|command|paste"`) are still clickable: pointer events received by the `<textarea>` are hit-tested against chip rects, so a plain click on a chip opens `<PromptBox.TokenPreview />` and fires `onTokenClick` / `onTokenHover` (drags/selections are ignored; the textarea cursor becomes `pointer` over chips). Disable with `interactiveTokens={false}`.
- The overlay is `aria-hidden` and contains no focusable elements. For an accessible, keyboard-reachable alternative render `<PromptBox.Attachments />` (chips with labelled Remove/Expand buttons) or call `inspectToken(token)` from your own controls.
- **Rule:** Never add horizontal `padding` or `margin` to `[data-token-kind]` inside the overlay; doing so shifts character widths out of sync with the `<textarea>` caret.

### 4. Keyboard Shortcuts & Atomic Navigation

| Shortcut / Key | Behavior |
| --- | --- |
| `Enter` | Select active popover item (when open) or submit prompt (when closed) |
| `Shift + Enter` | Insert newline |
| `Tab` | Select active popover item when trigger menu is open |
| `Escape` | Dismiss trigger popover without modifying text |
| `ArrowUp` / `ArrowDown` | Navigate popover items (when open) or submitted prompt history (at top/bottom line, preserving chips & draft) |
| `ArrowLeft` / `ArrowRight` | Snap cleanly outside atomic `@mention` / `/command` / `paste` chip boundaries |
| `Backspace` / `Delete` | Delete entire atomic chip in one keystroke when adjacent |
| `Cmd/Ctrl + Z` | Undo (restores deleted atomic chips and collapsed pastes) |
| `Cmd/Ctrl + Shift + Z` | Redo |

### 5. Async Rollback & File Validation
- **Concurrent submit guard & rollback**: While an async `onSubmit` promise is pending, `state.isSubmitting` blocks double submits (override via `allowConcurrentSubmit: true`). If `onSubmit` throws or returns/resolves to `false` (unless `clearOnSubmit="always"`), pre-submit tokens, attachments, and undo snapshots restore automatically — unless the user already typed new input while the async submit was pending, in which case that input is kept and the failed prompt stays reachable via `ArrowUp`.
- **Submit errors are surfaced**: pass `onSubmitError({ reason: "error" | "cancelled", error, payload, restored })` to handle failures (e.g. show a toast or retry with `payload`). Without it, thrown/rejected errors are logged via `console.error`; `submit()` never rethrows.
- **Preview URL cleanup**: after a cleared submission settles successfully, `blob:` `previewUrl`s of the submitted attachments are revoked (use `payload.attachments[i].file` for uploads). Set `revokePreviewUrlsOnSubmit: false` if you keep rendering those URLs (you then own revocation).
- **Enter with an open popover but nothing to select** (async results loading or "No matches") dismisses the popover instead of submitting the raw `@query`; press Enter again to submit.
- **File & clipboard handling**: Configure `accept`, `maxFileSize`, `maxFiles`, `onFilesAdded`, and `onFileRejected`. Image `blob:` preview URLs are revoked automatically on removal, `clear({ clearAttachments: true })`, and `destroy()`. Synthetic filename text accompanying pasted clipboard images is deduped via `shouldSkipSyntheticFilenamePaste`.

---

## Compound Components & Hook Reference (`promptbox/react`)

### `<PromptBox>`
Accepts all `PromptBoxOptions` plus `engine?: PromptEngine`, `onTokenClick?: (token, event) => void`, `onTokenHover?: (token | null, event?) => void`, and `children` (`ReactNode | ((ctx: UsePromptBoxReturn) => ReactNode)`).
Exposes `data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`.

### `<PromptBox.Input>`
Props: `autoResize?: boolean` (default `true`), `minRows?: number`, `maxRows?: number` (default `8`), plus standard `<textarea>` attributes. Exposes ARIA `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`.

### `<PromptBox.HighlightOverlay>`
Props: `tokenClassName?: string | ((token: AtomicToken) => string)`, `unstyled?: boolean`, `onTokenClick?: (token, event) => void`, `onTokenHover?: (token | null, event?) => void`. `interactiveTokens?: boolean` (default `true`). The whole overlay is `pointerEvents: "none"`; chip clicks/hovers (`data-promptbox-token-id={token.id}`) are detected by hit-testing pointer events on the `<textarea>`, so selection is never blocked.

### `<PromptBox.TokenPreview>`
Floating/anchored inspection card rendered when `activePreviewToken` is set (supports `portal?: boolean | HTMLElement`, `unstyled?: boolean`, and `renderToken?: (token, { remove, close }) => ReactNode`). Default card displays trigger badge, label, canonical value, `token.data` / `meta` metadata & snippet, **Remove Token**, and **Close** (`×`), dismissing cleanly on `Escape` or outside click.

### `<PromptBox.Trigger>`
Props: `char?: string` (default `"@"`). Exposes `data-promptbox-trigger="true"`, `data-active="true|false"`, `aria-pressed`.

### `<PromptBox.Popover>`
Props: `portal?: boolean | HTMLElement`, `followCaret?: boolean`, `keepMounted?: boolean`, `emptyContent?: ReactNode`, `children` render-prop `{ items, activeIndex, loading, query, char, caret, selectItem, getOptionProps }`.
Automatically exposes CSS vars `--promptbox-caret-top`, `--promptbox-caret-left`, `--promptbox-caret-height`, handles outside-click dismiss, `onMouseMove` hover sync, and `scrollIntoView({ block: "nearest" })`.

### `<PromptBox.Attachments>` & `<PromptBox.Chip>`
`<PromptBox.Attachments showTokens={true}>` renders inline atomic chips, tray `PasteAttachment` items (Preview / Expand / Remove), and `<img>` file thumbnails, or accepts a render-prop `{ tokens, attachments, removeToken, expandPaste, removeAttachment }`.

### `usePromptBox(options)`
Returns `{ engine, state, inputRef, listboxId, getOptionId, isDragging, getCaretCoordinates, getRootProps, getInputProps, submit, clear, undo, redo, removeToken, expandPaste, removeAttachment, selectTriggerItem, openTrigger, activePreviewToken, inspectToken, dismissTokenPreview, onTokenClick, onTokenHover }`.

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
- **Paste & files**: `analyzePaste`, `classifyPasteKind`, `extractFilesFromClipboard`, `shouldSkipSyntheticFilenamePaste`, `matchesAccept`, `validateAttachments`, `revokeAttachmentPreviewUrl`, `normalizePastedText`, `isPasteAttachment`, `isFileAttachment`
- **Triggers, caret & history**: `detectActiveTrigger`, `fuzzyFilterItems`, `getCaretCoordinates`, `UndoStack`, `PromptHistory`
