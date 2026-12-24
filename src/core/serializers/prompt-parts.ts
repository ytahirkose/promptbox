import type { FileAttachment, PasteAttachment } from "../../types.js";
import { isFileAttachment, isPasteAttachment } from "../paste.js";
import { fileLabel, getFileMimeType, resolveFileUrl } from "./file-info.js";
import { type InlineText, resolveInlineText, wrapInlineText } from "./inline-text.js";
import type { PromptSerializerInput, PromptSerializerOptions } from "./types.js";

/**
 * One piece of a prompt, resolved the same way for every provider: URLs are validated,
 * text files decoded, and what cannot be sent is already a plain-text notice.
 */
export type PromptPart =
  | { kind: "text"; text: string }
  | { kind: "paste"; paste: PasteAttachment }
  | { kind: "inline"; inline: InlineText }
  | { kind: "file"; file: FileAttachment; url: string; isImage: boolean };

/** Label for bracketed placeholders: brackets in a name cannot close the placeholder early. */
export function placeholderLabel(name: string): string {
  return name.replace(/\[/g, "(").replace(/\]/g, ")");
}

function buildContextSummary(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): string | null {
  const cfg = options.includeContext;
  if (!cfg) return null;
  if (typeof cfg === "function") {
    const custom = cfg(prompt);
    return custom && custom.trim().length > 0 ? custom : null;
  }

  const mentions = prompt.mentions ?? [];
  const commands = prompt.commands ?? [];
  const lines: string[] = [];

  for (const cmd of commands) {
    const display = cmd.value.startsWith(cmd.trigger) ? cmd.value : `${cmd.trigger}${cmd.value}`;
    lines.push(`Command: ${display}`);
  }
  for (const mention of mentions) {
    const display = mention.value.startsWith(mention.trigger)
      ? mention.value
      : `${mention.trigger}${mention.value}`;
    lines.push(`Context (${mention.label}): ${display}`);
  }

  return lines.length > 0 ? lines.join("\n") : null;
}

// RFC 6838 type/subtype tokens (parameters are not shown in placeholders).
const MIME_TOKEN_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

/** MIME type shown in placeholder text: `type` can be set programmatically, so it must not add lines or brackets. */
export function placeholderMime(file: FileAttachment): string {
  const rawMime = getFileMimeType(file);
  return MIME_TOKEN_RE.test(rawMime) ? rawMime : "application/octet-stream";
}

export function formatFilePlaceholder(file: FileAttachment): string {
  return `[Attached file: ${placeholderLabel(fileLabel(file))} (${placeholderMime(file)})]`;
}

/** URL shown inside a bracketed placeholder: it must not close the bracket or add a line. */
export function placeholderUrl(url: string): string {
  if (/^[\x21-\x5a\x5c\x5e-\x7e]*$/.test(url)) return url;
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname + parsed.search + parsed.hash;
    // Brackets are only legal in an IPv6 host, which stays as it is.
    const head = parsed.href.slice(0, parsed.href.length - tail.length);
    return head + tail.replace(/\[/g, "%5B").replace(/\]/g, "%5D");
  } catch {
    return encodeURI(url).replace(/\[/g, "%5B").replace(/\]/g, "%5D");
  }
}

function handleUnsafeUrl(file: FileAttachment, options: PromptSerializerOptions): string | null {
  const mode = options.onUnsafeUrl ?? "omit";
  const name = fileLabel(file);
  if (mode === "throw") {
    throw new TypeError(`Rejected unsafe attachment URL for "${name}".`);
  }
  if (mode === "placeholder") {
    return `[Attachment omitted: ${placeholderLabel(name)}]`;
  }
  return null;
}

function getSeparatePastes(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): PasteAttachment[] {
  if (!options.includeSeparatePastes) return [];
  const attachments = prompt.attachments ?? [];
  return attachments.filter(isPasteAttachment);
}

/** Text of every part except a file, for providers without a block type of their own for it. */
export function partText(part: Exclude<PromptPart, { kind: "file" }>): string {
  if (part.kind === "paste") return part.paste.content;
  return part.kind === "inline" ? wrapInlineText(part.inline) : part.text;
}

/** Whether files that cannot be sent leave a plain-text reference. */
export function includesPlaceholders(options: PromptSerializerOptions): boolean {
  return options.includeFilePlaceholders ?? true;
}

/** Resolve a prompt into the ordered parts that each provider serializer maps to its own shape. */
export function resolvePromptParts(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): PromptPart[] {
  const parts: PromptPart[] = [];

  if (typeof prompt.text === "string" && prompt.text.length > 0) {
    parts.push({ kind: "text", text: prompt.text });
  }

  const contextSummary = buildContextSummary(prompt, options);
  if (contextSummary) {
    parts.push({ kind: "text", text: contextSummary });
  }

  for (const paste of getSeparatePastes(prompt, options)) {
    parts.push({ kind: "paste", paste });
  }

  const pushPlaceholder = (file: FileAttachment) => {
    if (includesPlaceholders(options)) {
      parts.push({ kind: "text", text: formatFilePlaceholder(file) });
    }
  };

  for (const file of prompt.attachments ?? []) {
    if (!isFileAttachment(file)) continue;
    const resolved = resolveFileUrl(file, options);
    if (resolved.status === "unsafe") {
      const notice = handleUnsafeUrl(file, options);
      if (notice) parts.push({ kind: "text", text: notice });
      continue;
    }
    if (resolved.status !== "ok") {
      pushPlaceholder(file);
      continue;
    }

    const inline = resolveInlineText(file, resolved.url, options);
    if (inline?.kind === "text") {
      parts.push({ kind: "inline", inline });
    } else if (inline) {
      pushPlaceholder(file);
    } else {
      parts.push({ kind: "file", file, url: resolved.url, isImage: resolved.isImage });
    }
  }

  return parts;
}
