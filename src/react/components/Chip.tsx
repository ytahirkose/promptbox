import type { ForwardRefExoticComponent, HTMLAttributes, RefAttributes } from "react";
import { forwardRef } from "react";
import { getTokenDisplayText } from "../../core/tokens.js";
import type { AtomicToken } from "../../types.js";

export interface PromptBoxChipProps extends HTMLAttributes<HTMLSpanElement> {
  token: AtomicToken;
  onRemove?: (tokenId: string) => void;
  onExpand?: (tokenId: string) => void;
}

export const PromptBoxChip: ForwardRefExoticComponent<
  PromptBoxChipProps & RefAttributes<HTMLSpanElement>
> = forwardRef<HTMLSpanElement, PromptBoxChipProps>(function PromptBoxChip(
  { token, onRemove, onExpand, children, ...rest },
  ref,
) {
  const label = getTokenDisplayText(token);
  return (
    <span ref={ref} data-token-kind={token.kind} {...rest}>
      {children ?? (
        <>
          <span>{label}</span>
          {token.kind === "paste" && onExpand ? (
            <button
              type="button"
              aria-label={`Expand ${token.label}`}
              onClick={() => onExpand(token.id)}
            >
              Expand
            </button>
          ) : null}
          {onRemove ? (
            <button type="button" aria-label={`Remove ${label}`} onClick={() => onRemove(token.id)}>
              ×
            </button>
          ) : null}
        </>
      )}
    </span>
  );
});
