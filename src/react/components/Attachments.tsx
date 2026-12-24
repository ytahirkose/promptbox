import type { ForwardRefExoticComponent, HTMLAttributes, ReactNode, RefAttributes } from "react";
import { forwardRef, useCallback, useState } from "react";
import { isPasteAttachment } from "../../core/paste.js";
import { attachmentLabel } from "../../core/unicode.js";
import { sanitizeUrl } from "../../core/url.js";
import type { AtomicToken, PromptAttachment } from "../../types.js";
import { usePromptBoxContext } from "../context.js";
import { PromptBoxChip } from "./Chip.js";

export interface PromptBoxAttachmentsRenderProps {
  tokens: AtomicToken[];
  attachments: PromptAttachment[];
  removeToken: (id: string) => void;
  expandPaste: (id: string) => void;
  removeAttachment: (id: string) => void;
}

export interface PromptBoxAttachmentsProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Render non-text inline tokens (`mention`, `command`, `paste`) alongside tray items (default: `true`). */
  showTokens?: boolean;
  children?: ReactNode | ((props: PromptBoxAttachmentsRenderProps) => ReactNode);
}

export const PromptBoxAttachments: ForwardRefExoticComponent<
  PromptBoxAttachmentsProps & RefAttributes<HTMLDivElement>
> = forwardRef<HTMLDivElement, PromptBoxAttachmentsProps>(function PromptBoxAttachments(
  { showTokens = true, children, ...rest },
  ref,
) {
  const ctx = usePromptBoxContext();
  const [previewIds, setPreviewIds] = useState<Record<string, boolean>>({});
  const atomicTokens = ctx.state.tokens.filter((t): t is AtomicToken => t.kind !== "text");
  const { attachments } = ctx.state;

  const togglePreview = useCallback((id: string) => {
    setPreviewIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  if (typeof children === "function") {
    return (
      <div ref={ref} {...rest}>
        {children({
          tokens: atomicTokens,
          attachments,
          removeToken: ctx.removeToken,
          expandPaste: ctx.expandPaste,
          removeAttachment: ctx.removeAttachment,
        })}
      </div>
    );
  }

  const visibleTokens = showTokens ? atomicTokens : [];
  if (visibleTokens.length === 0 && attachments.length === 0 && !children) {
    return null;
  }

  return (
    <div ref={ref} {...rest}>
      {visibleTokens.map((token) => (
        <PromptBoxChip
          key={token.id}
          token={token}
          onRemove={ctx.removeToken}
          onExpand={token.kind === "paste" ? ctx.expandPaste : undefined}
        />
      ))}
      {attachments.map((att) => {
        if (isPasteAttachment(att)) {
          const isPreviewOpen = Boolean(previewIds[att.id]);
          return (
            <span key={att.id} data-token-kind="paste" data-paste-kind={att.pasteKind}>
              <span>{att.label}</span>
              <button
                type="button"
                aria-label={`Preview ${att.label}`}
                aria-expanded={isPreviewOpen}
                onClick={() => togglePreview(att.id)}
              >
                {isPreviewOpen ? "Hide" : "Preview"}
              </button>
              <button
                type="button"
                aria-label={`Expand ${att.label}`}
                onClick={() => ctx.expandPaste(att.id)}
              >
                Expand
              </button>
              <button
                type="button"
                aria-label={`Remove ${att.label}`}
                onClick={() => ctx.removeAttachment(att.id)}
              >
                ×
              </button>
              {isPreviewOpen ? <pre data-paste-preview="true">{att.content}</pre> : null}
            </span>
          );
        }

        const name = attachmentLabel(att.name);
        const safePreviewUrl = sanitizeUrl(att.previewUrl, {
          allowBlob: true,
          imageOnlyData: true,
          allowRelative: true,
        });
        return (
          <span key={att.id} data-token-kind="attachment">
            {safePreviewUrl ? (
              <img src={safePreviewUrl} alt={name} data-attachment-preview="true" />
            ) : null}
            <span>{name}</span>
            <button
              type="button"
              aria-label={`Remove ${name}`}
              onClick={() => ctx.removeAttachment(att.id)}
            >
              ×
            </button>
          </span>
        );
      })}
      {children}
    </div>
  );
});
