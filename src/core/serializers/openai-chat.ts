import { fileLabel } from "./file-info.js";
import {
  includesPlaceholders,
  partText,
  placeholderLabel,
  placeholderMime,
  placeholderUrl,
  resolvePromptParts,
} from "./prompt-parts.js";
import type { PromptSerializerInput, PromptSerializerOptions } from "./types.js";

/** Text content part for OpenAI Chat Completions API. */
export interface OpenAITextContentPart {
  type: "text";
  text: string;
}

/** Image URL content part for OpenAI Chat Completions API. */
export interface OpenAIImageUrlContentPart {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
}

/** File content part for OpenAI Chat Completions API. */
export interface OpenAIFileContentPart {
  type: "file";
  file: {
    filename: string;
    file_data: string;
  };
}

/** Union of OpenAI Chat Completions content parts emitted by `toOpenAIContentParts`. */
export type OpenAIContentPart =
  OpenAITextContentPart | OpenAIImageUrlContentPart | OpenAIFileContentPart;

/**
 * Serialize a `PromptSubmitPayload` into OpenAI Chat Completions multimodal
 * content parts without mutating the input object. Unsafe URLs are rejected cleanly.
 */
export function toOpenAIContentParts(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): OpenAIContentPart[] {
  const parts: OpenAIContentPart[] = [];

  for (const part of resolvePromptParts(prompt, options)) {
    if (part.kind !== "file") {
      parts.push({ type: "text", text: partText(part) });
      continue;
    }
    const { file, url, isImage } = part;
    if (isImage) {
      parts.push({
        type: "image_url",
        image_url: {
          url,
          ...(options.imageDetail ? { detail: options.imageDetail } : {}),
        },
      });
    } else if (url.slice(0, 5).toLowerCase() === "data:") {
      parts.push({
        type: "file",
        file: {
          filename: fileLabel(file),
          file_data: url,
        },
      });
    } else if (includesPlaceholders(options)) {
      const name = placeholderLabel(fileLabel(file));
      const mime = placeholderMime(file);
      parts.push({
        type: "text",
        text: `[Attached file: ${name} (${mime}): ${placeholderUrl(url)}]`,
      });
    }
  }

  return parts;
}
