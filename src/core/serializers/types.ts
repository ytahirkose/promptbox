import type {
  CommandToken,
  FileAttachment,
  MentionToken,
  PasteToken,
  PromptAttachment,
  PromptSubmitPayload,
  PromptToken,
} from "../../types.js";

/** Input shape accepted by multimodal prompt serializers. */
export type PromptSerializerInput =
  | PromptSubmitPayload
  | {
      text: string;
      tokens?: readonly PromptToken[];
      mentions?: readonly MentionToken[];
      commands?: readonly CommandToken[];
      pastes?: readonly PasteToken[];
      attachments?: readonly PromptAttachment[];
    };

/** Shared options for Vercel AI SDK, OpenAI, and Anthropic prompt serializers. */
export interface PromptSerializerOptions {
  /** Role emitted by `toVercelAIMessage` (default: `"user"`). */
  role?: "user" | "assistant" | "system";
  /**
   * Append structured context summarizing `@mentions` and `/commands` (default: `false`).
   * Canonical values are already embedded in `prompt.text`.
   */
  includeContext?: boolean | ((prompt: PromptSerializerInput) => string | null | undefined);
  /**
   * Custom URL or data-URI resolver for a `FileAttachment`.
   * Defaults to `file.dataUrl` (see `readAttachmentsAsDataUrls`), then
   * `file.previewUrl`, then string `file.meta?.url`.
   */
  resolveAttachmentUrl?: (file: FileAttachment) => string | undefined;
  /**
   * Allow browser-local `blob:` URLs in serialized output (default: `false` because
   * remote LLM APIs cannot fetch browser-local `blob:` URLs).
   */
  allowBlobUrls?: boolean;
  /**
   * Behavior when a file attachment provides a URL that fails safety validation
   * (e.g. `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`):
   * - `"omit"` (default): drop the unsafe attachment cleanly
   * - `"placeholder"`: emit a plain-text omission notice
   * - `"throw"`: throw a `TypeError`
   */
  onUnsafeUrl?: "omit" | "placeholder" | "throw";
  /**
   * Emit a plain-text reference (e.g. `[Attached file: report.csv (text/csv)]`) for
   * file attachments that have no URL or an unsupported URL format (default: `true`).
   */
  includeFilePlaceholders?: boolean;
  /** Image detail level passed through by `toOpenAIContentParts`. */
  imageDetail?: "auto" | "low" | "high";
  /**
   * Emit tray `PasteAttachment` entries as separate content blocks/parts (default: `false`,
   * because `PromptEngine.getSubmitPayload()` already expands tray pastes into `prompt.text`).
   */
  includeSeparatePastes?: boolean;
  /**
   * How text-like file attachments (`text/plain`, `text/markdown`, `text/csv`,
   * `text/tab-separated-values`, `application/json`) that carry an inline `data:` URL are sent (default: `"inline"`):
   * - `"inline"`: decode the bytes (UTF-8, or the URL's `charset`) and send them as a
   *   text part wrapped in `<file name="…" type="…">…</file>` (Anthropic: a plain-text
   *   `document` block). Works with every provider: the OpenAI APIs and the AI SDK
   *   OpenAI provider reject `text/plain` file parts. Content longer than
   *   `maxInlineTextChars` is truncated with a visible marker; bytes that are not
   *   valid text fall back to the `[Attached file: …]` placeholder.
   * - `"file"`: keep them as file parts (pre-1.6 behaviour).
   *
   * Treat file contents as untrusted user input (prompt injection) on the server.
   * The wrapper is framing, not a security boundary (`</file` inside the content is
   * rewritten to `<\/file`).
   */
  textAttachments?: "inline" | "file";
  /** Maximum characters of an inlined text attachment (default: `100_000`; `NaN`, negative or `Infinity` use the default). */
  maxInlineTextChars?: number;
  /**
   * Image part shape emitted by `toVercelAIMessage` (default: `"image"`):
   * `"image"` -> `{ type: "image", image, mediaType }`; `"file"` ->
   * `{ type: "file", data, mediaType }`, the AI SDK 7 replacement for the deprecated
   * `image` part.
   */
  imagePart?: "image" | "file";
}
