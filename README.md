# promptbox

Zero-dependency headless AI prompt composer (~15.6 KB core / ~22.8 KB React min+gzip) — no TipTap, no Lexical, no `contentEditable` bugs.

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

## Quick Start (v1.4.0)

```tsx
import { toVercelAIMessage } from "promptbox";
import { PromptBox } from "promptbox/react";

export function ChatComposer({ isStreaming, onStop }: { isStreaming: boolean; onStop: () => void }) {
  return (
    <PromptBox
      isStreaming={isStreaming}
      onStop={onStop}
      maxSentHistory={50}
      triggers={[{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }]}
      onSubmit={async (payload) => {
        const message = toVercelAIMessage(payload, { includeContext: true });
        await sendPrompt(message);
      }}
    >
      <PromptBox.Attachments />
      <div className="relative">
        <PromptBox.HighlightOverlay />
        <PromptBox.Input
          className="relative z-10 w-full bg-transparent"
          placeholder="Ask anything... (@ mention, / command)"
        />
      </div>
      <div className="flex items-center gap-2">
        <PromptBox.VoiceButton />
        <PromptBox.StopButton hideWhenIdle />
      </div>
      <PromptBox.Popover portal />
      <PromptBox.TokenPreview portal />
    </PromptBox>
  );
}
```

### AI SDK Multimodal Serializers

```ts
import {
  toAnthropicContentBlocks,
  toOpenAIContentParts,
  toVercelAIMessage,
} from "promptbox";

const vercelMessage = toVercelAIMessage(payload, { includeContext: true });
const openaiParts = toOpenAIContentParts(payload, { imageDetail: "high" });
const anthropicBlocks = toAnthropicContentBlocks(payload);
// Rejects javascript:, vbscript:, data:text/html, data:image/svg+xml & never mutates payload
```

---

## Comparison

| Capability | `promptbox` v1.4 | `assistant-ui` | Vercel AI Elements | TipTap / Lexical |
| --- | --- | --- | --- | --- |
| Runtime dependencies | **0** | Multiple | Radix / shadcn / UI deps | Heavy editor tree |
| Bundle size (min+gzip) | **~15.6 KB core / ~22.8 KB React** | Larger runtime | Template/UI stack | ~90–284 KB |
| Framework-agnostic engine | **Yes (`promptbox`)** | React-centric | React / Next.js | Partially headless |
| Inline `@mentions` / `/commands` | **Yes (boundary-safe linear tokens)** | Via extensions/adapters | DIY | Plugin setup |
| Smart Paste-Collapse (`tray` & `inline`) | **Built-in (`JSON`/`Code`/`Log`)** | No | No | Custom plugin |
| Hit-testable `HighlightOverlay` + `TokenPreview` | **Built-in** | No | No | Custom plugin |
| Zero-dep voice dictation (`VoiceButton`) | **Built-in (Web Speech + adapter)** | Adapter/runtime | Custom | No |
| Multimodal serializers (Vercel AI / OpenAI / Anthropic) | **Built-in (URL-allowlisted)** | Runtime-coupled | Vercel AI SDK | No |
| Streaming stop (`StopButton` + `Escape`) | **Built-in** | Built-in | Built-in | No |
| Shell-style sent-prompt history (`maxSentHistory`) | **Built-in (preserves chips)** | No | No | No |
| 4-layer IME / CJK safety & async submit rollback | **Built-in** | Partial | Manual | Partial |

---

## Highlights

- **Linear Token Stream & Hit-Testable Chips**: Inline `@mentions`, `/commands`, boundary-safe trigger matching (`user@example.com` never falsely triggers), plus clickable/hoverable inline token `<span>` chips (`<PromptBox.TokenPreview />`).
- **Metric-Synced `HighlightOverlay`**: Zero-ghosting translucent pill highlights synced to `<textarea>` typography and scroll (`pointer-events: none`; chip clicks hit-tested from the textarea so selection is never blocked).
- **Smart Paste-Collapse**: Auto-collapses 12+ line `JSON`, `Code`, or `Log` pastes into tray chips (Preview / Expand / Remove) or inline tokens while expanding full content in `payload.text`.
- **Zero-Dep Voice Dictation**: `createWebSpeechDictation`, `DictationAdapter`, and SSR hydration-safe `<PromptBox.VoiceButton />` with interim transcript preview, non-clobbering undoable caret insertion, and automatic listener cleanup.
- **AI SDK Multimodal Serializers**: `toVercelAIMessage`, `toOpenAIContentParts`, and `toAnthropicContentBlocks` with strict protocol/MIME URL allowlisting (`sanitizeUrl`) and zero input mutation.
- **Streaming / Stop Ergonomics**: `isStreaming`, `onStop`, `engine.stop()`, `Enter` double-submit guard, `Escape`-to-stop (dismissing popovers first), and `<PromptBox.StopButton hideWhenIdle />`.
- **Sent-Prompt History**: Shell-style `ArrowUp`/`ArrowDown` recall (`maxSentHistory`, `recallPreviousPrompt`, `recallNextPrompt`, `getSentHistory`) preserving unsent drafts and structured tokens without breaking multiline editing or IME.
- **Token Budget & Rich Draft Persistence**: Zero-dep `estimateTextTokens`, `estimatePromptTokens`, `serializeDraft` / `deserializeDraft` (prototype-pollution safe), and `createStorageDraftAdapter`.
- **Production Reliability**: Failed async `onSubmit` rollback with `onSubmitError`, validated file/image drops with `blob:` cleanup & safe `previewUrl` allowlisting, iframe `ownerDocument` support, React 18/19 `<StrictMode>` + SSR safe.

---

## API Overview

| Export | Package | Purpose |
| --- | --- | --- |
| `<PromptBox>` + subcomponents | `promptbox/react` | `.Input`, `.HighlightOverlay`, `.TokenPreview`, `.Trigger`, `.Popover`, `.Attachments`, `.Chip`, `.VoiceButton`, `.StopButton` |
| `usePromptBox(options)` | `promptbox/react` | Hook returning `{ engine, state, stop, recallPreviousPrompt, recallNextPrompt, getSentHistory, getTokenEstimate, activePreviewToken, ... }` |
| `createPromptEngine(options)` | `promptbox` | Framework-agnostic state engine (`getSubmitPayload()`, `stop()`, `recallPreviousPrompt()`, `paste()`, `subscribe()`) |
| `createWebSpeechDictation` / `isWebSpeechSupported` | `promptbox` | Zero-dependency Web Speech API dictation adapter & capability detector |
| `toVercelAIMessage` / `toOpenAIContentParts` / `toAnthropicContentBlocks` | `promptbox` | Immutable, URL-allowlisted multimodal payload serializers |
| `sanitizeUrl` | `promptbox` | Explicit allowlist URL validator rejecting `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml` |
| `estimatePromptTokens` / `serializeDraft` / `createStorageDraftAdapter` | `promptbox` | Token/character budget estimation and versioned rich-token draft persistence |
| `getCaretCoordinates` / `analyzePaste` | `promptbox` | Caret pixel coordinates, paste classification, and token/trigger utilities |

---

## Documentation

- **[Full Guide & Recipes →](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md)**
- **[Live React 19 Interactive Playground →](https://ytahirkose.github.io/promptbox/)**
- **[Changelog →](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md)**
- **[Security Policy →](https://github.com/ytahirkose/promptbox/blob/main/SECURITY.md)**
- **[AI Agent Context (`llms.txt`) →](https://github.com/ytahirkose/promptbox/blob/main/llms.txt)**

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
