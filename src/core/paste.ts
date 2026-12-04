import type { PasteKind, PasteToken, PromptAttachment } from "../types.js";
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
  text: string;
}

const LOG_PATTERNS = [
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/m,
  /^\[(INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL)\]/im,
  /^(INFO|WARN|ERROR|DEBUG)\s*[:|-]/m,
  /^\s+at\s+\S+\s+\(.*:\d+:\d+\)/m,
  /^Traceback \(most recent call last\):/m,
];

const CODE_SIGNALS = [
  /\b(import|export)\s+[\w{*"']/,
  /\b(const|let|var|function|async|class|interface|type|enum)\s+\w+/,
  /\b(def|fn|pub fn|func|package|struct|impl)\s+\w+/,
  /=>\s*[{(]?/,
  /;\s*$/m,
  /^\s*<\/?[a-zA-Z][\w.-]*(?:\s|>)/m,
  /\bSELECT\b[\s\S]+\bFROM\b/i,
  /#include\s+[<"]/,
];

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
  if (codeHits >= 2) {
    return "Code";
  }

  return "Pasted text";
}

/**
 * Analyze pasted plain text and collapse large payloads into a structured
 * `PasteToken` (`JSON`, `Code`, `Log`, or `Pasted text`) when thresholds are met.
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
  const token: PasteToken = {
    id: createId("paste"),
    kind: "paste",
    pasteKind,
    text,
    lines,
    chars,
    label: `${pasteKind} · ${lines} ${unit}`,
  };

  return { shouldCollapse: true, token, text };
}

/**
 * Extract file/image attachments safely from a clipboard or drag-and-drop
 * `DataTransfer` object. Safe to call in SSR and non-browser environments.
 */
export function extractFilesFromClipboard(
  dataTransfer: DataTransfer | null | undefined,
): PromptAttachment[] {
  if (!dataTransfer) return [];

  const collected: File[] = [];
  const seen = new Set<string>();

  const addFile = (file: File | null | undefined) => {
    if (!file) return;
    const key = `${file.name}:${file.size}:${file.type}`;
    if (seen.has(key)) return;
    seen.add(key);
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

  const canCreateUrl =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function";

  return collected.map((file) => ({
    id: createId("att"),
    name: file.name || "attachment",
    type: file.type || "application/octet-stream",
    size: file.size,
    file,
    previewUrl:
      canCreateUrl && file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : undefined,
  }));
}
