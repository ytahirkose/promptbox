# promptbox

Zero-dependency headless AI prompt composer (~23 KB core / ~27.2 KB React min+gzip, tree-shakeable) — no TipTap, no Lexical, no `contentEditable` bugs.

[![npm version](https://img.shields.io/npm/v/promptbox.svg)](https://www.npmjs.com/package/promptbox)
[![CI](https://github.com/ytahirkose/promptbox/actions/workflows/ci.yml/badge.svg)](https://github.com/ytahirkose/promptbox/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/demo-live-0EA5E9.svg)](https://ytahirkose.github.io/promptbox/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://github.com/ytahirkose/promptbox/blob/main/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](https://github.com/ytahirkose/promptbox/blob/main/tsconfig.json)
[![MIT License](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/ytahirkose/promptbox/blob/main/LICENSE)

**[Live React 19 Demo →](https://ytahirkose.github.io/promptbox/)** · **[Full Guide & Recipes →](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md)**

## Install

```bash
npm install promptbox
# Or add the Tailwind v4 shadcn registry block:
npx shadcn@latest add https://ytahirkose.github.io/promptbox/registry/prompt-composer.json
```

AI coding agents: [`llms.txt`](https://ytahirkose.github.io/promptbox/llms.txt) · [`llms-full.txt`](https://ytahirkose.github.io/promptbox/llms-full.txt) · [`AGENTS.md`](https://github.com/ytahirkose/promptbox/blob/main/AGENTS.md) · skill: `node_modules/promptbox/skills/promptbox/SKILL.md`

---

## Quick Start (v1.8.1) — with Vercel AI SDK `useChat`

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
      accept="image/*,.pdf,.txt,.md,.csv,.json"
      maxFileSize={10 * 1024 * 1024}
      triggers={[{ char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] }]}
      onSubmit={async (payload) => {
        // blob: previews are browser-local: inline the bytes before sending.
        // Text files are sent as text parts, so every provider (OpenAI too) accepts them.
        await sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(payload)));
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
        <PromptBox.AttachButton />
        <PromptBox.VoiceButton />
        <PromptBox.SubmitButton /> {/* "Send", becomes "Stop" while streaming */}
      </div>
      <PromptBox.Popover portal />
      <PromptBox.TokenPreview portal />
    </PromptBox>
  );
}
```

Need `Enter` for newlines (code-heavy prompts)? Pass `submitMode="mod-enter"` so only `Cmd/Ctrl+Enter` sends. On phones, `newlineOnTouchEnter` makes `Enter` a newline and leaves sending to `<PromptBox.SubmitButton />`. Pasting cells from Excel/Sheets? `pasteFilesWithText="prefer-text"` drops the screenshot the office app puts next to the text.

### AI SDK Multimodal Serializers

```ts
import {
  readAttachmentsAsDataUrls,
  toAnthropicContentBlocks,
  toOpenAIContentParts,
  toOpenAIResponsesContent,
  toVercelAIMessage,
  toVercelAIUIMessage,
} from "promptbox";

const ready = await readAttachmentsAsDataUrls(payload); // File -> data: URL (images, PDF, text; <= 20 MiB each)
const uiMessage = toVercelAIUIMessage(ready); // useChat().sendMessage(uiMessage)
const modelMessage = toVercelAIMessage(ready, { includeContext: true }); // streamText({ messages: [modelMessage] })
const openaiChat = toOpenAIContentParts(ready, { imageDetail: "high" }); // Chat Completions
const openaiResponses = toOpenAIResponsesContent(ready); // Responses API (input_text / input_image / input_file)
const anthropicBlocks = toAnthropicContentBlocks(ready); // text files -> plain-text document blocks
// Rejects javascript:, vbscript:, data:text/html, data:image/svg+xml & never mutates payload
```

- Text attachments (`.txt`, `.md`, `.csv`, `.tsv`, `.json`) are decoded and sent as text (`<file name="…">…</file>`) by default, because OpenAI rejects `text/plain` file parts. Content is capped at `maxInlineTextChars` (100 000) with a visible truncation marker; `textAttachments: "file"` restores file parts. The wrapper is framing, not a security boundary: `</file` inside a file (any case, fullwidth, or with invisible characters) is shown as `<\/file`; HTML entities are left alone, and file content stays untrusted input.
- AI SDK 7 deprecated the `image` content part: pass `imagePart: "file"` to `toVercelAIMessage` to emit `{ type: "file", mediaType: "image/png" }` instead.
- Prefer hosted URLs over base64? `await uploadAttachments(payload, (att) => uploadToYourStorage(att.file))` stores the returned `https:` URL in `meta.url`, which every serializer sends.

### MCP prompts as `/commands`, resources as `@mentions`

```ts
import { getMcpReferences, mcpPromptsToTriggerItems, mcpResourcesToTriggerItems } from "promptbox";

const triggers = [
  { char: "/", items: mcpPromptsToTriggerItems(await mcp.listPrompts(), { server: "github" }) },
  { char: "@", items: mcpResourcesToTriggerItems(await mcp.listResources(), { server: "github" }) },
];
// Server side: which prompts/resources did the user pick?
const { prompts, resources } = getMcpReferences(payload); // -> prompts/get, resources/read
```

Structural types only (no MCP SDK dependency). Names and descriptions from MCP servers are treated as untrusted text: control and bidi characters become spaces, Unicode tag characters and other default-ignorable characters are removed (ZWNJ/ZWJ and U+FE0E/FE0F are kept in titles and descriptions), and lengths are capped; names/URIs containing any default-ignorable character, scheme-less URIs and `javascript:`/`vbscript:`/`data:` URIs are skipped. On the server, re-validate `getMcpReferences()` results against your own MCP lists before calling the server.

### Let a browser agent use the composer (dom2mcp)

```tsx
import { registerPromptTools } from "promptbox/dom2mcp";

// `bridge` comes from dom2mcp (`useAgentBridge()` or `createAgentBridge()`)
useEffect(() => registerPromptTools(bridge, engine), [bridge, engine]);
```

The agent can read and extend the draft and insert the references your app offers. Sending always waits for the user's approval. [Recipe](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md#recipe-let-a-browser-agent-use-the-composer-dom2mcp).

---

## Comparison

| Capability | `promptbox` v1.6 | `assistant-ui` | Vercel AI Elements | `prompt-area` | TipTap / Lexical |
| --- | --- | --- | --- | --- | --- |
| Runtime dependencies | **0** | Multiple | Radix / shadcn / UI deps | 0 | Heavy editor tree |
| Bundle size (min+gzip) | **~23 KB core / ~27.2 KB React (tree-shakeable)** | Larger runtime | Template/UI stack | — | ~90–284 KB |
| Framework-agnostic engine | **Yes (`promptbox`)** | React-centric | React / Next.js | React | Partially headless |
| Inline `@mentions` / `/commands` | **Yes (boundary-safe linear tokens)** | Via extensions/adapters | DIY (open PR) | Yes (rich-text chips) | Plugin setup |
| Smart Paste-Collapse (`tray` & `inline`) | **Built-in (`JSON`/`Code`/`Log`)** | No | No (open PR) | — | Custom plugin |
| Hit-testable `HighlightOverlay` + `TokenPreview` | **Built-in** | No | No | — | Custom plugin |
| Zero-dep voice dictation (`VoiceButton`) | **Built-in (Web Speech + adapter)** | Adapter/runtime | Built-in | — | No |
| Serializers (AI SDK UI/model message, OpenAI Chat + Responses, Anthropic, MCP) | **Built-in (URL-allowlisted)** | Runtime-coupled | AI SDK only | — | No |
| Send/stop button (`SubmitButton`) + `Escape` stop | **Built-in** | Built-in | Built-in | — | No |
| File picker (`AttachButton`) + paste/drop validation | **Built-in** | Built-in (runtime adapter) | Built-in | Yes (file & image attachments) | No |
| Shell-style sent-prompt history (`maxSentHistory`) | **Built-in (preserves chips)** | No | No | — | No |
| 4-layer IME / CJK safety & async submit rollback | **Built-in** | Partial | Manual | — | Partial |

`—` = not stated in that package's npm description (checked 2026-12-22); `prompt-area` is the closest zero-dependency alternative (rich-text chips, inline markdown, attachments). AI Elements mentions and paste previews are open pull requests (vercel/ai-elements#448, #352).

---

## Highlights

- **Linear Token Stream & Hit-Testable Chips**: Inline `@mentions`, `/commands`, boundary-safe trigger matching (`user@example.com` never falsely triggers), plus clickable/hoverable inline token `<span>` chips (`<PromptBox.TokenPreview />`).
- **Metric-Synced `HighlightOverlay`**: Zero-ghosting translucent pill highlights synced to `<textarea>` typography and scroll (`pointer-events: none`; chip clicks hit-tested from the textarea so selection is never blocked).
- **Smart Paste-Collapse**: Auto-collapses 12+ line `JSON`, `Code`, or `Log` pastes into tray chips (Preview / Expand / Remove) or inline tokens while expanding full content in `payload.text`.
- **Zero-Dep Voice Dictation**: `createWebSpeechDictation`, `DictationAdapter`, and SSR hydration-safe `<PromptBox.VoiceButton />` with interim transcript preview, non-clobbering undoable caret insertion, and automatic listener cleanup.
- **AI SDK Multimodal Serializers**: `toVercelAIUIMessage` (for `useChat().sendMessage`), `toVercelAIMessage` (typed as an AI SDK `ModelMessage`), `toOpenAIContentParts` (Chat Completions), `toOpenAIResponsesContent` (Responses API), and `toAnthropicContentBlocks`, plus `readAttachmentsAsDataUrls` / `uploadAttachments`, bounded text-file inlining, strict protocol/MIME URL allowlisting (`sanitizeUrl`) and zero input mutation.
- **MCP-ready triggers**: `mcpPromptsToTriggerItems`, `mcpResourcesToTriggerItems`, and `getMcpReferences` turn MCP prompts into `/commands` and resources into `@mentions`.
- **Send / Stop / Attach Controls**: `<PromptBox.SubmitButton />` (disabled via `state.canSubmit`, turns into Stop while streaming, refocuses the input), `<PromptBox.AttachButton />` file picker (`addFiles()`), `submitMode` (`"enter" | "mod-enter" | "none"`), `newlineOnTouchEnter`, `pasteFilesWithText`, extension-based MIME inference, `isStreaming` / `onStop`, `Escape`-to-stop, and `<PromptBox.StopButton hideWhenIdle />`.
- **Sent-Prompt History**: Shell-style `ArrowUp`/`ArrowDown` recall (`maxSentHistory`, `recallPreviousPrompt`, `recallNextPrompt`, `getSentHistory`) preserving unsent drafts and structured tokens without breaking multiline editing or IME.
- **Token Budget & Rich Draft Persistence**: Zero-dep `estimateTextTokens`, `estimatePromptTokens`, `serializeDraft` / `deserializeDraft` (prototype-pollution safe), and `createStorageDraftAdapter`.
- **Production Reliability**: Text typed while an async `onSubmit` is pending is never wiped. Failed async `onSubmit` rollback with `onSubmitError`, validated file/image drops with `blob:` cleanup & safe `previewUrl` allowlisting, iframe `ownerDocument` support, React 18/19 `<StrictMode>` + SSR safe.

---

## API Overview

| Export | Package | Purpose |
| --- | --- | --- |
| `<PromptBox>` + subcomponents | `promptbox/react` | `.Input`, `.HighlightOverlay`, `.TokenPreview`, `.Trigger`, `.Popover`, `.Attachments`, `.Chip`, `.SubmitButton`, `.AttachButton`, `.VoiceButton`, `.StopButton` |
| `usePromptBox(options)` | `promptbox/react` | Hook returning `{ engine, state, options, submit, stop, addFiles, focus, recallPreviousPrompt, recallNextPrompt, getSentHistory, getTokenEstimate, activePreviewToken, ... }` |
| `createPromptEngine(options)` | `promptbox` | Framework-agnostic state engine (`getSubmitPayload()`, `stop()`, `recallPreviousPrompt()`, `paste()`, `subscribe()`) |
| `createWebSpeechDictation` / `isWebSpeechSupported` | `promptbox` | Zero-dependency Web Speech API dictation adapter & capability detector |
| `toVercelAIUIMessage` / `toVercelAIMessage` / `toOpenAIContentParts` / `toOpenAIResponsesContent` / `toAnthropicContentBlocks` | `promptbox` | Immutable, URL-allowlisted multimodal payload serializers |
| `readAttachmentsAsDataUrls` / `uploadAttachments` / `createFileAttachments` / `inferMimeTypeFromName` | `promptbox` | Inline `File` bytes as `data:` URLs or upload them to hosted URLs; convert `FileList` to attachments |
| `mcpPromptsToTriggerItems` / `mcpResourcesToTriggerItems` / `getMcpReferences` | `promptbox` | MCP prompts as `/commands`, resources as `@mentions` |
| `registerPromptTools(bridge, engine)` | `promptbox/dom2mcp` | Agent tools for the composer, sending only with approval |
| `sanitizeUrl` | `promptbox` | Explicit allowlist URL validator rejecting `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml` |
| `estimatePromptTokens` / `serializeDraft` / `createStorageDraftAdapter` | `promptbox` | Token/character budget estimation and versioned rich-token draft persistence |
| `getCaretCoordinates` / `analyzePaste` | `promptbox` | Caret pixel coordinates, paste classification, and token/trigger utilities |

---

## Documentation

- **[Full Guide & Recipes →](https://github.com/ytahirkose/promptbox/blob/main/docs/GUIDE.md)**
- **[Live React 19 Interactive Playground →](https://ytahirkose.github.io/promptbox/)**
- **[Changelog →](https://github.com/ytahirkose/promptbox/blob/main/CHANGELOG.md)**
- **[Security Policy →](https://github.com/ytahirkose/promptbox/blob/main/SECURITY.md)**
- **[AI Agent Context (`llms.txt`) →](https://ytahirkose.github.io/promptbox/llms.txt)** · **[`llms-full.txt`](https://ytahirkose.github.io/promptbox/llms-full.txt)**

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
