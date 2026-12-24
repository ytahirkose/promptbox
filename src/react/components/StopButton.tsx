import type { ButtonHTMLAttributes, ForwardRefExoticComponent, RefAttributes } from "react";
import { forwardRef } from "react";
import { usePromptBoxContext } from "../context.js";

export interface PromptBoxStopButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Hide the button completely (render `null`) when `isStreaming` is `false` (default: `false`). */
  hideWhenIdle?: boolean;
}

/** Accessible stop control invoking `onStop` while `isStreaming` is `true`. */
export const PromptBoxStopButton: ForwardRefExoticComponent<
  PromptBoxStopButtonProps & RefAttributes<HTMLButtonElement>
> = forwardRef<HTMLButtonElement, PromptBoxStopButtonProps>(function PromptBoxStopButton(
  { hideWhenIdle = false, disabled, onClick, children, "aria-label": ariaLabel, ...rest },
  ref,
) {
  const ctx = usePromptBoxContext();
  const isStreaming = ctx.state.isStreaming;
  if (hideWhenIdle && !isStreaming) {
    return null;
  }
  const isDisabled = disabled ?? (!isStreaming || ctx.state.disabled);

  return (
    <button
      ref={ref}
      type="button"
      aria-label={ariaLabel ?? "Stop generating"}
      disabled={isDisabled}
      data-promptbox-stop="true"
      data-streaming={isStreaming ? "true" : "false"}
      onClick={(e) => {
        if (!isDisabled) {
          ctx.stop();
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {children ?? "Stop"}
    </button>
  );
});
