# promptbox

Zero-dependency headless AI prompt composer (~13 KB core / ~20 KB React min+gzip) — no TipTap, no Lexical, no `contentEditable` bugs.

[![npm version](https://img.shields.io/npm/v/promptbox.svg)](https://www.npmjs.com/package/promptbox)
[![Live Demo](https://img.shields.io/badge/demo-live-0EA5E9.svg)](https://ytahirkose.github.io/promptbox/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://github.com/ytahirkose/promptbox/blob/main/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](https://github.com/ytahirkose/promptbox/blob/main/tsconfig.json)
[![MIT License](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/ytahirkose/promptbox/blob/main/LICENSE)

**[Live React 19 Demo →](https://ytahirkose.github.io/promptbox/)** · **[Full Guide & Recipes →](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md)**

## Install

```bash
npm install promptbox
# Or add the Tailwind v4 shadcn registry block:
npx shadcn@latest add https://raw.githubusercontent.com/ytahirkose/promptbox/main/registry/prompt-composer.json
```

---

## Quick Start

```tsx
import { PromptBox } from "promptbox/react";

export function ChatComposer() {
  return (
    <PromptBox
      triggers={[{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }]}
      onSubmit={async (p) => sendPrompt(p.text, p.mentions, p.pastes)}
    >
      <PromptBox.Attachments />
      <div className="relative">
        <PromptBox.HighlightOverlay />
        <PromptBox.Input className="relative z-10 w-full bg-transparent" placeholder="Ask anything... (@ mention, / command)" />
      </div>
      <PromptBox.Popover portal />
      <PromptBox.TokenPreview portal />
    </PromptBox>
  );
}
```

## Highlights

- **Linear Token Stream & Hit-Testable Chips**: Inline `@mentions`, `/commands`, and boundary-safe trigger matching (`user@example.com` never falsely triggers), plus clickable/hoverable inline token `<span>` chips (`onTokenClick`, `onTokenHover`, `<PromptBox.TokenPreview />`).
- **Metric-Synced `HighlightOverlay`**: Zero-ghosting translucent pill `<span>` highlights synced to `<textarea>` typography and scroll (overlay is fully `pointer-events: none`; chip clicks are hit-tested from the textarea so text selection is never blocked).
- **Smart Paste-Collapse**: Auto-collapses 12+ line `JSON`, `Code`, or `Log` pastes into tray chips (Preview / Expand / Remove) or inline tokens while expanding full content in `payload.text`.
- **IME / CJK & Atomic Editing**: 4-layer composition guard, atomic `ArrowLeft`/`ArrowRight`/`Backspace`/`Delete`, `Cmd/Ctrl+Z` chip undo, and structured-token `ArrowUp`/`ArrowDown` history.
- **Token & Character Budget Estimator**: Zero-dep `estimateTextTokens`, `estimatePromptTokens`, and `usePromptBox().getTokenEstimate(options)` handling CJK, Latin/numeric, punctuation, inline `PasteToken`s, tray `PasteAttachment`s, and `FileAttachment`s without double-counting, with custom `tokenizer` and `maxTokens` / `isOverBudget`.
- **Rich Token Draft Persistence**: Versioned JSON `serializeDraft` / `deserializeDraft` and `createStorageDraftAdapter(key, storage, { excludePastes, maxAge })` + `engine.loadDraft()` preserving `@mentions`, `/commands`, `PasteToken`s, and tray `PasteAttachment`s while safely omitting `File` objects and surviving corrupt JSON / `QuotaExceededError` / SSR `null` storage.
- **Production Reliability**: Failed async `onSubmit` rollback (never clobbering text typed while pending) with `onSubmitError`, validated file/image drops with `blob:` cleanup, cross-document/iframe `defaultView.getComputedStyle` support, React 18/19 `<StrictMode>` + SSR safe (`useSyncExternalStore`).

---

## API Overview

| Export | Package | Purpose |
| --- | --- | --- |
| `<PromptBox>` + subcomponents | `promptbox/react` | Headless `.Input`, `.HighlightOverlay`, `.TokenPreview`, `.Trigger`, `.Popover`, `.Attachments`, `.Chip` |
| `usePromptBox(options)` | `promptbox/react` | Hook returning `{ engine, state, getTokenEstimate, activePreviewToken, inspectToken, dismissTokenPreview, getRootProps, getInputProps, submit, undo, redo }` |
| `createPromptEngine(options)` | `promptbox` | Framework-agnostic state engine (`getSubmitPayload()`, `paste()`, `subscribe()`) |
| `estimatePromptTokens` / `serializeDraft` / `createStorageDraftAdapter` | `promptbox` | Token/character budget estimation and versioned rich-token draft persistence |
| `getCaretCoordinates` / `analyzePaste` | `promptbox` | Caret pixel coordinates, paste classification, and token/trigger utilities |

---

## Documentation

- **[Full Guide & Recipes (TokenPreview, Tailwind v4, shadcn, Next.js) →](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md)**
- **[Live React 19 Interactive Playground →](https://ytahirkose.github.io/promptbox/)**
- **[Changelog →](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md)**
- **[AI Agent Context (`llms.txt`) →](https://github.com/ytahirkose/promptbox/blob/main/llms.txt)**

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
