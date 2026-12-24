import type {
  PasteAttachment,
  PasteKind,
  PromptAttachment,
  PromptEngineState,
  PromptSubmitPayload,
  PromptToken,
} from "../types.js";
import { isPasteAttachment } from "./paste.js";
import { cloneTokens, countLines, createId, normalizeTokens } from "./tokens.js";

/**
 * Version 1 JSON-serializable prompt draft snapshot preserving rich tokens
 * (`@mentions`, `/commands`, inline `PasteToken`s) and tray `PasteAttachment`s
 * while safely omitting non-serializable `File` objects.
 */
export interface SerializedPromptDraft {
  version: 1;
  tokens: PromptToken[];
  pasteAttachments: PasteAttachment[];
  updatedAt: number;
}

/**
 * Minimal Web Storage-compatible interface accepted by `createStorageDraftAdapter`.
 */
export interface DraftStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Input shapes accepted by `serializeDraft` and `DraftAdapter.save`.
 */
export type DraftInput =
  | PromptEngineState
  | PromptSubmitPayload
  | SerializedPromptDraft
  | {
      tokens: readonly PromptToken[];
      attachments?: readonly PromptAttachment[];
      pasteAttachments?: readonly PasteAttachment[];
    };

/**
 * Persistence adapter for saving, loading, and clearing `SerializedPromptDraft` snapshots.
 */
export interface DraftAdapter {
  save(draft: DraftInput): boolean;
  load(): SerializedPromptDraft | null;
  clear(): void;
}

/** Options for `serializeDraft`. */
export interface DraftSerializeOptions {
  /**
   * Drop inline `PasteToken`s and tray `PasteAttachment`s from the persisted draft
   * (default: `false`). Drafts otherwise store raw pasted content (logs, code, secrets)
   * in plain text in storage.
   */
  excludePastes?: boolean;
}

/** Options for `createStorageDraftAdapter`. */
export interface StorageDraftAdapterOptions extends DraftSerializeOptions {
  /**
   * Maximum draft age in milliseconds. Older drafts are discarded (and removed
   * from storage) by `load()`. Default: no expiry.
   */
  maxAge?: number;
}

const VALID_PASTE_KINDS = new Set<PasteKind>(["JSON", "Code", "Log", "Pasted text"]);
const UNSAFE_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Nesting limit for token `meta`/`data` in a draft. Deeper values would overflow the
 * stack here or in `cloneTokens`, so they are dropped (the token and its text are kept).
 */
const MAX_DRAFT_VALUE_DEPTH = 100;

class DraftTooDeepError extends Error {}

function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= MAX_DRAFT_VALUE_DEPTH) throw new DraftTooDeepError();
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (UNSAFE_PROTO_KEYS.has(k)) continue;
    out[k] = sanitizeJsonValue(v, depth + 1);
  }
  return out;
}

/** Sanitised copy of a token's `meta`/`data`, or `undefined` when it is nested too deeply. */
function sanitizeRecord(raw: Record<string, unknown>): Record<string, unknown> | undefined {
  try {
    return sanitizeJsonValue(raw) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof DraftTooDeepError) return undefined;
    throw error;
  }
}

function optionalRecord<K extends "meta" | "data">(
  key: K,
  raw: unknown,
): Partial<Record<K, Record<string, unknown>>> {
  if (!isPlainRecord(raw)) return {};
  const clean = sanitizeRecord(raw);
  return clean ? ({ [key]: clean } as Partial<Record<K, Record<string, unknown>>>) : {};
}

/**
 * True when `value` nests deeper than `MAX_DRAFT_VALUE_DEPTH`, counted the way
 * `cloneTokens` recurses (plain objects and arrays, each object once).
 */
function isTooDeep(value: unknown, depth: number, seen: Set<object>): boolean {
  if (value === null || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  if (!Array.isArray(value)) {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
  }
  if (depth >= MAX_DRAFT_VALUE_DEPTH) return true;
  seen.add(value);
  const children = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  for (const child of children) {
    if (isTooDeep(child, depth + 1, seen)) return true;
  }
  return false;
}

/**
 * Drop `meta`/`data` nested more than 100 levels deep from caller-provided tokens
 * (e.g. a draft object passed to `engine.loadDraft`), keeping the tokens and their text.
 */
function limitTokenDataDepth(tokens: readonly PromptToken[]): PromptToken[] {
  return tokens.map((token) => {
    if (!token || typeof token !== "object" || token.kind === "text") return token;
    const record = token as PromptToken & { meta?: unknown; data?: unknown };
    const dropMeta = isTooDeep(record.meta, 0, new Set());
    const dropData = isTooDeep(record.data, 0, new Set());
    if (!dropMeta && !dropData) return token;
    const copy: Record<string, unknown> = { ...record };
    if (dropMeta) delete copy.meta;
    if (dropData) delete copy.data;
    return copy as unknown as PromptToken;
  });
}

function isValidPasteKind(value: unknown): value is PasteKind {
  return typeof value === "string" && VALID_PASTE_KINDS.has(value as PasteKind);
}

function clonePasteAttachment(att: PasteAttachment): PasteAttachment {
  return {
    id: att.id,
    kind: "paste",
    label: att.label,
    lineCount: att.lineCount,
    charCount: att.charCount,
    pasteKind: att.pasteKind,
    content: att.content,
  };
}

function extractPasteAttachments(input: DraftInput): PasteAttachment[] {
  if ("pasteAttachments" in input && Array.isArray(input.pasteAttachments)) {
    return input.pasteAttachments.filter(isPasteAttachment).map(clonePasteAttachment);
  }
  if ("attachments" in input && Array.isArray(input.attachments)) {
    return input.attachments.filter(isPasteAttachment).map(clonePasteAttachment);
  }
  return [];
}

/**
 * Serializes prompt tokens and tray `PasteAttachment`s into a version 1 JSON string,
 * preserving `@mentions`, `/commands`, and `PasteToken`s while safely omitting `File` objects.
 *
 * Note: pasted content is stored verbatim; pass `{ excludePastes: true }` to omit it.
 */
export function serializeDraft(input: DraftInput, options?: DraftSerializeOptions): string {
  let tokens = normalizeTokens(cloneTokens(Array.isArray(input.tokens) ? input.tokens : []));
  let pasteAttachments = extractPasteAttachments(input);
  if (options?.excludePastes) {
    tokens = normalizeTokens(tokens.filter((t) => t.kind !== "paste"));
    pasteAttachments = [];
  }

  const payload: SerializedPromptDraft = {
    version: 1,
    tokens,
    pasteAttachments,
    updatedAt: Date.now(),
  };

  return JSON.stringify(payload);
}

function sanitizeDeserializedToken(raw: unknown): PromptToken | null {
  if (!isPlainRecord(raw) || typeof raw.kind !== "string") {
    return null;
  }

  const id =
    typeof raw.id === "string" && raw.id.length > 0
      ? raw.id
      : createId(
          raw.kind === "mention"
            ? "men"
            : raw.kind === "command"
              ? "cmd"
              : raw.kind === "paste"
                ? "pst"
                : "txt",
        );

  if (raw.kind === "text") {
    if (typeof raw.text !== "string") return null;
    return { id, kind: "text", text: raw.text };
  }

  if (raw.kind === "mention" || raw.kind === "command") {
    if (
      typeof raw.trigger !== "string" ||
      typeof raw.value !== "string" ||
      typeof raw.label !== "string"
    ) {
      return null;
    }
    return {
      id,
      kind: raw.kind,
      trigger: raw.trigger,
      value: raw.value,
      label: raw.label,
      ...optionalRecord("meta", raw.meta),
      ...optionalRecord("data", raw.data),
    };
  }

  if (raw.kind === "paste") {
    if (
      typeof raw.text !== "string" ||
      typeof raw.label !== "string" ||
      !isValidPasteKind(raw.pasteKind)
    ) {
      return null;
    }
    const lines =
      typeof raw.lines === "number" && Number.isFinite(raw.lines) && raw.lines >= 1
        ? Math.floor(raw.lines)
        : countLines(raw.text);
    const chars =
      typeof raw.chars === "number" && Number.isFinite(raw.chars) && raw.chars >= 0
        ? Math.floor(raw.chars)
        : raw.text.length;
    return {
      id,
      kind: "paste",
      pasteKind: raw.pasteKind,
      text: raw.text,
      lines,
      chars,
      label: raw.label,
      ...optionalRecord("data", raw.data),
    };
  }

  return null;
}

function sanitizeDeserializedPasteAttachment(raw: unknown): PasteAttachment | null {
  if (!isPlainRecord(raw) || raw.kind !== "paste") {
    return null;
  }
  if (
    typeof raw.label !== "string" ||
    typeof raw.content !== "string" ||
    !isValidPasteKind(raw.pasteKind)
  ) {
    return null;
  }
  const id = typeof raw.id === "string" && raw.id.length > 0 ? raw.id : createId("pst");
  const lineCount =
    typeof raw.lineCount === "number" && Number.isFinite(raw.lineCount) && raw.lineCount >= 1
      ? Math.floor(raw.lineCount)
      : countLines(raw.content);
  const charCount =
    typeof raw.charCount === "number" && Number.isFinite(raw.charCount) && raw.charCount >= 0
      ? Math.floor(raw.charCount)
      : raw.content.length;

  return {
    id,
    kind: "paste",
    label: raw.label,
    lineCount,
    charCount,
    pasteKind: raw.pasteKind,
    content: raw.content,
  };
}

/**
 * Validate a caller-provided draft object (`engine.loadDraft`): malformed tokens and pastes are
 * dropped, as in `deserializeDraft`, but `meta`/`data` values are kept as they are.
 *
 * @internal
 */
export function validateDraftObject(draft: SerializedPromptDraft): {
  tokens: PromptToken[];
  pasteAttachments: PasteAttachment[];
} {
  const tokens: PromptToken[] = [];
  for (const raw of draft.tokens as readonly unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const { meta, data, ...fields } = raw as Record<string, unknown>;
    const token = sanitizeDeserializedToken(fields);
    if (!token) continue;
    tokens.push({
      ...token,
      ...(token.kind !== "text" && meta && typeof meta === "object" ? { meta } : {}),
      ...(token.kind !== "text" && data && typeof data === "object" ? { data } : {}),
    } as PromptToken);
  }
  const pastes: readonly unknown[] = Array.isArray(draft.pasteAttachments)
    ? draft.pasteAttachments
    : [];
  return {
    tokens: limitTokenDataDepth(tokens),
    pasteAttachments: pastes
      .map(sanitizeDeserializedPasteAttachment)
      .filter((att): att is PasteAttachment => att !== null),
  };
}

/**
 * Safely parses and validates a serialized version 1 JSON draft string.
 * Returns `null` for empty, corrupt, unsupported-version, or malformed inputs.
 * Token `meta`/`data` nested more than 100 levels deep is dropped (the token is kept).
 */
export function deserializeDraft(raw: string | null | undefined): SerializedPromptDraft | null {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.tokens)) {
    return null;
  }

  const tokens: PromptToken[] = [];
  for (const item of parsed.tokens) {
    const token = sanitizeDeserializedToken(item);
    if (token) {
      tokens.push(token);
    }
  }

  const pasteAttachments: PasteAttachment[] = [];
  if (Array.isArray(parsed.pasteAttachments)) {
    for (const item of parsed.pasteAttachments) {
      const att = sanitizeDeserializedPasteAttachment(item);
      if (att) {
        pasteAttachments.push(att);
      }
    }
  }

  const updatedAt =
    typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)
      ? parsed.updatedAt
      : Date.now();

  return {
    version: 1,
    tokens: normalizeTokens(tokens),
    pasteAttachments,
    updatedAt,
  };
}

function resolveDefaultStorage(): DraftStorageLike | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore SecurityError in sandboxed contexts where localStorage getter throws
  }
  return null;
}

/**
 * Creates a resilient `DraftAdapter` backed by `storage` (defaulting to `window.localStorage`
 * when available). Gracefully handles SSR (`null` storage), corrupt JSON, and `QuotaExceededError`.
 *
 * Restore a loaded draft into an editor with `engine.loadDraft(adapter.load())`.
 * Use `options.excludePastes` to avoid persisting raw pasted content and
 * `options.maxAge` (ms) to expire stale drafts.
 */
export function createStorageDraftAdapter(
  key: string,
  storage?: DraftStorageLike | null,
  options?: StorageDraftAdapterOptions,
): DraftAdapter {
  const resolveStorage = (): DraftStorageLike | null =>
    storage !== undefined ? storage : resolveDefaultStorage();

  return {
    save(draft: DraftInput): boolean {
      const target = resolveStorage();
      if (!target) return false;
      try {
        target.setItem(key, serializeDraft(draft, options));
        return true;
      } catch {
        return false;
      }
    },
    load(): SerializedPromptDraft | null {
      const target = resolveStorage();
      if (!target) return null;
      try {
        const raw = target.getItem(key);
        const draft = deserializeDraft(raw);
        if (
          draft &&
          options?.maxAge !== undefined &&
          Date.now() - draft.updatedAt > options.maxAge
        ) {
          target.removeItem(key);
          return null;
        }
        return draft;
      } catch {
        return null;
      }
    },
    clear(): void {
      const target = resolveStorage();
      if (!target) return;
      try {
        target.removeItem(key);
      } catch {
        // Ignore storage removal errors
      }
    },
  };
}
