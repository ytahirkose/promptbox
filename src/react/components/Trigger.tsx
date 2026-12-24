import type { ButtonHTMLAttributes, ForwardRefExoticComponent, RefAttributes } from "react";
import { forwardRef } from "react";
import { usePromptBoxContext } from "../context.js";

export interface PromptBoxTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Trigger character inserted when clicked (default: `"@"`). */
  char?: string;
}

export const PromptBoxTrigger: ForwardRefExoticComponent<
  PromptBoxTriggerProps & RefAttributes<HTMLButtonElement>
> = forwardRef<HTMLButtonElement, PromptBoxTriggerProps>(function PromptBoxTrigger(
  { char = "@", onClick, disabled, children, ...rest },
  ref,
) {
  const ctx = usePromptBoxContext();
  const isActive = ctx.state.activeTrigger?.char === char;
  const isDisabled = disabled ?? (ctx.state.disabled || ctx.state.readOnly);

  return (
    <button
      ref={ref}
      type="button"
      disabled={isDisabled}
      data-promptbox-trigger="true"
      data-active={isActive ? "true" : "false"}
      aria-pressed={isActive}
      onClick={(e) => {
        if (!isDisabled) {
          ctx.openTrigger(char);
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {children ?? char}
    </button>
  );
});
