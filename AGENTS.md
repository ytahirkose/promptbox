# promptbox for coding agents

`promptbox` (`v1.8.5`) is a prompt input for React built on a native `<textarea>`: about 23 KB for the core and 28 KB with the React parts (min+gzip), no runtime dependencies.

To use the package in an app, read [llms.txt](https://ytahirkose.github.io/promptbox/llms.txt) or the full reference, [llms-full.txt](https://ytahirkose.github.io/promptbox/llms-full.txt). The rest of this file has the common mistakes and what you need to change this repository.

## When it fits

- A chat input, command bar or copilot composer in React, or in plain TypeScript with `createPromptEngine`.
- It needs @mentions, /commands, attachments, long pastes, prompt history, voice input or messages for AI SDK / OpenAI / Anthropic.

It does not do rich text (bold, headings, tables). TipTap and Lexical do.

## Common mistakes

1. Sending `blob:` preview URLs to a server. Call `await readAttachmentsAsDataUrls(payload)` or `uploadAttachments` first.
2. Passing `toVercelAIMessage()` to `useChat().sendMessage`. That is a model message; use `toVercelAIUIMessage()`.
3. Using `toOpenAIContentParts()` with the Responses API. Use `toOpenAIResponsesContent()`.
4. Setting `textAttachments: "file"` for OpenAI. It rejects `text/plain` file parts; the default sends text files as text.
5. Sending `payload.displayText` to a model. `payload.text` has the full pastes and mention values.
6. Putting an attachment URL into a prompt or `<img src>` without `sanitizeUrl` or a serializer.
7. Trusting text from files or MCP servers. Render it as text, and check `getMcpReferences()` against your own lists on the server. The `<file>` wrapper is not a security boundary.
8. Passing option props next to `engine`. An external engine keeps its own options.

## Working on this repository

```bash
npm run typecheck   # tsc --noEmit (strict, ES2022 + DOM) and type-tests/ vs real `ai` / `@ai-sdk/react` types
npm run lint        # biome check (lint, format and import order; `npm run format` applies fixes)
npm test            # vitest run (happy-dom; `*.browser.test.*` in the installed Chrome)
npm run build       # tsdown (ESM + CJS + .d.ts + .d.cts + "use client" banner)
npm run smoke       # dist smoke test (ESM + CJS + SSR); CI also runs it on Node 18 and 20
npm run check:example # examples/agent-composer in a real browser (dom2mcp + layout-scan CLIs)
npm run size        # raw + gzip bytes per entry point, shared chunk included
```

Invariants:
- Zero runtime dependencies (`dependencies` stays empty; `ai` / `@ai-sdk/react` are type-test devDependencies and must never be imported from `src/`).
- `engines.node >=18`: Node 18 and 20 are covered by the dist smoke job, Node 22/24/26 by the full suite; the dev toolchain itself needs Node 22+ (Node 18 and 20 are end-of-life upstream but stay in the declared range until a major release).
- Releases: push a `vX.Y.Z` tag matching `package.json`; `.github/workflows/release.yml` publishes with npm trusted publishing (OIDC, provenance, no `NPM_TOKEN`). See `RELEASING.md`.
- Public `.d.ts` / `.d.cts` MUST stay free of Node-only types (`Buffer`, `BufferEncoding`, `NodeJS.Timeout`).
- `"use client";` MUST be at byte 0 of `dist/react.js` and `dist/react.cjs`.

## Usage

```tsx
import { useChat } from "@ai-sdk/react";
import { readAttachmentsAsDataUrls, toVercelAIUIMessage } from "promptbox";
import { PromptBox } from "promptbox/react";

const { sendMessage, status, stop } = useChat();

<PromptBox
  isStreaming={status === "submitted" || status === "streaming"}
  onStop={stop}
  maxSentHistory={50}
  triggers={[
    { char: "@", items: fileItems },
    { char: "/", tokenKind: "command", items: commandItems },
  ]}
  onSubmit={async (payload) => {
    await sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(payload)));
  }}
>
  <PromptBox.Attachments />
  <div className="relative">
    <PromptBox.HighlightOverlay />
    <PromptBox.Input className="relative z-10 w-full bg-transparent" placeholder="Ask AI..." />
  </div>
  <div className="flex items-center gap-2">
    <PromptBox.AttachButton />
    <PromptBox.VoiceButton />
    <PromptBox.SubmitButton />
  </div>
  <PromptBox.Popover portal />
  <PromptBox.TokenPreview portal />
</PromptBox>
```

## Source map

- `src/types.ts` — Core TypeScript interfaces (`PromptToken`, `ActivePreviewToken`, `TokenPreviewRect`, `PasteAttachment`, `FileAttachment`, `CaretCoordinates`, `PromptSubmitPayload`, `PromptBoxOptions`, `PromptEngineState`, `TriggerConfig`, `TriggerItem`).
- `src/core/url.ts` — Zero-dep allowlist URL validator (`sanitizeUrl`, `parseBase64DataUrl`, ASCII control-char helpers).
- `src/core/tokens.ts` — (edits in `token-edits.ts`, diffing in `token-reconcile.ts`) Pure immutable token stream ops (`insertText`, `insertToken`, `deleteBackward`, `deleteForward`, `snapOffsetOutsideAtomicToken`, `removeToken`, `expandPasteToken`, `serializeTokens`, `reconcileTextChange`, `reconcileSerializedChange`, prototype-pollution-safe & cycle-safe `cloneTokens`).
- `src/core/paste.ts` — `analyzePaste` (`JSON` / `Code` / `Log` / `Pasted text`), `extractFilesFromClipboard`, `createFileAttachments`, `inferMimeTypeFromName`, `shouldSkipSyntheticFilenamePaste`, `validateAttachments`, `matchesAccept`, `revokeAttachmentPreviewUrl`.
- `src/core/triggers.ts` — `detectActiveTrigger` (boundary-safe) and `fuzzyFilterItems`.
- `src/core/caret.ts` — SSR-safe mirror-div `getCaretCoordinates(textarea, offset)`.
- `src/core/history.ts` — `UndoStack` and `PromptHistory` (supports `maxSize: 0`, deep-cloned `PromptToken[]` snapshots, draft recovery).
- `src/core/budget.ts` — `estimateTextTokens` and `estimatePromptTokens`.
- `src/core/draft.ts` — `serializeDraft`, `deserializeDraft` (recursive proto-key sanitization), `createStorageDraftAdapter`.
- `src/core/dictation.ts` — `DictationAdapter`, `isWebSpeechSupported`, `createWebSpeechDictation`.
- `src/core/serializers/` — `prompt-parts.ts` resolves a prompt into parts, one file per provider maps them, `inline-text.ts` decodes text files, `transfer.ts` reads and uploads: `toVercelAIUIMessage`, `toVercelAIMessage`, `toOpenAIContentParts`, `toOpenAIResponsesContent`, `toAnthropicContentBlocks`, `readAttachmentsAsDataUrls`, `readFileAsDataUrl`, `uploadAttachments` (bounded text-data-URL decoding for `textAttachments: "inline"`).
- `src/core/unicode.ts` — Shared character classes (bidi, control, invisible) for untrusted text: MCP metadata and attachment names.
- `src/core/mcp.ts` — `mcpPromptsToTriggerItems`, `mcpResourcesToTriggerItems`, `getMcpReferences` (structural MCP types, untrusted-text sanitising).
- `src/core/engine.ts` — `PromptEngine` / `createPromptEngine` (`useSyncExternalStore`-compatible, streaming guard, `stop()`, `recallPreviousPrompt()`, `recallNextPrompt()`, `getSentHistory()`, async submit guard/rollback).
- `src/core/trigger-session.ts` — suggestion popover state and its async search. `preview-tracker.ts` — when a `blob:` preview may be revoked. `submit-payload.ts`, `editor-snapshot.ts`, `equality.ts` — pure helpers of the engine.
- `src/dom2mcp/index.ts` — `registerPromptTools`: agent tools for a dom2mcp bridge (structural types, `dom2mcp` is a devDependency only).
- `src/react/usePromptBox.ts` — React hook (returns render-time `options`) with `<StrictMode>` safety, stable ref merging, atomic horizontal nav, `Escape` stop, token inspection, IME guards, and ARIA props.
- `src/react/keyboard.ts` — key handling of the input.
- `src/react/PromptBox.tsx` + `src/react/components/` — Headless compound components, one file each (`PromptBox`, `.Input`, `.HighlightOverlay`, `.TokenPreview`, `.Trigger`, `.Popover`, `.Attachments`, `.Chip`, `.SubmitButton`, `.AttachButton`, `.VoiceButton`, `.StopButton`).
