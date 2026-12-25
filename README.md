# promptbox

A prompt input for AI chats in React. It adds @mentions, /commands, file attachments and large-paste handling to a normal `<textarea>`, so spell check, mobile keyboards and input methods (IME) keep working.

[![npm](https://img.shields.io/npm/v/promptbox.svg)](https://www.npmjs.com/package/promptbox)
[![CI](https://github.com/ytahirkose/promptbox/actions/workflows/ci.yml/badge.svg)](https://github.com/ytahirkose/promptbox/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](https://github.com/ytahirkose/promptbox/blob/main/LICENSE)

[Try the demo](https://ytahirkose.github.io/promptbox/)

## Install

```bash
npm install promptbox
```

Or add a component styled with Tailwind v4 to a shadcn project:

```bash
npx shadcn@latest add https://ytahirkose.github.io/promptbox/registry/prompt-composer.json
```

## Example (v1.8.5)

A composer for `useChat` from the AI SDK, with files as `@` mentions:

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
      <PromptBox.Input aria-label="Message" placeholder="Ask anything..." />
      <PromptBox.AttachButton />
      <PromptBox.SubmitButton />
      <PromptBox.Popover portal />
    </PromptBox>
  );
}
```

There is no CSS in the package. Style the parts with `className` and the `data-*` attributes listed in the [guide](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md#headless-tailwind-v4--shadcn-recipe).

## What else it does

- Mentions and commands are chips: one Backspace deletes a chip, undo brings it back. `<PromptBox.HighlightOverlay />` draws a background behind them.
- A long paste becomes an attachment that can be opened, expanded or removed.
- Enter does not send while an IME is composing. ArrowUp recalls sent prompts.
- If `onSubmit` throws or returns `false`, the prompt comes back.
- `<PromptBox.VoiceButton />` dictates with the browser's speech recognition.
- The submitted prompt converts to messages for the AI SDK, OpenAI (Chat Completions and Responses) and Anthropic.
- MCP prompts and resources can be the items of a trigger.
- `promptbox/dom2mcp` lets a browser agent write a draft. Sending needs the user's approval.

`createPromptEngine()` from `promptbox` is the same editor without React.

## Limits

- The input holds plain text and chips. For bold, headings or tables use TipTap or Lexical.
- It is only the input. For message lists and threads as well, look at assistant-ui.
- `sendMessage` of `useChat` does not reject when a request fails, so the prompt is not restored then. Show `error`; the user gets the prompt back with ArrowUp.
- Voice input depends on the browser. The button is disabled where speech recognition is missing.
- File contents and MCP names are untrusted input for your model. See [SECURITY.md](https://github.com/ytahirkose/promptbox/blob/main/SECURITY.md).

Size: about 23 KB for `promptbox` and 28 KB for `promptbox/react`, which includes it (min+gzip, everything imported). No runtime dependencies. React 18 and 19.

## Links

- [Guide](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md): options, components, keyboard, recipes
- [Changelog](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md)
- For coding agents: [llms.txt](https://ytahirkose.github.io/promptbox/llms.txt), [llms-full.txt](https://ytahirkose.github.io/promptbox/llms-full.txt), [AGENTS.md](https://github.com/ytahirkose/promptbox/blob/main/AGENTS.md)

MIT © [Yaşar Tahir Köse](https://github.com/ytahirkose)
