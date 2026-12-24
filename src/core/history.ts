import type { PromptToken } from "../types.js";
import { cloneTokens, createTextToken, serializeTokens } from "./tokens.js";

export interface UndoStackSnapshot<TSnapshot> {
  past: TSnapshot[];
  future: TSnapshot[];
}

/** Clamp an undo capacity to an integer `>= 1` (`NaN`/non-finite fall back to `100`). */
function normalizeUndoSize(maxSize: number): number {
  return Number.isFinite(maxSize) ? Math.max(1, Math.floor(maxSize)) : 100;
}

/**
 * Bounded undo/redo snapshot stack. Stores full immutable token snapshots so
 * `Cmd/Ctrl+Z` restores deleted atomic chips and collapsed paste tokens cleanly.
 */
export class UndoStack<TSnapshot> {
  private past: TSnapshot[] = [];
  private future: TSnapshot[] = [];
  private maxSize: number;

  constructor(maxSize = 100) {
    this.maxSize = normalizeUndoSize(maxSize);
  }

  /** Record a pre-mutation snapshot and clear the redo stack. */
  push(snapshot: TSnapshot): void {
    this.past.push(snapshot);
    if (this.past.length > this.maxSize) {
      this.past.shift();
    }
    this.future = [];
  }

  /** Step backward to the previous snapshot while preserving `current` for redo. */
  undo(current: TSnapshot): TSnapshot | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    return prev;
  }

  /** Step forward to the next snapshot while preserving `current` for undo. */
  redo(current: TSnapshot): TSnapshot | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    return next;
  }

  /** Whether at least one undo step is available. */
  canUndo(): boolean {
    return this.past.length > 0;
  }

  /** Whether at least one redo step is available. */
  canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Update maximum snapshot capacity. */
  setMaxSize(maxSize: number): void {
    this.maxSize = normalizeUndoSize(maxSize);
    while (this.past.length > this.maxSize) {
      this.past.shift();
    }
  }

  /** Capture a shallow/clonable snapshot of undo & redo stacks for rollback recovery. */
  clone(cloneItem?: (item: TSnapshot) => TSnapshot): UndoStackSnapshot<TSnapshot> {
    return {
      past: cloneItem ? this.past.map(cloneItem) : [...this.past],
      future: cloneItem ? this.future.map(cloneItem) : [...this.future],
    };
  }

  /** Restore undo & redo stacks from a previously captured `UndoStackSnapshot`. */
  restore(snapshot: UndoStackSnapshot<TSnapshot>): void {
    this.past = [...snapshot.past];
    this.future = [...snapshot.future];
  }

  /** Clear both undo and redo stacks. */
  clear(): void {
    this.past = [];
    this.future = [];
  }
}

function toTokenList(input: string | readonly PromptToken[]): PromptToken[] {
  if (typeof input === "string") {
    return input.length > 0 ? [createTextToken(input)] : [];
  }
  return cloneTokens(input);
}

function areEntriesEqual(
  a: readonly PromptToken[] | undefined,
  b: readonly PromptToken[],
): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ta = a[i]!;
    const tb = b[i]!;
    if (ta.kind !== tb.kind) return false;
    if (serializeTokens([ta]) !== serializeTokens([tb])) return false;
  }
  return true;
}

export interface PromptHistoryStateSnapshot {
  entries: PromptToken[][];
  index: number;
  draft: PromptToken[];
}

/**
 * Terminal-style submitted prompt history with `ArrowUp`/`ArrowDown` navigation.
 * Stores deep-cloned `PromptToken[]` snapshots so collapsed paste tokens and
 * `@mention` / `/command` chips survive history navigation and draft recovery.
 */
export class PromptHistory {
  private entries: PromptToken[][] = [];
  private maxSize: number;
  private index = -1;
  private draft: PromptToken[] = [];

  constructor(
    maxSize = 50,
    initialEntries?: readonly (string | readonly PromptToken[])[],
  ) {
    this.maxSize = Number.isFinite(maxSize) ? Math.max(0, Math.floor(maxSize)) : 50;
    if (initialEntries) {
      for (const entry of initialEntries) {
        this.add(entry);
      }
    }
  }

  /**
   * Append a submitted prompt (`string` or `PromptToken[]`) and reset navigation state.
   * Returns `true` when an entry was added (`false`: empty, or same as the newest entry).
   */
  add(prompt: string | readonly PromptToken[]): boolean {
    if (this.maxSize <= 0) {
      this.resetNavigation();
      return false;
    }
    const tokens = toTokenList(prompt);
    if (serializeTokens(tokens).trim().length === 0) return false;

    const last = this.entries[this.entries.length - 1];
    const added = !areEntriesEqual(last, tokens);
    if (added) {
      this.entries.push(tokens);
      if (this.entries.length > this.maxSize) {
        this.entries.shift();
      }
    }
    this.resetNavigation();
    return added;
  }

  /** Remove the newest entry equal to `prompt` and reset navigation state. */
  remove(prompt: readonly PromptToken[]): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (areEntriesEqual(this.entries[i], prompt)) {
        this.entries.splice(i, 1);
        break;
      }
    }
    this.resetNavigation();
  }

  /**
   * Move backward (older) through history as structured `PromptToken[]`.
   * Saves a deep clone of `currentDraft` on the first step up so returning to the
   * bottom restores the exact unsent tokens (including mentions and collapsed pastes).
   */
  navigateUpTokens(currentDraft: readonly PromptToken[]): PromptToken[] | null {
    if (this.entries.length === 0) return null;
    if (this.index === -1) {
      this.draft = cloneTokens(currentDraft);
      this.index = this.entries.length - 1;
      return cloneTokens(this.entries[this.index]!);
    }
    if (this.index > 0) {
      this.index--;
      return cloneTokens(this.entries[this.index]!);
    }
    return null;
  }

  /**
   * Move forward (newer) through history as structured `PromptToken[]`,
   * restoring the saved unsent draft tokens when returning past the newest entry.
   */
  navigateDownTokens(): PromptToken[] | null {
    if (this.index === -1) return null;
    if (this.index < this.entries.length - 1) {
      this.index++;
      return cloneTokens(this.entries[this.index]!);
    }
    this.index = -1;
    const restored = cloneTokens(this.draft);
    this.draft = [];
    return restored;
  }

  /** String-convenience wrapper around `navigateUpTokens`. */
  navigateUp(currentDraft: string): string | null {
    const res = this.navigateUpTokens(toTokenList(currentDraft));
    return res === null ? null : serializeTokens(res);
  }

  /** String-convenience wrapper around `navigateDownTokens`. */
  navigateDown(): string | null {
    const res = this.navigateDownTokens();
    return res === null ? null : serializeTokens(res);
  }

  /** Reset active history navigation back to draft mode (`-1`). */
  resetNavigation(): void {
    this.index = -1;
    this.draft = [];
  }

  /** Current navigation index (`-1` when editing the live draft). */
  getIndex(): number {
    return this.index;
  }

  /** Read-only list of recorded serialized prompt strings (oldest to newest). */
  getEntries(): readonly string[] {
    return this.entries.map((entry) => serializeTokens(entry));
  }

  /** Deep-cloned list of structured `PromptToken[]` history entries (oldest to newest). */
  getTokenEntries(): PromptToken[][] {
    return this.entries.map((entry) => cloneTokens(entry));
  }

  /** Capture internal history state for rollback recovery. */
  cloneState(): PromptHistoryStateSnapshot {
    return {
      entries: this.entries.map((entry) => cloneTokens(entry)),
      index: this.index,
      draft: cloneTokens(this.draft),
    };
  }

  /** Restore internal history state from a captured snapshot. */
  restoreState(snapshot: PromptHistoryStateSnapshot): void {
    this.entries = snapshot.entries.map((entry) => cloneTokens(entry));
    this.index = snapshot.index;
    this.draft = cloneTokens(snapshot.draft);
  }

  /** Clear all recorded history entries and reset navigation state. */
  clear(): void {
    this.entries = [];
    this.resetNavigation();
  }

  /** Update maximum history capacity (`0` disables history recording). */
  setMaxSize(maxSize: number): void {
    this.maxSize = Number.isFinite(maxSize) ? Math.max(0, Math.floor(maxSize)) : 50;
    while (this.entries.length > this.maxSize) {
      this.entries.shift();
    }
    if (this.index >= this.entries.length) {
      this.resetNavigation();
    }
  }
}
