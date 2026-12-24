import { fileLabel, getFileMimeType } from "./file-info.js";
import { partText, resolvePromptParts } from "./prompt-parts.js";
import type { PromptSerializerInput, PromptSerializerOptions } from "./types.js";

/** Options for `toVercelAIUIMessage`. */
export interface VercelAIUIMessageOptions extends PromptSerializerOptions {
  /** Message id (needed by server-side `validateUIMessages`; `sendMessage` generates one when omitted). */
  id?: string;
  /** Message metadata (`UIMessage["metadata"]`). */
  metadata?: unknown;
}

/** Text part for Vercel AI SDK messages. */
export interface VercelAITextPart {
  type: "text";
  text: string;
}

/** Image part for Vercel AI SDK messages. */
export interface VercelAIImagePart {
  type: "image";
  image: string;
  /** IANA media type (AI SDK 5+ field name). */
  mediaType?: string;
  /** Same value as `mediaType`, kept for AI SDK 4 (`mimeType`) compatibility. */
  mimeType?: string;
}

/** File part for Vercel AI SDK messages. */
export interface VercelAIFilePart {
  type: "file";
  data: string;
  /** IANA media type (required by AI SDK 5+). */
  mediaType: string;
  /** Same value as `mediaType`, kept for AI SDK 4 (`mimeType`) compatibility. */
  mimeType: string;
  filename?: string;
}

/** Union of Vercel AI SDK content parts emitted by `toVercelAIMessage`. */
export type VercelAIContentPart = VercelAITextPart | VercelAIImagePart | VercelAIFilePart;

/** Vercel AI SDK-compatible multimodal message object. */
export interface VercelAIMessage {
  role: "user" | "assistant" | "system";
  content: VercelAIContentPart[];
}

/**
 * `VercelAIMessage` with `role: "user"`, returned by `toVercelAIMessage()` when no
 * role (or `"user"`) is requested. Assignable to the AI SDK `ModelMessage` /
 * `UserModelMessage` types, so `streamText({ messages: [msg] })` type-checks.
 */
export interface VercelAIUserMessage extends VercelAIMessage {
  role: "user";
}

/**
 * Serialize a `PromptSubmitPayload` into a Vercel AI SDK **model** message
 * (`ModelMessage` / `CoreMessage`, for `streamText({ messages })` on the server)
 * without mutating the input object. Unsafe URLs (`javascript:`, `vbscript:`,
 * `data:text/html`, `data:image/svg+xml`) are rejected cleanly.
 */
export function toVercelAIMessage(
  prompt: PromptSerializerInput,
  options?: PromptSerializerOptions & { role?: "user" },
): VercelAIUserMessage;
export function toVercelAIMessage(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): VercelAIMessage;
export function toVercelAIMessage(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): VercelAIMessage {
  const content: VercelAIContentPart[] = [];

  for (const part of resolvePromptParts(prompt, options)) {
    if (part.kind !== "file") {
      content.push({ type: "text", text: partText(part) });
      continue;
    }
    const { file, url, isImage } = part;
    const mediaType = getFileMimeType(file);
    if (isImage && options.imagePart === "file") {
      content.push({
        type: "file",
        data: url,
        mediaType,
        mimeType: mediaType,
        ...(file.name ? { filename: fileLabel(file) } : {}),
      });
    } else if (isImage) {
      content.push({
        type: "image",
        image: url,
        ...(file.type ? { mediaType, mimeType: mediaType } : {}),
      });
    } else {
      content.push({
        type: "file",
        data: url,
        mediaType,
        mimeType: mediaType,
        filename: fileLabel(file),
      });
    }
  }

  return {
    role: options.role ?? "user",
    content,
  };
}

/** Text part of a Vercel AI SDK UI message (`UIMessage["parts"]`). */
export interface VercelAIUITextPart {
  type: "text";
  text: string;
}

/** File part of a Vercel AI SDK UI message (`FileUIPart`: `url` is an `https:` or `data:` URL). */
export interface VercelAIUIFilePart {
  type: "file";
  mediaType: string;
  filename?: string;
  url: string;
}

/** Union of UI message parts emitted by `toVercelAIUIMessage`. */
export type VercelAIUIMessagePart = VercelAIUITextPart | VercelAIUIFilePart;

/**
 * Vercel AI SDK 5+ UI message shape (`CreateUIMessage`) accepted by
 * `useChat().sendMessage(message)`.
 */
export interface VercelAIUIMessage {
  /** Set when `options.id` is given. */
  id?: string;
  role: "user" | "assistant" | "system";
  parts: VercelAIUIMessagePart[];
  /** Set when `options.metadata` is given. */
  metadata?: unknown;
}

/**
 * Serialize a `PromptSubmitPayload` into a Vercel AI SDK 5+ **UI** message for
 * `useChat().sendMessage()`. Text (with collapsed pastes expanded) becomes a
 * `text` part; file attachments with a safe `https:`/`data:` URL become
 * `FileUIPart`s (`{ type: "file", mediaType, filename, url }`).
 *
 * Browser-local `blob:` previews cannot be fetched by your server, so call
 * `readAttachmentsAsDataUrls(payload)` first to inline the file bytes.
 *
 * @example
 * ```tsx
 * const { sendMessage } = useChat();
 * <PromptBox onSubmit={async (p) => sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(p)))} />
 * ```
 */
export function toVercelAIUIMessage(
  prompt: PromptSerializerInput,
  options: VercelAIUIMessageOptions = {},
): VercelAIUIMessage {
  const parts: VercelAIUIMessagePart[] = [];

  for (const part of resolvePromptParts(prompt, options)) {
    if (part.kind !== "file") {
      parts.push({ type: "text", text: partText(part) });
      continue;
    }
    const { file, url } = part;
    parts.push({
      type: "file",
      mediaType: getFileMimeType(file),
      ...(file.name ? { filename: fileLabel(file) } : {}),
      url,
    });
  }

  return {
    ...(options.id !== undefined ? { id: options.id } : {}),
    role: options.role ?? "user",
    parts,
    ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
  };
}
