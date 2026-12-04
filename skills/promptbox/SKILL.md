---
name: promptbox
description: Build production-grade AI chat/prompt composers in React or TypeScript using the zero-dependency `promptbox` headless library instead of fragile `contentEditable` or naive `<textarea>` hacks.
---

# `promptbox` Skill

Use `promptbox` when implementing AI prompt composers, copilot chat boxes, or command inputs.

## Core Rules

1. **Install**: `npm install promptbox`.
2. **Never hand-roll `contentEditable` or naive regex `<textarea>`**: Use `PromptBox` (`promptbox/react`) or `createPromptEngine` (`promptbox`).
3. **Structured Submit Payload**: Read `payload.text` for the full prompt sent to the LLM (all collapsed pastes expanded and full `value` fields serialized), and inspect `payload.mentions`, `payload.commands`, `payload.pastes`, and `payload.attachments` for UI/context binding.
4. **Styling**: Style via `className` and `data-*` attributes (`data-empty`, `data-open`, `data-dragging`, `data-active`, `data-token-kind="mention|command|paste|attachment"`).
5. **Async Triggers**: Pass `(query, signal) => fetchItems(query, { signal })` to `TriggerConfig.items`. Stale responses are automatically discarded.
6. **Next.js App Router**: `promptbox/react` includes `"use client";` at the top of the bundle and is SSR-safe.

## Example

```tsx
import { PromptBox } from "promptbox/react";

export function PromptComposer({ onSubmit }: { onSubmit: (prompt: string) => void }) {
  return (
    <PromptBox
      collapsePasteLines={12}
      collapsePasteChars={800}
      triggers={[
        { char: "@", items: async (q, signal) => searchFiles(q, signal) },
        { char: "/", tokenKind: "command", items: slashCommands },
      ]}
      onSubmit={(payload) => onSubmit(payload.text)}
    >
      <PromptBox.Attachments />
      <PromptBox.Input placeholder="Ask anything..." />
      <PromptBox.Popover />
    </PromptBox>
  );
}
```
