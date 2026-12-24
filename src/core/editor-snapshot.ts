import type { PasteAttachment, PromptAttachment, PromptToken, TokenCursor } from "../types.js";
import { isFileAttachment } from "./paste.js";
import { cloneTokens } from "./tokens.js";

/** What undo and redo restore. Files are not part of it: only pastes come back. */
export interface EditorSnapshot {
  tokens: PromptToken[];
  cursor: TokenCursor;
  pasteAttachments: PasteAttachment[];
  /** Ids of all attachments (files and pastes) in their original order. */
  attachmentOrder: string[];
}

/**
 * Merge the current file attachments with snapshot paste attachments while
 * preserving the original interleaved order recorded in the snapshot.
 */
export function mergeAttachmentsForSnapshot(
  current: readonly PromptAttachment[],
  snap: EditorSnapshot,
): PromptAttachment[] {
  const files = current.filter(isFileAttachment);
  const filesById = new Map(files.map((f) => [f.id, f]));
  const pastesById = new Map(snap.pasteAttachments.map((p) => [p.id, p]));
  const result: PromptAttachment[] = [];
  const used = new Set<string>();
  for (const id of snap.attachmentOrder) {
    if (used.has(id)) continue;
    const paste = pastesById.get(id);
    if (paste) {
      result.push({ ...paste });
      used.add(id);
      continue;
    }
    const file = filesById.get(id);
    if (file) {
      result.push(file);
      used.add(id);
    }
  }
  // Pastes missing from the order list (defensive) and files added after the snapshot.
  for (const paste of snap.pasteAttachments) {
    if (!used.has(paste.id)) {
      result.push({ ...paste });
      used.add(paste.id);
    }
  }
  for (const file of files) {
    if (!used.has(file.id)) {
      result.push(file);
      used.add(file.id);
    }
  }
  return result;
}

export function cloneEditorSnapshot(snap: EditorSnapshot): EditorSnapshot {
  return {
    tokens: cloneTokens(snap.tokens),
    cursor: { ...snap.cursor },
    pasteAttachments: snap.pasteAttachments.map((p) => ({ ...p })),
    attachmentOrder: [...snap.attachmentOrder],
  };
}
