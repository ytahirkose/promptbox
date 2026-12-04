/** Discriminated token kinds supported in a PromptBox linear token stream. */
export type TokenKind = "text" | "mention" | "command" | "paste";

/** Classification label assigned by Smart Paste-Collapse. */
export type PasteKind = "JSON" | "Code" | "Log" | "Pasted text";

/** Plain mutable text segment inside the prompt stream. */
export interface TextToken {
  id: string;
  kind: "text";
  text: string;
}

/** Atomic inline mention chip (e.g., `@file`, `@user`, `#tag`). */
export interface MentionToken {
  id: string;
  kind: "mention";
  /** Trigger character that produced this mention (e.g., `"@"` or `"#"`). */
  trigger: string;
  /** Canonical serialized value (e.g., `"src/app.ts"`). */
  value: string;
  /** Human-readable display label (e.g., `"app.ts"`). */
  label: string;
  /** Optional arbitrary metadata associated with the item. */
  meta?: Record<string, unknown>;
}

/** Atomic inline slash-command chip (e.g., `/review`, `/explain`). */
export interface CommandToken {
  id: string;
  kind: "command";
  /** Trigger character that produced this command (typically `"/"`). */
  trigger: string;
  /** Canonical serialized command value (e.g., `"review"`). */
  value: string;
  /** Human-readable display label (e.g., `"review"`). */
  label: string;
  /** Optional arbitrary metadata associated with the command. */
  meta?: Record<string, unknown>;
}

/** Atomic collapsed paste chip holding large multi-line pasted content. */
export interface PasteToken {
  id: string;
  kind: "paste";
  /** Auto-detected paste category. */
  pasteKind: PasteKind;
  /** Full original pasted text (expanded when serialized or unwrapped). */
  text: string;
  /** Number of lines in the pasted content. */
  lines: number;
  /** Character count of the pasted content. */
  chars: number;
  /** Compact chip label (e.g., `"JSON · 24 lines"`). */
  label: string;
}

/** Union of all tokens that can exist in a prompt token stream. */
export type PromptToken = TextToken | MentionToken | CommandToken | PasteToken;

/** Union of non-text atomic chip tokens. */
export type AtomicToken = MentionToken | CommandToken | PasteToken;

/** Cursor position inside a token stream. */
export interface TokenCursor {
  /** Token index (`tokens.length` denotes the end of the stream). */
  tokenIndex: number;
  /** UTF-16 offset within a TextToken, or `0` (before) / `1` (after) for atomic tokens. */
  offset: number;
}

/** File or image attachment added via paste, drop, or imperative API. */
export interface PromptAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  file?: File;
  previewUrl?: string;
  meta?: Record<string, unknown>;
}

/** Autocomplete suggestion item returned by a trigger provider. */
export interface TriggerItem<TMeta extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  label: string;
  value: string;
  description?: string;
  keywords?: string[];
  icon?: string;
  kind?: "mention" | "command";
  meta?: TMeta;
}

/** Configuration for a trigger character such as `@`, `/`, or `#`. */
export interface TriggerConfig {
  /** Trigger prefix character (e.g., `"@"`, `"/"`, `"#"`). */
  char: string;
  /** Token kind inserted on selection (defaults to `"command"` for `"/"`, else `"mention"`). */
  tokenKind?: "mention" | "command";
  /** Static list or sync/async search provider. */
  items:
    | TriggerItem[]
    | ((query: string, signal?: AbortSignal) => TriggerItem[] | Promise<TriggerItem[]>);
  /** Allow spaces inside the trigger query (default: `false`). */
  allowSpaces?: boolean;
  /** Minimum characters typed after `char` before matching (default: `0`). */
  minQueryLength?: number;
  /** Maximum number of items kept in popover results (default: `8`). */
  maxResults?: number;
  /** Insert a trailing space after selecting an item (default: `true`). */
  insertTrailingSpace?: boolean;
}

/** Active trigger match detected immediately before the cursor. */
export interface TriggerMatch {
  trigger: TriggerConfig;
  char: string;
  query: string;
  /** Display-text offset where the trigger character starts. */
  startOffset: number;
  /** Display-text offset at the end of the query (cursor position). */
  endOffset: number;
}

/** Structured payload emitted on prompt submission. */
export interface PromptSubmitPayload {
  /** Full serialized prompt text (collapsed pastes expanded, canonical token values). */
  text: string;
  /** Compact display text shown inside the input. */
  displayText: string;
  /** Immutable snapshot of all tokens at submission. */
  tokens: PromptToken[];
  /** Extracted mention tokens. */
  mentions: MentionToken[];
  /** Extracted command tokens. */
  commands: CommandToken[];
  /** Extracted paste tokens. */
  pastes: PasteToken[];
  /** Attached files/images. */
  attachments: PromptAttachment[];
}

/** Options for configuring `createPromptEngine` and `usePromptBox`. */
export interface PromptBoxOptions {
  /** Initial plain text value. */
  initialValue?: string;
  /** Initial structured tokens (takes precedence over `initialValue`). */
  initialTokens?: PromptToken[];
  /** Autocomplete trigger definitions (`@`, `/`, `#`, etc.). */
  triggers?: TriggerConfig[];
  /** Auto-collapse pastes with at least this many lines (default: `12`). */
  collapsePasteLines?: number;
  /** Auto-collapse pastes with at least this many characters (default: `800`). */
  collapsePasteChars?: number;
  /** Enable or disable Smart Paste-Collapse (default: `true`). */
  collapsePaste?: boolean;
  /** Maximum undo history snapshots (default: `100`). */
  maxUndoStack?: number;
  /** Maximum submitted prompt history entries (default: `50`). */
  maxHistory?: number;
  /** Initial submitted prompt history (oldest first, newest last). */
  initialHistory?: string[];
  /** Allow submitting when both text/tokens and attachments are empty (default: `false`). */
  allowEmptySubmit?: boolean;
  /** Submit on Enter without Shift when trigger popover is closed (default: `true`). */
  submitOnEnter?: boolean;
  /** Callback fired on prompt submission. */
  onSubmit?: (payload: PromptSubmitPayload) => void | Promise<void>;
  /** Callback fired when prompt text or tokens change. */
  onChange?: (text: string, tokens: PromptToken[]) => void;
  /** Callback fired when files are added via paste, drop, or `addAttachments`. */
  onFilesAdded?: (attachments: PromptAttachment[]) => void;
}

/** Immutable engine snapshot exposed to UI bindings via `useSyncExternalStore`. */
export interface PromptEngineState {
  tokens: PromptToken[];
  cursor: TokenCursor;
  displayText: string;
  serializedText: string;
  cursorOffset: number;
  isEmpty: boolean;
  activeTrigger: TriggerMatch | null;
  triggerItems: TriggerItem[];
  triggerLoading: boolean;
  activeItemIndex: number;
  attachments: PromptAttachment[];
  canUndo: boolean;
  canRedo: boolean;
  historyIndex: number;
}
