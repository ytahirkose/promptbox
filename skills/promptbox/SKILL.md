---
name: promptbox
description: Build production-grade AI chat/prompt composers in React or TypeScript using the zero-dependency `promptbox` headless library with @mentions, /commands, Smart Paste-Collapse, voice dictation, multimodal AI SDK serializers, streaming stop controls, and sent-prompt history.
---

# `promptbox` Skill

Use `promptbox` (`v1.4.0`) when implementing AI prompt composers, copilot chat boxes, or command inputs.

## Core Rules

1. **Install**: `npm install promptbox` (or `npx shadcn@latest add https://raw.githubusercontent.com/ytahirkose/promptbox/main/registry/prompt-composer.json`).
2. **Never hand-roll `contentEditable` or naive regex `<textarea>`**: Use `PromptBox` (`promptbox/react`) or `createPromptEngine` (`promptbox`).
3. **Structured Submit Payload & Multimodal Serializers**: Use `payload.text` (all tray & inline pastes expanded) or pass `payload` directly to `toVercelAIMessage(payload)`, `toOpenAIContentParts(payload)`, or `toAnthropicContentBlocks(payload)`. Unsafe URLs (`javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`) are rejected automatically.
4. **Voice Dictation**: Drop in `<PromptBox.VoiceButton />` (or headless `createWebSpeechDictation` / custom `DictationAdapter`). It is SSR-safe, auto-disables when unsupported or streaming, previews interim text without mutating editor tokens, and inserts finalized text undoably at the caret.
5. **Streaming / Stop Ergonomics**: Pass `isStreaming` and `onStop` to `<PromptBox>` and render `<PromptBox.StopButton hideWhenIdle />`. Pressing `Enter` while streaming will not double-submit; pressing `Escape` (when popover/preview are closed) calls `onStop`.
6. **Sent-Prompt History**: Configure `maxSentHistory` (`0` to disable); `ArrowUp`/`ArrowDown` recall previous prompts on the first/last line without breaking multiline editing, popover navigation, or IME composition. Use `recallPreviousPrompt()`, `recallNextPrompt()`, and `getSentHistory()` programmatically.
7. **Paste Modes & Overlay**: Default `pasteMode="tray"` keeps collapsed pastes in `<PromptBox.Attachments>`. Pair `<PromptBox.HighlightOverlay />` inside a `relative` wrapper with `bg-transparent` on `<PromptBox.Input />` (never add horizontal padding to chips).
8. **Next.js App Router**: `promptbox/react` includes `"use client";` at byte 0 of ESM and CJS bundles and is SSR-safe.

## Example

```tsx
import { toVercelAIMessage } from "promptbox";
import { PromptBox } from "promptbox/react";

export function PromptComposer({
  isStreaming,
  onStop,
  onSubmit,
}: {
  isStreaming: boolean;
  onStop: () => void;
  onSubmit: (message: ReturnType<typeof toVercelAIMessage>) => Promise<boolean | void>;
}) {
  return (
    <PromptBox
      isStreaming={isStreaming}
      onStop={onStop}
      maxSentHistory={50}
      triggers={[
        { char: "@", items: async (q, signal) => searchFiles(q, signal) },
        { char: "/", tokenKind: "command", items: slashCommands },
      ]}
      accept="image/*,.ts,.md,.pdf"
      maxFiles={5}
      onSubmit={(payload) => onSubmit(toVercelAIMessage(payload, { includeContext: true }))}
    >
      <PromptBox.Attachments />
      <div className="relative">
        <PromptBox.HighlightOverlay />
        <PromptBox.Input className="relative z-10 w-full bg-transparent" placeholder="Ask anything..." />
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
