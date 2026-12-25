# promptbox

Headless React AI prompt composer built on a native `<textarea>` (~23 KB core / ~27.2 KB React min+gzip, zero dependencies). Handles inline `@mentions`, `/commands`, paste-collapse, attachments, voice dictation, IME safety, and LLM payload serializers without `contentEditable` quirks.

[![npm](https://img.shields.io/npm/v/promptbox.svg)](https://www.npmjs.com/package/promptbox)
[![CI](https://github.com/ytahirkose/promptbox/actions/workflows/ci.yml/badge.svg)](https://github.com/ytahirkose/promptbox/actions/workflows/ci.yml)
[![Demo](https://img.shields.io/badge/demo-live-0EA5E9.svg)](https://ytahirkose.github.io/promptbox/)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](https://github.com/ytahirkose/promptbox/blob/main/LICENSE)

[Demo](https://ytahirkose.github.io/promptbox/) · [Guide](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md) · [Changelog](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md) · [llms.txt](https://ytahirkose.github.io/promptbox/llms.txt)

## Install

```bash
npm install promptbox
# Optional Tailwind v4 shadcn block:
npx shadcn@latest add https://ytahirkose.github.io/promptbox/registry/prompt-composer.json
```

## Quick Start (v1.8.4)

```tsx
"use client";
import { useChat } from "@ai-sdk/react";
import { readAttachmentsAsDataUrls, toVercelAIUIMessage } from "promptbox";
import { PromptBox } from "promptbox/react";

export function ChatComposer() {
  const { sendMessage, status, stop } = useChat();
  return (
    <PromptBox
      isStreaming={status === "submitted" || status === "streaming"}
      onStop={stop}
      accept="image/*,.pdf,.txt,.md,.json"
      triggers={[{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }]}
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

Use `submitMode="mod-enter"` for multiline code prompts, `newlineOnTouchEnter` on mobile, and `pasteFilesWithText="prefer-text"` when pasting spreadsheet cells.

## Serializers & MCP Triggers

```ts
import {
  getMcpReferences,
  mcpPromptsToTriggerItems,
  readAttachmentsAsDataUrls,
  toAnthropicContentBlocks,
  toOpenAIResponsesContent,
  toVercelAIMessage,
} from "promptbox";

const ready = await readAttachmentsAsDataUrls(payload); // or uploadAttachments(payload, uploadFn)
const modelMsg = toVercelAIMessage(ready, { imagePart: "file" });
const openai = toOpenAIResponsesContent(ready);
const anthropic = toAnthropicContentBlocks(ready);

const triggers = [{ char: "/", items: mcpPromptsToTriggerItems(await mcp.listPrompts()) }];
const { prompts, resources } = getMcpReferences(payload); // re-validate on the server
```

Text files (`.txt`, `.md`, `.csv`, `.tsv`, `.json`) are framed inline by default so every provider accepts them; that framing is not a security boundary (see [SECURITY.md](https://github.com/ytahirkose/promptbox/blob/main/SECURITY.md)).

## Core API

- `promptbox/react`: `<PromptBox>` (`.Input`, `.HighlightOverlay`, `.TokenPreview`, `.Popover`, `.Attachments`, `.AttachButton`, `.VoiceButton`, `.SubmitButton`, `.StopButton`) and `usePromptBox`.
- `promptbox`: `createPromptEngine`, `createWebSpeechDictation`, `estimatePromptTokens`, `createStorageDraftAdapter`, `sanitizeUrl`, `getCaretCoordinates`.
- Serializers & MCP: `readAttachmentsAsDataUrls`, `uploadAttachments`, `toVercelAIUIMessage`, `toVercelAIMessage`, `toOpenAIContentParts`, `toOpenAIResponsesContent`, `toAnthropicContentBlocks`, `mcpPromptsToTriggerItems`, `mcpResourcesToTriggerItems`, `getMcpReferences`.
- `promptbox/dom2mcp`: `registerPromptTools(bridge, engine)` to let browser agents draft prompts (sending always requires user approval).

## When to use

Pick `assistant-ui` if you want a full chat runtime and UI primitives, or TipTap/Lexical if you need rich-text formatting inside the input. Pick `promptbox` when you want a small, dependency-free `<textarea>` composer with atomic tokens, paste-collapse, voice input, and provider serializers.

## Docs

- [Full Guide](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md) · [Changelog](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md) · [SECURITY.md](https://github.com/ytahirkose/promptbox/blob/main/SECURITY.md)
- [AGENTS.md](https://github.com/ytahirkose/promptbox/blob/main/AGENTS.md) · [llms.txt](https://ytahirkose.github.io/promptbox/llms.txt) · [llms-full.txt](https://ytahirkose.github.io/promptbox/llms-full.txt)

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
