import type { FileAttachment } from "../../types.js";
import { cleanLabel } from "../unicode.js";
import { parseBase64DataUrl } from "../url.js";
import { fileLabel, getFileMimeType } from "./file-info.js";
import { formatFilePlaceholder, includesPlaceholders, resolvePromptParts } from "./prompt-parts.js";
import type { PromptSerializerInput, PromptSerializerOptions } from "./types.js";

/** Text block for Anthropic Messages API. */
export interface AnthropicTextBlock {
  type: "text";
  text: string;
}

/** Image block for Anthropic Messages API. */
export interface AnthropicImageBlock {
  type: "image";
  source:
    | { type: "url"; url: string }
    | {
        type: "base64";
        media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
        data: string;
      };
}

/** Document block for Anthropic Messages API. */
export interface AnthropicDocumentBlock {
  type: "document";
  source:
    | { type: "url"; url: string }
    | { type: "base64"; media_type: "application/pdf"; data: string }
    | { type: "text"; media_type: "text/plain"; data: string };
  title?: string;
}

/** Union of Anthropic Messages API content blocks emitted by `toAnthropicContentBlocks`. */
export type AnthropicContentBlock =
  AnthropicTextBlock | AnthropicImageBlock | AnthropicDocumentBlock;

const ANTHROPIC_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** Image or PDF block for a file, or `null` when the Messages API has no block for it. */
function toFileBlock(
  file: FileAttachment,
  url: string,
  isImage: boolean,
): AnthropicImageBlock | AnthropicDocumentBlock | null {
  const isPdf = getFileMimeType(file) === "application/pdf";
  if (!isImage && !isPdf) return null;

  const lowerUrl = url.slice(0, 16).toLowerCase(); // scheme prefix only: never copy a large data URL
  if (lowerUrl.startsWith("https://") || lowerUrl.startsWith("http://")) {
    const source = { type: "url" as const, url };
    return isImage
      ? { type: "image", source }
      : { type: "document", source, title: fileLabel(file) };
  }

  const parsed = parseBase64DataUrl(url);
  if (!parsed) return null;
  if (isImage) {
    const mime = parsed.mimeType === "image/jpg" ? "image/jpeg" : parsed.mimeType;
    if (!ANTHROPIC_IMAGE_TYPES.has(mime)) return null;
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: mime as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
        data: parsed.data,
      },
    };
  }
  if (parsed.mimeType !== "application/pdf") return null;
  return {
    type: "document",
    source: { type: "base64", media_type: "application/pdf", data: parsed.data },
    title: fileLabel(file),
  };
}

/**
 * Serialize a `PromptSubmitPayload` into Anthropic Messages API content blocks
 * without mutating the input object. Unsafe URLs are rejected cleanly.
 */
export function toAnthropicContentBlocks(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];

  for (const part of resolvePromptParts(prompt, options)) {
    if (part.kind === "text") {
      blocks.push({ type: "text", text: part.text });
    } else if (part.kind === "paste") {
      blocks.push({
        type: "document",
        source: { type: "text", media_type: "text/plain", data: part.paste.content },
        title: cleanLabel(part.paste.label),
      });
    } else if (part.kind === "inline") {
      blocks.push({
        type: "document",
        source: { type: "text", media_type: "text/plain", data: part.inline.body },
        title: part.inline.name,
      });
    } else {
      const block = toFileBlock(part.file, part.url, part.isImage);
      if (block) {
        blocks.push(block);
      } else if (includesPlaceholders(options)) {
        blocks.push({ type: "text", text: formatFilePlaceholder(part.file) });
      }
    }
  }

  return blocks;
}
