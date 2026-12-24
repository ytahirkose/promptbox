/** Discriminated token kinds supported in a PromptBox linear token stream. */
export type TokenKind = "text" | "mention" | "command" | "paste";

/** Classification label assigned by Smart Paste-Collapse. */
export type PasteKind = "JSON" | "Code" | "Log" | "Pasted text";

/** How large collapsed pastes are stored and rendered (`"tray"` default or `"inline"`). */
export type PasteMode = "tray" | "inline";

/** Behaviour of pastes that carry both files and text (see `PromptBoxOptions.pasteFilesWithText`). */
export type PasteFilesWithTextMode = "both" | "prefer-text";

/** Keyboard submit behaviour (see `PromptBoxOptions.submitMode`). */
export type SubmitMode = "enter" | "mod-enter" | "none";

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
  /** Optional structured preview/payload metadata associated with the token. */
  data?: Record<string, unknown>;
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
  /** Optional structured preview/payload metadata associated with the token. */
  data?: Record<string, unknown>;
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
  /** Optional structured preview/payload metadata associated with the paste token. */
  data?: Record<string, unknown>;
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
export interface FileAttachment {
  id: string;
  kind?: "file";
  name: string;
  type: string;
  size: number;
  /** Underlying browser `File`, when the attachment came from paste, drop, or a file picker. */
  file?: File;
  /** Browser-local preview URL (usually a `blob:` URL created for images). */
  previewUrl?: string;
  /**
   * Inline `data:` URL of the file contents. Filled by `readAttachmentsAsDataUrls()`
   * so serializers can send the bytes to remote LLM APIs (which cannot fetch `blob:` URLs).
   */
  dataUrl?: string;
  /** Arbitrary user metadata (a string `meta.url` is used by serializers as a fallback URL). */
  meta?: Record<string, unknown>;
}

/** Collapsed multi-line paste stored in the attachment tray (`pasteMode: "tray"`). */
export interface PasteAttachment {
  id: string;
  kind: "paste";
  /** Compact chip label (e.g., `"JSON · 42 lines"`). */
  label: string;
  /** Number of lines in the pasted content. */
  lineCount: number;
  /** Character count of the pasted content. */
  charCount: number;
  /** Auto-detected paste category. */
  pasteKind: PasteKind;
  /** Full original pasted text. */
  content: string;
}

/** Union of file/image attachments and tray-collapsed paste attachments. */
export type PromptAttachment = FileAttachment | PasteAttachment;

/** Rejection reason when an added file fails validation constraints. */
export type FileRejectionReason = "maxFiles" | "maxFileSize" | "accept";

/** Metadata describing a rejected file attachment. */
export interface RejectedFile {
  file: FileAttachment;
  reason: FileRejectionReason;
  message: string;
}

/** Autocomplete suggestion item returned by a trigger provider. */
export interface TriggerItem<
  TMeta extends Record<string, unknown> = Record<string, unknown>,
> {
  id: string;
  label: string;
  value: string;
  description?: string;
  keywords?: string[];
  icon?: string;
  kind?: "mention" | "command";
  meta?: TMeta;
  data?: Record<string, unknown>;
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

/** Caret coordinates relative to a `<textarea>` and viewport. */
export interface CaretCoordinates {
  /** Offset in px relative to the textarea top edge (accounting for `scrollTop`). */
  top: number;
  /** Offset in px relative to the textarea left edge (accounting for `scrollLeft`). */
  left: number;
  /** Computed line height in px at the caret. */
  height: number;
  /** Viewport-relative top coordinate in px (for `portal` positioning). */
  viewportTop: number;
  /** Viewport-relative left coordinate in px (for `portal` positioning). */
  viewportLeft: number;
}

/** Bounding box rect for positioning `<PromptBox.TokenPreview>` cards. */
export interface TokenPreviewRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
}

/** Active inspected token state stored by `usePromptBox`. */
export interface ActivePreviewToken {
  token: AtomicToken;
  rect: TokenPreviewRect;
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
  /** Extracted paste tokens (including tray pastes normalized to `PasteToken`). */
  pastes: PasteToken[];
  /** Attached files/images and tray paste attachments. */
  attachments: PromptAttachment[];
}

/** Details passed to `onSubmitError` when a submission fails or is cancelled. */
export interface PromptSubmitFailure {
  /** `"error"` when `onSubmit` threw/rejected, `"cancelled"` when it returned/resolved `false`. */
  reason: "error" | "cancelled";
  /** The thrown value or rejection reason (`undefined` for `"cancelled"`). */
  error: unknown;
  /** The payload that failed to submit (useful to retry or re-populate the composer). */
  payload: PromptSubmitPayload;
  /**
   * Whether the pre-submit tokens/attachments were restored into the composer.
   * `false` when `clearOnSubmit` is `false`/`"always"`, or when the user already
   * typed new input while an async submit was pending (that input is kept).
   */
  restored: boolean;
}

/** Options for configuring `createPromptEngine` and `usePromptBox`. */
export interface PromptBoxOptions {
  /** Controlled serialized prompt value. */
  value?: string;
  /** Uncontrolled initial plain text value (alias for `initialValue`). */
  defaultValue?: string;
  /** Initial plain text value. */
  initialValue?: string;
  /** Initial structured tokens (takes precedence over `initialValue` / `defaultValue`). */
  initialTokens?: PromptToken[];
  /** Autocomplete trigger definitions (`@`, `/`, `#`, etc.). */
  triggers?: TriggerConfig[];
  /** How collapsed large pastes are stored (`"tray"` default or `"inline"`). */
  pasteMode?: PasteMode;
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
  /**
   * Maximum sent-prompt recall history entries (alias taking precedence over
   * `maxHistory`; default: `50`). Set to `0` to disable sent-prompt history.
   */
  maxSentHistory?: number;
  /** Initial submitted prompt history (oldest first, newest last). */
  initialHistory?: readonly (string | PromptToken[])[];
  /** Allow submitting when both text/tokens and attachments are empty (default: `false`). */
  allowEmptySubmit?: boolean;
  /** Submit on Enter without Shift when trigger popover is closed (default: `true`). */
  submitOnEnter?: boolean;
  /**
   * Keyboard submit behaviour of `<PromptBox.Input>` / `getInputProps()`:
   * - `"enter"`: `Enter` submits, `Shift+Enter` inserts a newline (`Cmd/Ctrl+Enter` also submits).
   * - `"mod-enter"`: `Enter` inserts a newline, `Cmd/Ctrl+Enter` submits (multi-line / chat-with-code UIs).
   * - `"none"`: no keyboard submit (use `submit()` or `<PromptBox.SubmitButton>`).
   *
   * Takes precedence over `submitOnEnter`. Default: `"enter"`, or `"none"` when `submitOnEnter` is `false`.
   */
  submitMode?: SubmitMode;
  /**
   * On touch / coarse-pointer devices (`matchMedia("(pointer: coarse)")`), make plain
   * `Enter` insert a newline even when `submitMode` is `"enter"`; users send with
   * `<PromptBox.SubmitButton>` (or `Cmd/Ctrl+Enter` on a hardware keyboard).
   * Default: `false`.
   */
  newlineOnTouchEnter?: boolean;
  /**
   * What to do when a paste carries both files and text (default: `"both"`).
   * Office apps and spreadsheets (Excel, Google Sheets, Word, Numbers) put the
   * copied cells/paragraphs on the clipboard as `text/plain` + `text/html` **and**
   * as a rendered image. `"prefer-text"` drops the files in that case (non-empty
   * `text/plain` and a `text/html` flavour present) and inserts only the text.
   */
  pasteFilesWithText?: PasteFilesWithTextMode;
  /**
   * Infer a MIME type from the file extension when the browser reports an empty
   * `File.type` (common for `.md`, `.csv`, `.json` on some platforms), so `accept`
   * matching and `readAttachmentsAsDataUrls` treat them correctly (default: `true`).
   */
  inferMimeType?: boolean;
  /** Clear composer on submit (default: `true`, restoring on error/`false`; `"always"` skips rollback). */
  clearOnSubmit?: boolean | "always";
  /** Allow concurrent submissions while an async `onSubmit` promise is pending (default: `false`). */
  allowConcurrentSubmit?: boolean;
  /**
   * Whether an AI response is currently streaming (default: `false`).
   * While `true`, `submit()` and `Enter` are guarded against accidental double
   * submits (unless `allowConcurrentSubmit` is `true`), `Escape` triggers `onStop`
   * when no popover or preview is open, and `<PromptBox.StopButton />` is active.
   */
  isStreaming?: boolean;
  /** Callback invoked when stopping an active stream via `stop()`, `<PromptBox.StopButton />`, or `Escape`. */
  onStop?: () => void;
  /** Disable all editing, attachments, triggers, and submission (default: `false`). */
  disabled?: boolean;
  /** Render the composer in read-only mode (default: `false`). */
  readOnly?: boolean;
  /** Maximum number of file attachments allowed (does not count tray pastes). */
  maxFiles?: number;
  /** Maximum size in bytes per file attachment. */
  maxFileSize?: number;
  /** Accepted MIME types or extensions (e.g., `"image/*,.pdf"` or `["image/png"]`). */
  accept?: string | string[];
  /**
   * Callback fired on prompt submission.
   * Returning `false` (or a rejected/false-resolving Promise) or throwing restores
   * the pre-submit tokens, attachments, and undo stack unless `clearOnSubmit === "always"`
   * or the user already edited the composer while an async submit was pending.
   */
  onSubmit?: (payload: PromptSubmitPayload) => unknown;
  /**
   * Callback fired when `onSubmit` throws, rejects, or returns/resolves `false`.
   * When omitted, thrown/rejected errors are logged with `console.error`
   * (they are never rethrown from `submit()`).
   */
  onSubmitError?: (failure: PromptSubmitFailure) => void;
  /**
   * Revoke `blob:` attachment preview URLs once a cleared submission settles
   * successfully (default: `true`). Set `false` if you keep rendering
   * `payload.attachments[i].previewUrl` after submit (you then own revocation):
   * the engine then also leaves previews of attachments it rejects or refuses alone,
   * except URLs promptbox created itself (`addFiles`, React paste/drop) and never handed
   * to the app, which are always released when refused.
   */
  revokePreviewUrlsOnSubmit?: boolean;
  /** Callback fired when prompt text or tokens change. */
  onChange?: (text: string, tokens: PromptToken[]) => void;
  /** Callback fired when accepted files are added via paste, drop, `addFiles` / `<PromptBox.AttachButton>`, or `addAttachments`. */
  onFilesAdded?: (attachments: FileAttachment[]) => void;
  /** Callback fired when one or more files fail `accept`, `maxFileSize`, or `maxFiles`. */
  onFileRejected?: (rejected: RejectedFile[]) => void;
}

/** Immutable engine snapshot exposed to UI bindings via `useSyncExternalStore`. */
export interface PromptEngineState {
  tokens: PromptToken[];
  cursor: TokenCursor;
  displayText: string;
  serializedText: string;
  cursorOffset: number;
  isEmpty: boolean;
  isSubmitting: boolean;
  isStreaming: boolean;
  /**
   * Whether the UI may submit right now (drives `<PromptBox.SubmitButton>`): not
   * `disabled` or `readOnly`, not blocked by a pending submit or `isStreaming`
   * (unless `allowConcurrentSubmit`), and non-empty text or attachments (unless
   * `allowEmptySubmit`). `readOnly` only blocks UI submission; a programmatic
   * `engine.submit()` still sends in read-only mode.
   */
  canSubmit: boolean;
  /** `true` while `isStreaming` and an `onStop` handler is configured (`stop()` would act). */
  canStop: boolean;
  disabled: boolean;
  readOnly: boolean;
  activeTrigger: TriggerMatch | null;
  triggerItems: TriggerItem[];
  triggerLoading: boolean;
  activeItemIndex: number;
  attachments: PromptAttachment[];
  canUndo: boolean;
  canRedo: boolean;
  historyIndex: number;
}
