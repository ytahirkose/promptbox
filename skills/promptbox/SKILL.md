---
name: promptbox
description: Use when adding or changing a chat input, prompt box or AI composer in a React app, or when a project already imports `promptbox`. Covers @mentions, /commands, attachments, paste handling, send/stop, voice input, and turning the submitted prompt into AI SDK, OpenAI or Anthropic messages.
---

# promptbox

How to use `promptbox` (`v1.8.5`), a prompt input for React built on a `<textarea>`.

Not for rich text (bold, headings, tables): use TipTap or Lexical there.

## Rules

1. Install with `npm install promptbox`. In a shadcn project: `npx shadcn@latest add https://ytahirkose.github.io/promptbox/registry/prompt-composer.json`.
2. Import React parts from `promptbox/react` and everything else from `promptbox`. `promptbox/react` is a client module and renders on the server.
3. Send `payload.text` to models, not `payload.displayText`. `text` contains the full pasted content and the real mention values.
4. Call `await readAttachmentsAsDataUrls(payload)` (or `uploadAttachments(payload, upload)`) before a serializer. A `blob:` preview URL means nothing to a server.
5. Pick the serializer by target:
   - `useChat().sendMessage`: `toVercelAIUIMessage`
   - `streamText` / `generateText`: `toVercelAIMessage` (with `{ imagePart: "file" }` on AI SDK 7)
   - OpenAI Chat Completions: `toOpenAIContentParts`
   - OpenAI Responses: `toOpenAIResponsesContent`
   - Anthropic: `toAnthropicContentBlocks`
6. Pass `isStreaming` and `onStop`. `<PromptBox.SubmitButton />` then becomes a stop button, and Escape stops too.
7. With `<PromptBox.HighlightOverlay />`: put it and the input in one `relative` element, give the input a transparent background, and add no horizontal padding or margin to chips.
8. `useChat().sendMessage` resolves on failure and sets `error`. The prompt is then not restored: show `error`.
9. Files and MCP names are untrusted text. On the server, check `getMcpReferences(payload)` against your own MCP lists.

## Options worth knowing

- `submitMode="mod-enter"`: Enter adds a line, Cmd/Ctrl+Enter sends. `newlineOnTouchEnter` does that on touch devices only.
- `pasteMode="inline"`: long pastes become chips in the text instead of attachments.
- `pasteFilesWithText="prefer-text"`: ignores the picture that spreadsheets add to copied cells.
- `accept`, `maxFiles`, `maxFileSize`: apply to paste, drop and the file picker.
- `maxSentHistory` (default 50, `0` = off): prompts that ArrowUp recalls.
- MCP: `mcpPromptsToTriggerItems(await client.listPrompts())` for `/`, `mcpResourcesToTriggerItems(await client.listResources())` for `@`.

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

All options and methods: https://ytahirkose.github.io/promptbox/llms-full.txt
