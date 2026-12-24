import type { FileAttachment, PromptAttachment } from "../types.js";
import { isEngineOwned, isFileAttachment, releaseRefusedPreviews } from "./paste.js";

/**
 * Decides when the `blob:` preview of an attachment may be revoked: never while the composer
 * (`kept`) or the payload of a submit that has not settled still uses the same URL.
 */
export class PreviewTracker {
  /** Attachments of async submits that have not settled (their previews may come back). */
  private readonly pendingSubmits = new Set<readonly PromptAttachment[]>();
  /** Removed from the composer while a pending submit's payload still used their preview URL */
  private deferred: FileAttachment[] = [];

  submitStarted(attachments: readonly PromptAttachment[]): void {
    this.pendingSubmits.add(attachments);
  }

  submitSettled(attachments: readonly PromptAttachment[]): void {
    this.pendingSubmits.delete(attachments);
  }

  /**
   * Revoke previews of attachments taken out of the composer. A URL that a pending submit's
   * payload still uses is released when that submit succeeds (`releaseDeferred`).
   */
  releaseRemoved(removed: readonly PromptAttachment[], kept: readonly PromptAttachment[]): void {
    const pending = this.pendingAttachments();
    releaseRefusedPreviews(removed, [...kept, ...pending]);
    if (pending.length > 0) this.deferred.push(...removed.filter(isFileAttachment));
  }

  /**
   * After a submit settled: finish what `releaseRemoved` deferred for it. With `revoke: false`
   * (the submit failed, or the app owns preview URLs) the payload's URLs are left to the app.
   */
  releaseDeferred(kept: readonly PromptAttachment[], revoke: boolean): void {
    if (this.deferred.length === 0) return;
    const pending = this.pendingAttachments();
    const settled: FileAttachment[] = [];
    const waiting: FileAttachment[] = [];
    for (const item of this.deferred) {
      const used = pending.some((p) => isFileAttachment(p) && p.previewUrl === item.previewUrl);
      (used ? waiting : settled).push(item);
    }
    this.deferred = waiting;
    if (revoke) releaseRefusedPreviews(settled, kept);
  }

  /**
   * Revoke previews of refused or sent attachments unless the URL is still used. When the app owns
   * preview URLs (`revokePreviewUrlsOnSubmit: false`) only previews that promptbox created
   * itself are revoked.
   */
  release(
    items: readonly PromptAttachment[],
    kept: readonly PromptAttachment[],
    appOwnsPreviews = false,
  ): void {
    releaseRefusedPreviews(
      items,
      [...kept, ...this.pendingAttachments()],
      (item) => !appOwnsPreviews || isEngineOwned(item),
    );
  }

  /** Attachments of every submit that has not settled yet. */
  private pendingAttachments(): PromptAttachment[] {
    return [...this.pendingSubmits].flat();
  }
}
