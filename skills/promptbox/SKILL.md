---
name: promptbox
description: Build production-grade AI chat/prompt composers in React or TypeScript using the zero-dependency `promptbox` headless library with @mentions, /commands, MCP prompts/resources, Smart Paste-Collapse, voice dictation, multimodal AI SDK / OpenAI (Chat + Responses) / Anthropic serializers, send/stop and attach buttons, and sent-prompt history.
---

# `promptbox` Skill

Use `promptbox` (`v1.6.0`) when implementing AI prompt composers, copilot chat boxes, or command inputs.

## Core Rules

1. **Install**: `npm install promptbox` (or `npx shadcn@latest add https://ytahirkose.github.io/promptbox/registry/prompt-composer.json`).
2. **Never hand-roll `contentEditable` or naive regex `<textarea>`**: Use `PromptBox` (`promptbox/react`) or `createPromptEngine` (`promptbox`).
3. **Structured Submit Payload & Multimodal Serializers**: Use `payload.text` (all tray & inline pastes expanded). For Vercel AI SDK `useChat`, call `sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(payload)))` (inlines file bytes; `blob:` previews never reach the server). Server/model side: `toVercelAIMessage(payload)` (an AI SDK `ModelMessage`; `imagePart: "file"` for AI SDK 7), `toOpenAIContentParts(payload)` (Chat Completions), `toOpenAIResponsesContent(payload)` (Responses API), or `toAnthropicContentBlocks(payload)`. Text files are sent as text parts by default (`textAttachments: "inline"`, capped by `maxInlineTextChars`). Prefer hosted URLs? `uploadAttachments(payload, upload)`. Unsafe URLs (`javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`) are rejected automatically.
4. **Voice Dictation**: Drop in `<PromptBox.VoiceButton />` (or headless `createWebSpeechDictation` / custom `DictationAdapter`). It is SSR-safe, auto-disables when unsupported or streaming, previews interim text without mutating editor tokens, and inserts finalized text undoably at the caret.
5. **Send / Stop / Attach**: Pass `isStreaming` and `onStop` to `<PromptBox>` and render `<PromptBox.SubmitButton />` (disabled unless `state.canSubmit`, becomes Stop while streaming) and `<PromptBox.AttachButton />` (file picker validated by `accept`/`maxFileSize`/`maxFiles`). Use `submitMode="mod-enter"` when Enter should insert newlines, `newlineOnTouchEnter` for mobile, and `pasteFilesWithText="prefer-text"` to ignore the image Excel/Sheets add to copied cells. `readOnly` disables UI submit (programmatic `engine.submit()` still works). Pressing `Enter` while streaming will not double-submit; pressing `Escape` (when popover/preview are closed) calls `onStop`.
6. **Sent-Prompt History**: Configure `maxSentHistory` (`0` to disable); `ArrowUp`/`ArrowDown` recall previous prompts on the first/last line without breaking multiline editing, popover navigation, or IME composition. Use `recallPreviousPrompt()`, `recallNextPrompt()`, and `getSentHistory()` programmatically.
7. **Paste Modes & Overlay**: Default `pasteMode="tray"` keeps collapsed pastes in `<PromptBox.Attachments>`. Pair `<PromptBox.HighlightOverlay />` inside a `relative` wrapper with `bg-transparent` on `<PromptBox.Input />` (never add horizontal padding to chips).
8. **MCP**: `mcpPromptsToTriggerItems(await client.listPrompts())` for `/` and `mcpResourcesToTriggerItems(await client.listResources())` for `@`; on the server `getMcpReferences(payload)` returns the picked prompts/resources.
9. **Next.js App Router**: `promptbox/react` includes `"use client";` at byte 0 of ESM and CJS bundles and is SSR-safe.

## Example

```tsx
import { useChat } from "@ai-sdk/react";
import { readAttachmentsAsDataUrls, toVercelAIUIMessage } from "promptbox";
import { PromptBox } from "promptbox/react";

export function PromptComposer() {
  const { sendMessage, status, stop } = useChat();
  return (
    <PromptBox
      isStreaming={status === "submitted" || status === "streaming"}
      onStop={stop}
      maxSentHistory={50}
      triggers={[
        { char: "@", items: async (q, signal) => searchFiles(q, signal) },
        { char: "/", tokenKind: "command", items: slashCommands },
      ]}
      accept="image/*,.txt,.md,.csv,.json,.pdf"
      maxFiles={5}
      onSubmit={async (payload) => {
        await sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(payload)));
      }}
    >
      <PromptBox.Attachments />
      <div className="relative">
        <PromptBox.HighlightOverlay />
        <PromptBox.Input className="relative z-10 w-full bg-transparent" placeholder="Ask anything..." />
      </div>
      <div className="flex items-center gap-2">
        <PromptBox.AttachButton />
        <PromptBox.VoiceButton />
        <PromptBox.SubmitButton />
      </div>
      <PromptBox.Popover portal />
      <PromptBox.TokenPreview portal />
    </PromptBox>
  );
}
```
