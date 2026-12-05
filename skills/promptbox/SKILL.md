---
name: promptbox
description: Build production-grade AI chat/prompt composers in React or TypeScript using the zero-dependency `promptbox` headless library instead of fragile `contentEditable` or naive `<textarea>` hacks.
---

# `promptbox` Skill

Use `promptbox` (`v1.1.0`) when implementing AI prompt composers, copilot chat boxes, or command inputs.

## Core Rules

1. **Install**: `npm install promptbox` (or `npx shadcn@latest add https://raw.githubusercontent.com/ytahirkose/promptbox/main/registry/prompt-composer.json`).
2. **Never hand-roll `contentEditable` or naive regex `<textarea>`**: Use `PromptBox` (`promptbox/react`) or `createPromptEngine` (`promptbox`).
3. **Structured Submit Payload**: Read `payload.text` for the full prompt sent to the LLM (all tray & inline collapsed pastes expanded and full `value` fields serialized), and inspect `payload.mentions`, `payload.commands`, `payload.pastes`, and `payload.attachments` for UI/context binding.
4. **Paste Modes**: Default `pasteMode="tray"` keeps collapsed pastes cleanly in `<PromptBox.Attachments>` (`PasteAttachment`) with Preview/Expand/Remove controls. Pass `pasteMode="inline"` for inline `[JSON · 42 lines]` tokens inside the textarea.
5. **Styling, HighlightOverlay & TokenPreview**: Style via `className` and `data-*` attributes (`data-empty`, `data-open`, `data-dragging`, `data-disabled`, `data-readonly`, `data-submitting`, `data-active`, `data-token-kind="mention|command|paste|attachment"`, `data-promptbox-token-id`, `data-promptbox-token-preview`). Pair `<PromptBox.HighlightOverlay />` inside a `relative` wrapper with `bg-transparent` on `<PromptBox.Input />` (never add horizontal padding to token chips), and add `<PromptBox.TokenPreview />` (with optional `renderToken` & `onTokenClick`/`onTokenHover`) for interactive inline chip inspection.
6. **Async Triggers & Rollback**: Pass `(query, signal) => fetchItems(query, { signal })` to `TriggerConfig.items` (stale responses auto-discarded). Returning `false` or throwing/rejecting from `onSubmit` automatically restores pre-submit tokens, attachments, and undo history.
7. **Next.js App Router**: `promptbox/react` includes `"use client";` at line 1 of the bundle and is SSR-safe (`renderToString`).

## Example

```tsx
import { PromptBox } from "promptbox/react";

export function PromptComposer({ onSubmit }: { onSubmit: (prompt: string) => Promise<boolean | void> }) {
  return (
    <PromptBox
      triggers={[
        { char: "@", items: async (q, signal) => searchFiles(q, signal) },
        { char: "/", tokenKind: "command", items: slashCommands },
      ]}
      accept="image/*,.ts,.md"
      maxFiles={5}
      onSubmit={(payload) => onSubmit(payload.text)}
    >
      <PromptBox.Attachments />
      <div className="relative">
        <PromptBox.HighlightOverlay />
        <PromptBox.Input className="relative z-10 w-full bg-transparent" placeholder="Ask anything..." />
      </div>
      <PromptBox.Popover portal />
      <PromptBox.TokenPreview portal />
    </PromptBox>
  );
}
```
