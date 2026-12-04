# promptbox

**The Cursor / Claude-grade AI prompt composer — ~6.2 KB min+gzip core (~8.6 KB with React) instead of ~284 KB of TipTap.**

Zero runtime dependencies. Zero `contentEditable` cursor bugs. Zero broken `<textarea>` hacks.

`promptbox` gives your AI chat interface inline `@mentions` and `/commands`, **Smart Paste-Collapse** (`JSON`, `Code`, `Log`, `Pasted text`), **IME/CJK composition safety**, atomic chip `Backspace` + `Cmd/Ctrl+Z` chip restoration, terminal-style `ArrowUp`/`ArrowDown` prompt history, async stale-guarded trigger search, drag-and-drop file attachments, and full SSR compatibility.

---

## Why `promptbox`?

| Capability | Naive `<textarea>` | Raw `contentEditable` | TipTap / Lexical | `promptbox` |
| --- | --- | --- | --- | --- |
| Bundle size (min + gzip) | ~0 KB | ~0 KB | ~90–284 KB | **6.2 KB core / 8.6 KB React** |
| Runtime dependencies | 0 | 0 | Many (ProseMirror, plugins) | **0** |
| Atomic `@mention` / `/command` chips | Broken | Fragile DOM | Yes | **Yes (linear token stream)** |
| Smart Paste-Collapse (`JSON`/`Code`/`Log`) | No | No | Custom plugin | **Built-in** |
| IME / CJK Enter safety (Japanese/Chinese/Korean) | Manual | Notoriously buggy | Partial | **Built-in (3-layer guard)** |
| `Cmd/Ctrl+Z` restores deleted chips & pastes | No | Lost on DOM edits | Yes | **Yes (`UndoStack`)** |
| Terminal `ArrowUp`/`ArrowDown` history + draft save | Manual | Manual | Manual | **Built-in (`PromptHistory`)** |
| Email / URL non-trigger (`user@example.com`) | Manual regex | Manual | Plugin config | **Built-in boundary check** |
| React 18/19 + SSR (`renderToString`) | Yes | Hydration mismatches | Heavy setup | **Yes (`useSyncExternalStore`)** |

---

## Installation

```bash
npm install promptbox
```

Peer dependencies (optional if you only use the framework-agnostic core): `react >= 18`, `react-dom >= 18`.

---

## 5-Line Quick Start

```tsx
import { PromptBox } from "promptbox/react";

export function ChatComposer() {
  return (
    <PromptBox
      triggers={[{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }]}
      onSubmit={(payload) => console.log(payload.text, payload.mentions, payload.pastes)}
    >
      <PromptBox.Attachments />
      <PromptBox.Input placeholder="Ask anything... (@ to mention, / for commands)" />
      <PromptBox.Popover />
    </PromptBox>
  );
}
```

---

## What Makes It Different

### 1. Smart Paste-Collapse
Pasting 60 lines of JSON, stack traces, or TypeScript code into an AI chat box normally wrecks the viewport. `promptbox` automatically detects large pastes (defaults: `>= 12` lines or `>= 800` chars), classifies them as **`JSON`**, **`Code`**, **`Log`**, or **`Pasted text`**, and collapses them into an atomic `[JSON · 42 lines]` chip—while keeping the **full original text** intact for `payload.text` on submit or one-click **Expand** back into editable text.

### 2. Bulletproof IME / CJK Composition Safety
Japanese, Chinese, and Korean input methods fire `Enter` to confirm candidate characters—which naive `onKeyDown` handlers mistakenly treat as "submit prompt." `promptbox` guards against:
- Active `compositionstart` .. `compositionend` state
- `nativeEvent.isComposing`
- `keyCode === 229`
- Safari/WebKit's post-`compositionend` timing window (`< 50ms`)

Confirming IME candidates **never** submits prematurely.

### 3. Boundary-Safe Triggers + Stale-Guarded Async Search
- `user@example.com` and `https://example.com/path` **never** falsely open `@` or `/` popovers—triggers only activate at index `0` or immediately after whitespace.
- Static lists use a zero-dependency ranked fuzzy matcher (**exact > prefix > word-boundary > subsequence**).
- Async providers receive `(query, signal)` with automatic `AbortController` cancellation and sequence-number stale-result discarding.

### 4. Atomic Chips + True Chip-Restoring Undo
Pressing `Backspace` right after `@app.ts` or `[JSON · 42 lines]` deletes the entire chip in **one keystroke**. Pressing `Cmd/Ctrl+Z` restores the exact structured `MentionToken`, `CommandToken`, or `PasteToken`—metadata and full collapsed content included.

---

## Headless Tailwind v4 / shadcn Recipe

`promptbox` ships zero CSS and exposes clean ARIA attributes and `data-*` state hooks (`data-empty`, `data-open`, `data-dragging`, `data-active`, `data-token-kind`).

```tsx
import { PromptBox } from "promptbox/react";
import type { TriggerConfig } from "promptbox";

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

export function AiPromptBar({ onSend }: { onSend: (text: string) => void }) {
  return (
    <PromptBox
      triggers={triggers}
      onSubmit={(payload) => onSend(payload.text)}
      className="relative rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm transition data-[dragging=true]:border-blue-500 data-[dragging=true]:bg-blue-50/40 dark:border-zinc-800 dark:bg-zinc-950"
    >
      {({ submit, state }) => (
        <>
          <PromptBox.Attachments className="mb-2 flex flex-wrap gap-1.5" />

          <PromptBox.Input
            rows={2}
            placeholder="Message AI... Type @ for files, / for commands"
            className="w-full resize-none bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
          />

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
              disabled={state.isEmpty}
              onClick={() => submit()}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
            >
              Send
            </button>
          </div>

          <PromptBox.Popover className="absolute bottom-full left-0 z-50 mb-2 w-72 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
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

- **`<PromptBox>`**: Compound root & context provider accepting all `PromptBoxOptions` plus `engine?: PromptEngine` and `children` (node or render function). Exposes `data-empty`, `data-open`, `data-dragging`, and drag/drop file handlers.
- **`<PromptBox.Input>`**: Headless `<textarea>` with `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, IME guards, atomic `Backspace`, `Cmd/Ctrl+Z`, `ArrowUp`/`ArrowDown` history, and paste collapse.
- **`<PromptBox.Trigger char="@" />`**: Button that inserts a trigger character at a safe boundary and opens the popover (`data-active`).
- **`<PromptBox.Popover>`**: Headless `role="listbox"` popover (`data-open`, `data-loading`) with `children` render-prop (`items`, `activeIndex`, `loading`, `query`, `selectItem`, `getOptionProps`) or default unstyled `<button role="option">` items.
- **`<PromptBox.Attachments>`**: Renders atomic chips (`mention`, `command`, `paste`) and dropped/pasted file attachments, or passes `{ tokens, attachments, removeToken, expandPaste, removeAttachment }` to a render-prop.
- **`<PromptBox.Chip token={...} />`**: Individual removable/expandable chip with `data-token-kind="mention" | "command" | "paste"`.
- **`usePromptBox(options)`**: Hook returning `{ engine, state, inputRef, isDragging, getRootProps, getInputProps, submit, clear, undo, redo, removeToken, expandPaste, removeAttachment, selectTriggerItem, openTrigger }`.

### Framework-Agnostic Core (`promptbox`)

- **`createPromptEngine(options)` / `PromptEngine`**: `useSyncExternalStore`-compatible engine (`subscribe`, `getSnapshot`, `setText`, `setCursorOffset`, `insertText`, `insertToken`, `selectTriggerItem`, `openTrigger`, `dismissTrigger`, `moveActiveItem`, `deleteBackward`, `removeToken`, `expandPaste`, `paste`, `addAttachments`, `removeAttachment`, `undo`, `redo`, `historyUp`, `historyDown`, `clear`, `getSubmitPayload`, `submit`, `destroy`).
- **Token stream utilities**: `insertText`, `insertToken`, `deleteBackward`, `removeToken`, `expandPasteToken`, `reconcileTextChange`, `serializeTokens`, `getDisplayText`, `countLines`, `getCursorTextOffset`, `getCursorFromTextOffset`, `normalizeTokens`.
- **Smart paste**: `analyzePaste`, `classifyPasteKind`, `extractFilesFromClipboard`, `normalizePastedText`.
- **Triggers**: `detectActiveTrigger`, `fuzzyFilterItems`.
- **History**: `UndoStack`, `PromptHistory`.

---

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
