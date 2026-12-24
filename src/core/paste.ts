import type {
  FileAttachment,
  PasteAttachment,
  PasteKind,
  PasteToken,
  PromptAttachment,
  RejectedFile,
} from "../types.js";
import { countLines, createId } from "./tokens.js";

export interface AnalyzePasteOptions {
  /** Enable or disable Smart Paste-Collapse (default: `true`). */
  collapsePaste?: boolean;
  /** Minimum line count to trigger collapse (default: `12`). */
  collapsePasteLines?: number;
  /** Minimum character count to trigger collapse (default: `800`). */
  collapsePasteChars?: number;
}

export interface AnalyzePasteResult {
  shouldCollapse: boolean;
  token?: PasteToken;
  attachment?: PasteAttachment;
  text: string;
}

const LOG_PATTERNS = [
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/m,
  /^\[(INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL)\]/im,
  /^(INFO|WARN|ERROR|DEBUG)\s*[:|-]/m,
  // Line-start indentation is `[ \t]`, not `\s`: under the `m` flag `^\s` would also
  // consume newlines and make the scan quadratic on whitespace-heavy pastes.
  /^[ \t]+at[ \t]+\S+[ \t]+\(.*:\d+:\d+\)/m,
  /^Traceback \(most recent call last\):/m,
];

const CODE_SIGNALS = [
  /\b(import|export)\s+[\w{*"']/,
  /\b(const|let|var|function|async|class|interface|type|enum)\s+\w+/,
  /\b(def|fn|pub fn|func|package|struct|impl)\s+\w+/,
  /=>\s*[{(]?/,
  /;[ \t]*$/m,
  /^[ \t]*<\/?[a-zA-Z][\w.-]*(?:\s|>)/m,
  /#include\s+[<"]/,
];

const SQL_SELECT_RE = /\bSELECT\b/i;
const SQL_FROM_RE = /\bFROM\b/i;

function hasSqlSelectFrom(text: string): boolean {
  const selectMatch = SQL_SELECT_RE.exec(text);
  if (!selectMatch) return false;
  return SQL_FROM_RE.test(text.slice(selectMatch.index + selectMatch[0].length));
}

/** Type guard checking if a `PromptAttachment` is a collapsed `PasteAttachment`. */
export function isPasteAttachment(
  attachment: PromptAttachment,
): attachment is PasteAttachment {
  return attachment.kind === "paste";
}

/** Type guard checking if a `PromptAttachment` is a `FileAttachment`. */
export function isFileAttachment(
  attachment: PromptAttachment,
): attachment is FileAttachment {
  return attachment.kind !== "paste";
}

/** Revoke a `blob:` preview URL on a `FileAttachment` safely in browser or SSR. */
export function revokeAttachmentPreviewUrl(attachment: PromptAttachment): void {
  if (
    isFileAttachment(attachment) &&
    attachment.previewUrl &&
    attachment.previewUrl.startsWith("blob:") &&
    typeof URL !== "undefined" &&
    typeof URL.revokeObjectURL === "function"
  ) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
}

/** Convert a `PasteAttachment` to an equivalent `PasteToken` shape. */
export function pasteAttachmentToToken(attachment: PasteAttachment): PasteToken {
  return {
    id: attachment.id,
    kind: "paste",
    pasteKind: attachment.pasteKind,
    text: attachment.content,
    lines: attachment.lineCount,
    chars: attachment.charCount,
    label: attachment.label,
  };
}

/** Normalize pasted line endings and strip null bytes safely. */
export function normalizePastedText(raw: string): string {
  return raw.replace(/\r\n|\r/g, "\n").replace(/\0/g, "");
}

/** Heuristically classify multi-line pasted content as JSON, Log, Code, or Pasted text. */
export function classifyPasteKind(text: string): PasteKind {
  const trimmed = text.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "object" && parsed !== null) {
        return "JSON";
      }
    } catch {
      // Not valid JSON; continue to other heuristics
    }
  }

  let logHits = 0;
  for (const pattern of LOG_PATTERNS) {
    if (pattern.test(trimmed)) logHits++;
  }
  if (logHits >= 1) {
    return "Log";
  }

  let codeHits = 0;
  for (const pattern of CODE_SIGNALS) {
    if (pattern.test(trimmed)) codeHits++;
  }
  if (hasSqlSelectFrom(trimmed)) codeHits++;
  if (codeHits >= 2) {
    return "Code";
  }

  return "Pasted text";
}

/**
 * Analyze pasted plain text and collapse large payloads into a structured
 * `PasteToken` / `PasteAttachment` (`JSON`, `Code`, `Log`, or `Pasted text`) when thresholds are met.
 */
export function analyzePaste(
  rawText: string,
  options?: AnalyzePasteOptions,
): AnalyzePasteResult {
  const text = normalizePastedText(rawText);
  const enabled = options?.collapsePaste ?? true;
  if (!enabled || text.length === 0) {
    return { shouldCollapse: false, text };
  }

  const lineThreshold = options?.collapsePasteLines ?? 12;
  const charThreshold = options?.collapsePasteChars ?? 800;
  const lines = countLines(text);
  const chars = text.length;

  const hitsLines = lineThreshold > 0 && lines >= lineThreshold;
  const hitsChars = charThreshold > 0 && chars >= charThreshold;

  if (!hitsLines && !hitsChars) {
    return { shouldCollapse: false, text };
  }

  const pasteKind = classifyPasteKind(text);
  const unit = lines === 1 ? "line" : "lines";
  const label = `${pasteKind} · ${lines} ${unit}`;
  const id = createId("paste");

  const token: PasteToken = {
    id,
    kind: "paste",
    pasteKind,
    text,
    lines,
    chars,
    label,
  };

  const attachment: PasteAttachment = {
    id,
    kind: "paste",
    label,
    lineCount: lines,
    charCount: chars,
    pasteKind,
    content: text,
  };

  return { shouldCollapse: true, token, attachment, text };
}

/**
 * Extract file/image attachments safely from a clipboard or drag-and-drop
 * `DataTransfer` object. Safe to call in SSR and non-browser environments.
 */
export function extractFilesFromClipboard(
  dataTransfer: DataTransfer | null | undefined,
  options?: CreateFileAttachmentsOptions,
): FileAttachment[] {
  if (!dataTransfer) return [];

  const collected: File[] = [];
  const seen = new Set<File>();

  // Only dedupe the *same* File object. Distinct clipboard images frequently
  // share a synthetic name (`image.png`), size, and type, so keying on those
  // fields would silently drop legitimate attachments.
  const addFile = (file: File | null | undefined) => {
    if (!file) return;
    if (seen.has(file)) return;
    seen.add(file);
    collected.push(file);
  };

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i++) {
      addFile(dataTransfer.files.item(i));
    }
  } else if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item && item.kind === "file") {
        addFile(item.getAsFile());
      }
    }
  }

  return createFileAttachments(collected, options);
}

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

/**
 * Infer a MIME type from a file name's extension (e.g. `notes.md` -> `text/markdown`).
 * Covers common prompt attachments (text, Markdown, CSV/TSV, JSON, PDF, images);
 * returns `undefined` for unknown or missing extensions.
 */
export function inferMimeTypeFromName(name: string | null | undefined): string | undefined {
  if (typeof name !== "string") return undefined;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return undefined;
  const ext = name.slice(dot + 1).toLowerCase();
  return Object.prototype.hasOwnProperty.call(EXTENSION_MIME_TYPES, ext)
    ? EXTENSION_MIME_TYPES[ext]
    : undefined;
}

/** Options for `createFileAttachments` / `extractFilesFromClipboard`. */
export interface CreateFileAttachmentsOptions {
  /**
   * Infer the MIME type from the file extension when the browser reports an empty
   * `File.type` (default: `true`). Known types reported by the browser are never changed.
   */
  inferMimeType?: boolean;
}

/**
 * Convert browser `File` objects (e.g. from `<input type="file">`'s `FileList`,
 * a drop event, or `showOpenFilePicker`) into `FileAttachment`s ready for
 * `engine.addAttachments()`. Images get a `blob:` `previewUrl` when
 * `URL.createObjectURL` exists. Safe to call during SSR (returns `[]` for `null`).
 *
 * @example
 * ```ts
 * input.onchange = () => engine.addAttachments(createFileAttachments(input.files));
 * ```
 */
export function createFileAttachments(
  files: Iterable<File> | ArrayLike<File> | null | undefined,
  options: CreateFileAttachmentsOptions = {},
): FileAttachment[] {
  if (!files) return [];
  const list = Array.from(files as ArrayLike<File>).filter(
    (file): file is File => Boolean(file),
  );
  const canCreateUrl =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function";

  return list.map((file) => {
    const inferred =
      !file.type && options.inferMimeType !== false
        ? inferMimeTypeFromName(file.name)
        : undefined;
    const type = file.type || inferred || "application/octet-stream";
    return {
      id: createId("att"),
      kind: "file" as const,
      name: file.name || "attachment",
      type,
      size: file.size,
      file,
      previewUrl:
        canCreateUrl && type.startsWith("image/")
          ? URL.createObjectURL(file)
          : undefined,
    };
  });
}

const IMAGE_FILENAME_RE =
  /^[\w.-]+\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

/**
 * Detect whether `text/plain` in a clipboard paste is just a synthetic filename
 * mirroring an attached image `File` (common when copying image files in Finder/Chrome).
 */
export function shouldSkipSyntheticFilenamePaste(
  plainText: string,
  files: readonly FileAttachment[],
): boolean {
  if (files.length === 0) return false;
  const imageFiles = files.filter((f) => f.type.startsWith("image/"));
  if (imageFiles.length === 0) return false;

  const trimmed = plainText.trim();
  if (trimmed.length === 0) return false;

  const lines = trimmed
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;

  return lines.every((line) => {
    const lowerLine = line.toLowerCase();
    return imageFiles.some((img) => {
      const lowerName = img.name.trim().toLowerCase();
      if (!lowerName) return false;
      if (lowerName === "attachment" && IMAGE_FILENAME_RE.test(lowerLine)) {
        return true;
      }
      return (
        lowerLine === lowerName ||
        lowerLine.endsWith(`/${lowerName}`) ||
        lowerLine.endsWith(`\\${lowerName}`)
      );
    });
  });
}

/** Check whether a file satisfies an HTML-style `accept` constraint. */
export function matchesAccept(
  file: Pick<FileAttachment, "name" | "type">,
  accept?: string | readonly string[],
): boolean {
  if (!accept) return true;
  const rawTokens: readonly string[] =
    typeof accept === "string" ? accept.split(",") : accept;
  const patterns = rawTokens.map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (patterns.length === 0) return true;

  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();

  return patterns.some((pattern) => {
    if (pattern === "*" || pattern === "*/*") return true;
    if (pattern.startsWith(".")) return name.endsWith(pattern);
    if (pattern.endsWith("/*")) {
      return mime.startsWith(pattern.slice(0, -1));
    }
    return mime === pattern;
  });
}

export interface AttachmentValidationOptions {
  maxFiles?: number;
  maxFileSize?: number;
  accept?: string | readonly string[];
}

/**
 * File attachments whose `blob:` preview promptbox itself created on the user's behalf
 * (`engine.addFiles`, the React paste/drop handlers, `engine.resume`) and has not yet
 * handed to the app through a submit. Their URLs are released when refused, even when
 * the app owns preview URLs (`revokePreviewUrlsOnSubmit: false`).
 */
const engineOwnedAttachments = new WeakSet<object>();

/** @internal */
export function markEngineOwned(items: readonly PromptAttachment[]): void {
  for (const item of items) engineOwnedAttachments.add(item);
}

/** @internal */
export function releaseEngineOwnership(items: readonly PromptAttachment[]): void {
  for (const item of items) engineOwnedAttachments.delete(item);
}

/** @internal */
export function isEngineOwned(item: PromptAttachment): boolean {
  return engineOwnedAttachments.has(item);
}

/**
 * Revoke the `blob:` previews of refused attachments, except a URL that is still in use:
 * any attachment in `kept` with the same `previewUrl` (the composer, accepted items,
 * pending submits). `canRevoke` can further restrict revocation (caller-owned URLs).
 *
 * @internal
 */
export function releaseRefusedPreviews(
  refused: readonly PromptAttachment[],
  kept: readonly PromptAttachment[],
  canRevoke: (item: FileAttachment) => boolean = () => true,
): void {
  for (const item of refused) {
    if (!isFileAttachment(item) || !item.previewUrl) continue;
    const url = item.previewUrl;
    const shown = kept.some((att) => isFileAttachment(att) && att.previewUrl === url);
    if (!shown && canRevoke(item)) revokeAttachmentPreviewUrl(item);
  }
}

/**
 * Validate incoming attachments against `accept`, `maxFileSize`, and `maxFiles`.
 * Rejected files have their `blob:` previews revoked unless the same preview URL is
 * used by an attachment in `existing` or among the accepted items.
 */
export function validateAttachments(
  incoming: readonly PromptAttachment[],
  existing: readonly PromptAttachment[],
  options: AttachmentValidationOptions,
): { accepted: PromptAttachment[]; rejected: RejectedFile[] } {
  const result = checkAttachments(incoming, existing, options);
  releaseRefusedPreviews(
    result.rejected.map((r) => r.file),
    [...existing, ...result.accepted],
  );
  return result;
}

/**
 * `validateAttachments` without revoking anything.
 *
 * @internal
 */
export function checkAttachments(
  incoming: readonly PromptAttachment[],
  existing: readonly PromptAttachment[],
  options: AttachmentValidationOptions,
): { accepted: PromptAttachment[]; rejected: RejectedFile[] } {
  const accepted: PromptAttachment[] = [];
  const rejected: RejectedFile[] = [];

  const existingFileCount = existing.filter(isFileAttachment).length;
  let acceptedFileCount = 0;

  for (const item of incoming) {
    if (isPasteAttachment(item)) {
      accepted.push(item);
      continue;
    }

    if (options.accept && !matchesAccept(item, options.accept)) {
      rejected.push({
        file: item,
        reason: "accept",
        message: `File "${item.name}" does not match accepted types.`,
      });
      continue;
    }

    if (options.maxFileSize !== undefined && item.size > options.maxFileSize) {
      rejected.push({
        file: item,
        reason: "maxFileSize",
        message: `File "${item.name}" exceeds max file size (${options.maxFileSize} bytes).`,
      });
      continue;
    }

    if (
      options.maxFiles !== undefined &&
      existingFileCount + acceptedFileCount >= options.maxFiles
    ) {
      rejected.push({
        file: item,
        reason: "maxFiles",
        message: `Maximum file count (${options.maxFiles}) reached.`,
      });
      continue;
    }

    acceptedFileCount++;
    accepted.push(item);
  }

  return { accepted, rejected };
}
