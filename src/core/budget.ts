import type {
  FileAttachment,
  PromptAttachment,
  PromptEngineState,
  PromptSubmitPayload,
  PromptToken,
} from "../types.js";
import { isFileAttachment, isPasteAttachment } from "./paste.js";
import { getTokenSerializedText } from "./tokens.js";

/**
 * Custom tokenizer function returning an estimated token count for a string.
 */
export type TokenCounter = (text: string) => number;

/**
 * Options for `estimatePromptTokens` (and `usePromptBox().getTokenEstimate()`).
 */
export interface TokenEstimateOptions {
  /** Maximum allowed token budget used to compute `remainingTokens` and `isOverBudget`. */
  maxTokens?: number;
  /** Optional custom tokenizer callback (e.g., `tiktoken`) overriding the built-in heuristic. */
  tokenizer?: TokenCounter;
  /** Optional fixed token cost per `FileAttachment` (e.g., image vision token cost). */
  fileAttachmentTokens?: number;
}

/**
 * Detailed token and character budget breakdown for a prompt composer state or payload.
 */
export interface TokenEstimate {
  /** Total estimated tokens across text/mentions/commands, pastes, and file attachments. */
  totalTokens: number;
  /** Estimated tokens from plain text, `@mentions`, and `/commands`. */
  textTokens: number;
  /** Estimated tokens from inline `PasteToken`s and tray `PasteAttachment`s (never double-counted). */
  pasteTokens: number;
  /** Estimated tokens from `FileAttachment` entries. */
  attachmentTokens: number;
  /** Total expanded character count across text, mentions/commands, and collapsed pastes. */
  totalChars: number;
  /** Expanded character count for text, mentions, and commands. */
  textChars: number;
  /** Character count across inline `PasteToken`s and tray `PasteAttachment`s. */
  pasteChars: number;
  /** Number of attached files (`FileAttachment`). */
  fileCount: number;
  /** Number of collapsed pastes (inline `PasteToken`s + tray `PasteAttachment`s). */
  pasteCount: number;
  /** Configured `maxTokens` limit if provided. */
  maxTokens?: number;
  /** `maxTokens - totalTokens` when `maxTokens` is provided. */
  remainingTokens?: number;
  /** `true` when `maxTokens` is provided and `totalTokens > maxTokens`. */
  isOverBudget: boolean;
}

/**
 * Supported input shapes accepted by `estimatePromptTokens`.
 */
export type TokenEstimateInput =
  | PromptEngineState
  | PromptSubmitPayload
  | {
      tokens: readonly PromptToken[];
      attachments?: readonly PromptAttachment[];
    };

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x3000 && cp <= 0x303f) || // CJK symbols & punctuation
    (cp >= 0x3040 && cp <= 0x309f) || // Hiragana
    (cp >= 0x30a0 && cp <= 0x30ff) || // Katakana
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK Unified Ideographs Ext A
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul Syllables
    (cp >= 0xff00 && cp <= 0xffef) || // Halfwidth & Fullwidth Forms
    (cp >= 0x20000 && cp <= 0x2fa1f) // CJK Ext B+
  );
}

function isAsciiWordOrDigit(cp: number): boolean {
  return (
    (cp >= 0x30 && cp <= 0x39) || // 0-9
    (cp >= 0x41 && cp <= 0x5a) || // A-Z
    (cp >= 0x61 && cp <= 0x7a) || // a-z
    cp === 0x5f // _
  );
}

function isWhitespaceCodePoint(cp: number): boolean {
  return (
    cp === 0x20 ||
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    cp === 0x0b ||
    cp === 0x0c ||
    cp === 0xa0
  );
}

function resolveTokenizer(
  optionsOrTokenizer?: TokenCounter | Pick<TokenEstimateOptions, "tokenizer">,
): TokenCounter | undefined {
  if (typeof optionsOrTokenizer === "function") {
    return optionsOrTokenizer;
  }
  if (optionsOrTokenizer && typeof optionsOrTokenizer === "object") {
    return optionsOrTokenizer.tokenizer;
  }
  return undefined;
}

/**
 * Estimates the LLM token count for a raw string.
 *
 * Uses a fast zero-dependency heuristic tuned for mixed Latin/numeric (`~0.25` tokens/char),
 * CJK (`~1.5` tokens/char), whitespace (`~0.25` tokens/char), and punctuation/symbols
 * (`~0.6` tokens/char, or `1.0` for astral/emoji glyphs), or delegates to `tokenizer` if provided.
 */
export function estimateTextTokens(
  text: string,
  optionsOrTokenizer?: TokenCounter | Pick<TokenEstimateOptions, "tokenizer">,
): number {
  if (!text) return 0;

  const custom = resolveTokenizer(optionsOrTokenizer);
  if (custom) {
    const raw = custom(text);
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return 0;
    }
    return Math.max(0, Math.ceil(raw));
  }

  let score = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isCjkCodePoint(cp)) {
      score += 1.5;
    } else if (isAsciiWordOrDigit(cp) || isWhitespaceCodePoint(cp)) {
      score += 0.25;
    } else if (cp > 0xffff) {
      // Astral Unicode / emoji symbols typically encode to 1+ BPE tokens each
      score += 1;
    } else if (cp >= 0x80 && /\p{L}/u.test(ch)) {
      score += 0.4;
    } else {
      score += 0.6;
    }
  }

  return Math.max(1, Math.ceil(score));
}

/**
 * Estimates tokens and expanded character counts across a prompt composer state or
 * submit payload, counting inline `PasteToken`s, tray `PasteAttachment`s, and
 * `FileAttachment`s cleanly without double-counting.
 */
export function estimatePromptTokens(
  input: TokenEstimateInput,
  options: TokenEstimateOptions = {},
): TokenEstimate {
  const tokens = Array.isArray(input.tokens) ? input.tokens : [];
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];
  const tokenizer = options.tokenizer;

  const textParts: string[] = [];
  const pasteParts: string[] = [];
  const fileAttachments: FileAttachment[] = [];

  let textChars = 0;
  let pasteChars = 0;
  let pasteCount = 0;

  for (const token of tokens) {
    if (token.kind === "paste") {
      pasteParts.push(token.text);
      pasteChars += token.text.length;
      pasteCount += 1;
    } else {
      const seg = getTokenSerializedText(token);
      textParts.push(seg);
      textChars += seg.length;
    }
  }

  for (const att of attachments) {
    if (isPasteAttachment(att)) {
      pasteParts.push(att.content);
      pasteChars += att.content.length;
      pasteCount += 1;
    } else if (isFileAttachment(att)) {
      fileAttachments.push(att);
    }
  }

  const joinedText = textParts.join("");
  const textTokens =
    joinedText.length > 0 ? estimateTextTokens(joinedText, tokenizer) : 0;

  let pasteTokens = 0;
  for (const content of pasteParts) {
    if (content.length > 0) {
      pasteTokens += estimateTextTokens(content, tokenizer);
    }
  }

  const fileCount = fileAttachments.length;
  let attachmentTokens = 0;
  if (fileCount > 0) {
    if (
      typeof options.fileAttachmentTokens === "number" &&
      Number.isFinite(options.fileAttachmentTokens) &&
      options.fileAttachmentTokens >= 0
    ) {
      attachmentTokens = Math.ceil(fileCount * options.fileAttachmentTokens);
    } else {
      for (const file of fileAttachments) {
        attachmentTokens += estimateTextTokens(`[file: ${file.name}]`, tokenizer);
      }
    }
  }

  const totalTokens = textTokens + pasteTokens + attachmentTokens;
  const totalChars = textChars + pasteChars;
  const hasMaxTokens =
    typeof options.maxTokens === "number" && Number.isFinite(options.maxTokens);

  return {
    totalTokens,
    textTokens,
    pasteTokens,
    attachmentTokens,
    totalChars,
    textChars,
    pasteChars,
    fileCount,
    pasteCount,
    ...(hasMaxTokens
      ? {
          maxTokens: options.maxTokens,
          remainingTokens: options.maxTokens! - totalTokens,
          isOverBudget: totalTokens > options.maxTokens!,
        }
      : { isOverBudget: false }),
  };
}
