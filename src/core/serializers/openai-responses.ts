import { fileLabel } from "./file-info.js";
import { partText, resolvePromptParts } from "./prompt-parts.js";
import type { PromptSerializerInput, PromptSerializerOptions } from "./types.js";

/** Text input part for the OpenAI Responses API. */
export interface OpenAIResponsesInputText {
  type: "input_text";
  text: string;
}

/** Image input part for the OpenAI Responses API. */
export interface OpenAIResponsesInputImage {
  type: "input_image";
  image_url: string;
  detail: "auto" | "low" | "high";
}

/** File input part for the OpenAI Responses API (`file_data` data URL or `file_url`). */
export type OpenAIResponsesInputFile =
  | { type: "input_file"; filename: string; file_data: string }
  | { type: "input_file"; file_url: string };

/** Union of OpenAI Responses API input content parts emitted by `toOpenAIResponsesContent`. */
export type OpenAIResponsesContentPart =
  OpenAIResponsesInputText | OpenAIResponsesInputImage | OpenAIResponsesInputFile;

/**
 * Serialize a `PromptSubmitPayload` into OpenAI **Responses API** input content
 * (`input_text`, `input_image`, `input_file`) without mutating the input object.
 * Use it for `client.responses.create({ input: [{ role: "user", content }] })`;
 * `toOpenAIContentParts` targets Chat Completions (which only accepts PDF files).
 * Text attachments are inlined as text by default (`textAttachments: "inline"`);
 * with `textAttachments: "file"` they are sent as `input_file` (the Responses API
 * accepts text/Markdown/CSV/JSON files). Non-image `https:` URLs become `file_url`.
 */
export function toOpenAIResponsesContent(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): OpenAIResponsesContentPart[] {
  const parts: OpenAIResponsesContentPart[] = [];

  for (const part of resolvePromptParts(prompt, options)) {
    if (part.kind !== "file") {
      parts.push({ type: "input_text", text: partText(part) });
      continue;
    }
    const { file, url, isImage } = part;
    if (isImage) {
      parts.push({
        type: "input_image",
        image_url: url,
        detail: options.imageDetail ?? "auto",
      });
    } else if (url.slice(0, 5).toLowerCase() === "data:") {
      parts.push({
        type: "input_file",
        filename: fileLabel(file),
        file_data: url,
      });
    } else {
      parts.push({ type: "input_file", file_url: url });
    }
  }

  return parts;
}
