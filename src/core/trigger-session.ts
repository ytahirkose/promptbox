import type {
  PromptToken,
  TokenCursor,
  TriggerConfig,
  TriggerItem,
  TriggerMatch,
} from "../types.js";
import { isPromiseLike } from "./promise.js";
import { getTokenSpans } from "./tokens.js";
import { detectActiveTrigger, fuzzyFilterItems } from "./triggers.js";

/**
 * Find the trigger being typed at the cursor. Only the text token before the cursor counts:
 * a chip in front of it is no word boundary.
 */
function detectTriggerAtCursor(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
  triggers: readonly TriggerConfig[],
): TriggerMatch | null {
  if (triggers.length === 0 || tokens.length === 0) return null;

  const { tokenIndex, offset } = cursor;
  let activeTextTokenIdx = -1;
  let localOffset = 0;

  if (tokenIndex < tokens.length) {
    const tok = tokens[tokenIndex]!;
    if (tok.kind === "text" && offset > 0) {
      activeTextTokenIdx = tokenIndex;
      localOffset = Math.min(offset, tok.text.length);
    } else if (offset === 0 && tokenIndex > 0) {
      const prev = tokens[tokenIndex - 1]!;
      if (prev.kind === "text") {
        activeTextTokenIdx = tokenIndex - 1;
        localOffset = prev.text.length;
      }
    }
  } else {
    const last = tokens[tokens.length - 1];
    if (last && last.kind === "text") {
      activeTextTokenIdx = tokens.length - 1;
      localOffset = last.text.length;
    }
  }

  if (activeTextTokenIdx === -1 || localOffset === 0) {
    return null;
  }

  const spans = getTokenSpans(tokens);
  const span = spans[activeTextTokenIdx];
  if (span?.token.kind !== "text") return null;

  const localBefore = span.token.text.slice(0, localOffset);
  const hasPrefixSentinel = activeTextTokenIdx > 0;
  const probe = hasPrefixSentinel ? `\u0000${localBefore}` : localBefore;
  const rawMatch = detectActiveTrigger(probe, triggers);
  if (!rawMatch) return null;

  const shift = span.start - (hasPrefixSentinel ? 1 : 0);
  return {
    ...rawMatch,
    startOffset: rawMatch.startOffset + shift,
    endOffset: rawMatch.endOffset + shift,
  };
}

/**
 * The trigger popover: which trigger is being typed, its results, the highlighted one, and the
 * async search behind them. A newer search aborts the older one, whose late results are ignored.
 */
export class TriggerSession {
  match: TriggerMatch | null = null;
  items: TriggerItem[] = [];
  loading = false;
  activeIndex = 0;

  /** Dismissed by the user: stays closed until the query or its position changes. */
  private suppressedKey: string | null = null;
  private searchSeq = 0;
  private abortController: AbortController | null = null;
  private interrupted = false;
  private readonly onResults: () => void;

  /** `onResults` is called when an async search settles, after the fields were updated. */
  constructor(onResults: () => void) {
    this.onResults = onResults;
  }

  /** Re-detect the trigger at the cursor and search when it is new (or on `forceRefresh`). */
  evaluate(
    tokens: readonly PromptToken[],
    cursor: TokenCursor,
    triggers: readonly TriggerConfig[],
    forceRefresh: boolean,
  ): void {
    const match = detectTriggerAtCursor(tokens, cursor, triggers);

    if (!match) {
      this.suppressedKey = null;
      this.abortSearch();
      this.close();
      return;
    }

    const key = `${match.startOffset}:${match.query}`;
    if (this.suppressedKey === key) {
      this.close();
      return;
    }
    this.suppressedKey = null;

    if (
      !forceRefresh &&
      this.match &&
      this.match.char === match.char &&
      this.match.query === match.query &&
      this.match.startOffset === match.startOffset
    ) {
      this.match = match;
      return;
    }

    this.match = match;
    this.activeIndex = 0;
    const maxResults = Math.max(0, match.trigger.maxResults ?? 8);

    if (Array.isArray(match.trigger.items)) {
      this.abortSearch();
      this.items = fuzzyFilterItems(match.trigger.items, match.query, maxResults);
      this.loading = false;
      return;
    }

    this.abortSearch();
    const seq = this.searchSeq;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.abortController = controller;

    try {
      const result = match.trigger.items(match.query, controller?.signal);
      if (isPromiseLike(result)) {
        this.loading = true;
        result.then(
          (items) => {
            if (seq !== this.searchSeq) return;
            this.abortController = null;
            this.items = Array.isArray(items) ? items.slice(0, maxResults) : [];
            this.loading = false;
            this.activeIndex = 0;
            this.onResults();
          },
          () => {
            if (seq !== this.searchSeq) return;
            this.abortController = null;
            this.items = [];
            this.loading = false;
            this.onResults();
          },
        );
      } else {
        this.abortController = null;
        this.items = Array.isArray(result) ? result.slice(0, maxResults) : [];
        this.loading = false;
      }
    } catch {
      this.abortController = null;
      this.items = [];
      this.loading = false;
    }
  }

  /** Keep the match's config reference fresh without searching again. */
  refreshConfig(triggers: readonly TriggerConfig[]): void {
    const current = this.match;
    const trigger = current && triggers.find((t) => t.char === current.char);
    if (trigger) this.match = { ...current, trigger };
  }

  /** Close the popover until the user moves or edits. Returns `false` when it was not open. */
  dismiss(): boolean {
    if (!this.match) return false;
    this.suppressedKey = `${this.match.startOffset}:${this.match.query}`;
    this.abortSearch();
    this.close();
    return true;
  }

  /** Forget a dismissal, so the same query may open the popover again. */
  allowReopen(): void {
    this.suppressedKey = null;
  }

  /** Abort a running search; `takeInterrupted` then tells whether to start it again. */
  suspend(): void {
    this.interrupted = Boolean(this.match && this.loading);
    this.abortSearch();
    this.loading = false;
  }

  /** Whether `suspend` cut off a search that is still wanted (cleared by the call). */
  takeInterrupted(): boolean {
    const interrupted = this.interrupted;
    this.interrupted = false;
    return interrupted && this.match !== null;
  }

  private close(): void {
    this.match = null;
    this.items = [];
    this.loading = false;
    this.activeIndex = 0;
  }

  private abortSearch(): void {
    this.searchSeq++;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }
}
