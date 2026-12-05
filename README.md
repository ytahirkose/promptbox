# promptbox

[![npm version](https://img.shields.io/npm/v/promptbox.svg)](https://www.npmjs.com/package/promptbox)
[![Live Demo](https://img.shields.io/badge/demo-live-0EA5E9.svg)](https://ytahirkose.github.io/promptbox/)
[![license](https://img.shields.io/npm/l/promptbox.svg)](./LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)

**The Cursor / Claude-grade AI prompt composer — ~10 KB min+gzip core (`10,203 B`) / ~14.4 KB with React (`14,753 B`), zero runtime deps.**

**[Try the Live Interactive Demo →](https://ytahirkose.github.io/promptbox/)**

```bash
npm install promptbox
# Or add the Tailwind v4 shadcn registry block directly:
npx shadcn@latest add https://raw.githubusercontent.com/ytahirkose/promptbox/main/registry/prompt-composer.json
```

```tsx
import { PromptBox } from "promptbox/react";

export function ChatComposer() {
  return (
    <PromptBox triggers={[{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }]} onSubmit={(p) => console.log(p.text, p.mentions, p.pastes)}>
      <PromptBox.Attachments />
      <PromptBox.Input placeholder="Ask anything... (@ to mention, / for commands)" />
      <PromptBox.Popover />
    </PromptBox>
  );
}
```

Zero `contentEditable` cursor bugs. Zero broken `<textarea>` regex hacks. Zero 280 KB rich-text bundles.

`promptbox` gives your AI chat interface inline `@mentions` and `/commands`, **`<PromptBox.HighlightOverlay />`** pill highlighting, **Smart Paste-Collapse** (`tray` mode by default or `inline`), **IME/CJK composition safety**, atomic `ArrowLeft`/`ArrowRight`/`Backspace`/`Delete` + `Cmd/Ctrl+Z` chip restoration, caret-following portal popovers, structured-token `ArrowUp`/`ArrowDown` history, async failure rollback, validated file/image drops, and full SSR + React `<StrictMode>` compatibility.

> Measure exact bundle sizes anytime with `npm run size` (`dist/index.js` = `34,732 B` raw / `10,203 B` gzip; `dist/react.js` = `49,587 B` raw / `14,753 B` gzip).

---

## Why `promptbox`?

| Capability | Naive `<textarea>` | Raw `contentEditable` | TipTap / Lexical | `promptbox` |
| --- | --- | --- | --- | --- |
| Bundle size (min + gzip) | ~0 KB | ~0 KB | ~90–284 KB | **~10 KB core / ~14.4 KB React** |
| Runtime dependencies | 0 | 0 | Many (ProseMirror, plugins) | **0** |
| Atomic `@mention` / `/command` chips | Broken | Fragile DOM | Yes | **Yes (linear token stream)** |
| Inline pill highlights (`HighlightOverlay`) | No | Fragile spans | Yes | **Yes (mirror `<mark>` overlay)** |
| Smart Paste-Collapse (`tray` & `inline`) | No | No | Custom plugin | **Built-in (`JSON`/`Code`/`Log`)** |
| IME / CJK Enter safety (JA/ZH/KO) | Manual | Notoriously buggy | Partial | **Built-in (4-layer guard)** |
| `Cmd/Ctrl+Z` restores chips & pastes | No | Lost on DOM edits | Yes | **Yes (`UndoStack`)** |
| `ArrowUp`/`ArrowDown` history + draft save | Manual | Manual | Manual | **Built-in (preserves chips)** |
| Failed async `onSubmit` rollback | Manual | Manual | Manual | **Built-in (`isSubmitting` + restore)** |
| Email / URL non-trigger (`user@example.com`) | Manual regex | Manual | Plugin config | **Built-in boundary check** |
| React 18/19 + `<StrictMode>` + SSR | Yes | Hydration mismatches | Heavy setup | **Yes (`useSyncExternalStore`)** |

---

## Installation

```bash
npm install promptbox
```

Peer dependencies (optional if you only use the framework-agnostic core): `react >= 18`, `react-dom >= 18`.

Try the standalone browser playground in [`demo/index.html`](./demo/index.html) (serve the repo root via `npx serve .` and open `/demo/index.html`).

---

## What Makes It Different

### 1. Smart Paste-Collapse (`pasteMode: "tray"` default or `"inline"`)
Pasting 80 lines of JSON, stack traces, or TypeScript code into an AI chat box normally wrecks the viewport. `promptbox` automatically detects large pastes (defaults: `>= 12` lines or `>= 800` chars), classifies them as **`JSON`**, **`Code`**, **`Log`**, or **`Pasted text`**, and in default `"tray"` mode turns them into clean `PasteAttachment` chips in `<PromptBox.Attachments>` with **Preview**, **Expand** (into editor text), and **Remove** buttons—without cluttering the `<textarea>`. Prefer inline `[JSON · 42 lines]` tokens inside the text stream? Pass `pasteMode="inline"`. Either way, `payload.text` expands the full content on submit.

### 2. Bulletproof IME / CJK Composition Safety
Japanese, Chinese, and Korean input methods fire `Enter` to confirm candidate characters—which naive `onKeyDown` handlers mistakenly treat as "submit prompt." `promptbox` guards against:
- Active `compositionstart` .. `compositionend` state
- `nativeEvent.isComposing`
- `keyCode === 229`
- Safari/WebKit's post-`compositionend` timing window (`< 50ms`)

Confirming IME candidates **never** submits prematurely.

### 3. Inline Chip Highlights, Atomic Navigation & Caret-Following Popover
- **`<PromptBox.HighlightOverlay />`**: Zero-dep mirror backdrop synced with `<PromptBox.Input>` scroll and metrics that renders subtle pill `<mark data-token-kind="mention|command|paste">` highlights directly behind inline tokens using `getTokenSpans()`.
- **Atomic navigation**: `ArrowLeft`, `ArrowRight`, `Backspace`, `Delete`, and mouse clicks snap outside atomic chip spans so your caret never gets trapped inside `@app.ts`.
- **Caret-following & portal popover**: `getCaretCoordinates(textarea, offset)` measures pixel coordinates for `<PromptBox.Popover portal />`, alongside outside-click dismiss, `onMouseMove` hover selection sync, and `scrollIntoView({ block: "nearest" })` on keyboard navigation.

### 4. Production Reliability: Async Rollback, File Validation & Auto-Resize
- **Failed async `onSubmit` recovery**: While an async `onSubmit` promise is pending, `state.isSubmitting` prevents duplicate submits (`allowConcurrentSubmit` to override). If `onSubmit` throws or returns/resolves to `false` (unless `clearOnSubmit="always"`), the exact pre-submit tokens, attachments, and undo stack are restored automatically.
- **File & clipboard polish**: Enforce `accept`, `maxFileSize`, and `maxFiles` with `onFileRejected`, automatically revoke `blob:` preview URLs on removal/clear/unmount, render `<img>` thumbnails in `<PromptBox.Attachments>`, and dedupe clipboard pastes when an image `File` carries a synthetic filename in `text/plain`.
- **Auto-resize `<PromptBox.Input>`**: Smoothly grows between `minRows` and `maxRows` (`autoResize={true}` by default).

---

## Headless Tailwind v4 / shadcn Recipe

`promptbox` ships zero CSS and exposes clean ARIA attributes and `data-*` state hooks (`data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`, `data-active`, `data-token-kind`).

```tsx
import { PromptBox } from "promptbox/react";
import type { PromptSubmitPayload, TriggerConfig } from "promptbox";

const triggers: TriggerConfig[] = [
  {
    char: "@",
    items: [
      { id: "1", label: "engine.ts", value: "src/core/engine.ts", description: "Prompt engine" },
      { id: "2", label: "schema.sql", value: "db/schema.sql", description: "Database schema" },
    ],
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
        </>
      )}
    </PromptBox>
  );
}
```

---

## API Reference

### React Bindings (`promptbox/react`)

- **`<PromptBox>`**: Compound root & context provider accepting all `PromptBoxOptions` (`value`, `defaultValue`, `initialValue`, `initialTokens`, `triggers`, `pasteMode`, `collapsePasteLines`, `collapsePasteChars`, `clearOnSubmit`, `allowConcurrentSubmit`, `disabled`, `readOnly`, `maxFiles`, `maxFileSize`, `accept`, `onSubmit`, `onChange`, `onFilesAdded`, `onFileRejected`) plus `engine?: PromptEngine` and `children` (node or render function). Exposes `data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`.
- **`<PromptBox.Input>`**: Headless auto-resizing `<textarea>` (`autoResize`, `minRows`, `maxRows`) with `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, IME guards, atomic `ArrowLeft`/`ArrowRight`/`Backspace`/`Delete` & click snapping, `Cmd/Ctrl+Z`, `ArrowUp`/`ArrowDown` history, and clipboard paste collapse/dedupe.
- **`<PromptBox.HighlightOverlay>`**: Zero-dependency scroll- and metric-synced mirror backdrop painting pill `<mark data-token-kind="mention|command|paste">` highlights behind inline tokens (`tokenClassName`, `unstyled`).
- **`<PromptBox.Trigger char="@" />`**: Button that inserts a trigger character at a safe boundary and opens the popover (`data-active`).
- **`<PromptBox.Popover>`**: Headless `role="listbox"` popover (`portal`, `followCaret`, `keepMounted`, `emptyContent`, `data-open`, `data-loading`) with outside-click dismiss, `onMouseMove` hover sync, `scrollIntoView({ block: "nearest" })`, and `children` render-prop (`items`, `activeIndex`, `loading`, `query`, `char`, `caret`, `selectItem`, `getOptionProps`).
- **`<PromptBox.Attachments>`**: Renders inline atomic chips, tray `PasteAttachment` chips (with **Preview**, **Expand**, and **×** buttons), and file/image `<img>` thumbnails, or passes `{ tokens, attachments, removeToken, expandPaste, removeAttachment }` to a render-prop.
- **`<PromptBox.Chip token={...} />`**: Individual removable/expandable chip with `data-token-kind="mention" | "command" | "paste"`.
- **`usePromptBox(options)`**: Hook returning `{ engine, state, inputRef, listboxId, getOptionId, isDragging, getCaretCoordinates, getRootProps, getInputProps, submit, clear, undo, redo, removeToken, expandPaste, removeAttachment, selectTriggerItem, openTrigger }`.

### Framework-Agnostic Core (`promptbox`)

- **`createPromptEngine(options)` / `PromptEngine`**: `useSyncExternalStore`-compatible engine (`subscribe`, `getSnapshot`, `updateOptions`, `setText`, `setCursorOffset`, `insertText`, `insertToken`, `selectTriggerItem`, `openTrigger`, `dismissTrigger`, `moveActiveItem`, `setActiveItemIndex`, `deleteBackward`, `deleteForward`, `removeToken`, `expandPaste`, `paste`, `addAttachments`, `removeAttachment`, `undo`, `redo`, `historyUp`, `historyDown`, `clear`, `getSubmitPayload`, `submit`, `abortPendingSearches`, `resume`, `destroy`, `dispose`).
- **Token stream utilities**: `insertText`, `insertToken`, `deleteBackward`, `deleteForward`, `removeToken`, `expandPasteToken`, `reconcileTextChange`, `serializeTokens`, `getDisplayText`, `getTokenSpans`, `snapOffsetOutsideAtomicToken`, `countLines`, `getCursorTextOffset`, `getCursorFromTextOffset`, `normalizeTokens`, `cloneToken`, `cloneTokens`.
- **Smart paste & validation**: `analyzePaste`, `classifyPasteKind`, `extractFilesFromClipboard`, `shouldSkipSyntheticFilenamePaste`, `matchesAccept`, `validateAttachments`, `revokeAttachmentPreviewUrl`, `normalizePastedText`.
- **Caret & triggers**: `getCaretCoordinates`, `detectActiveTrigger`, `fuzzyFilterItems`.
- **History**: `UndoStack`, `PromptHistory` (stores deep-cloned `PromptToken[]` snapshots).

---

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
