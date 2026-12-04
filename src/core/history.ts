/**
 * Bounded undo/redo snapshot stack. Stores full immutable token snapshots so
 * `Cmd/Ctrl+Z` restores deleted atomic chips and collapsed paste tokens cleanly.
 */
export class UndoStack<TSnapshot> {
  private past: TSnapshot[] = [];
  private future: TSnapshot[] = [];
  private maxSize: number;

  constructor(maxSize = 100) {
    this.maxSize = Math.max(1, maxSize);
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
    this.maxSize = Math.max(1, maxSize);
    while (this.past.length > this.maxSize) {
      this.past.shift();
    }
  }

  /** Clear both undo and redo stacks. */
  clear(): void {
    this.past = [];
    this.future = [];
  }
}

/**
 * Terminal-style submitted prompt history with `ArrowUp`/`ArrowDown` navigation
 * that preserves the user's unsent draft when returning to the bottom.
 */
export class PromptHistory {
  private entries: string[] = [];
  private maxSize: number;
  private index = -1;
  private draft = "";

  constructor(maxSize = 50, initialEntries?: readonly string[]) {
    this.maxSize = Math.max(1, maxSize);
    if (initialEntries) {
      for (const entry of initialEntries) {
        this.add(entry);
      }
    }
  }

  /** Append a submitted prompt to history and reset navigation state. */
  add(prompt: string): void {
    if (prompt.trim().length === 0) return;
    if (this.entries[this.entries.length - 1] !== prompt) {
      this.entries.push(prompt);
      if (this.entries.length > this.maxSize) {
        this.entries.shift();
      }
    }
    this.resetNavigation();
  }

  /**
   * Move backward (older) through history. On the first step up, saves
   * `currentDraft` so pressing `ArrowDown` back to the bottom restores it.
   */
  navigateUp(currentDraft: string): string | null {
    if (this.entries.length === 0) return null;
    if (this.index === -1) {
      this.draft = currentDraft;
      this.index = this.entries.length - 1;
      return this.entries[this.index]!;
    }
    if (this.index > 0) {
      this.index--;
      return this.entries[this.index]!;
    }
    return null;
  }

  /**
   * Move forward (newer) through history, restoring the saved unsent draft
   * once moving past the most recent history item.
   */
  navigateDown(): string | null {
    if (this.index === -1) return null;
    if (this.index < this.entries.length - 1) {
      this.index++;
      return this.entries[this.index]!;
    }
    this.index = -1;
    const restored = this.draft;
    this.draft = "";
    return restored;
  }

  /** Reset active history navigation back to draft mode (`-1`). */
  resetNavigation(): void {
    this.index = -1;
    this.draft = "";
  }

  /** Current navigation index (`-1` when editing the live draft). */
  getIndex(): number {
    return this.index;
  }

  /** Read-only list of recorded prompt strings (oldest to newest). */
  getEntries(): readonly string[] {
    return this.entries;
  }

  /** Update maximum history capacity. */
  setMaxSize(maxSize: number): void {
    this.maxSize = Math.max(1, maxSize);
    while (this.entries.length > this.maxSize) {
      this.entries.shift();
    }
    if (this.index >= this.entries.length) {
      this.resetNavigation();
    }
  }
}
