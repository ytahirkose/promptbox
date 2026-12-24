import type {
  ButtonHTMLAttributes,
  ForwardRefExoticComponent,
  ReactNode,
  RefAttributes,
} from "react";
import { forwardRef } from "react";
import { usePromptBoxContext } from "../context.js";

export interface PromptBoxSubmitButtonRenderProps {
  /** `"streaming"` while `isStreaming`, `"submitting"` while an async `onSubmit` is pending, else `"ready"`. */
  status: "ready" | "submitting" | "streaming";
  /** Whether a click would submit (mirrors `state.canSubmit`). */
  canSubmit: boolean;
  /** Whether a click would call `onStop` instead of submitting. */
  isStopAction: boolean;
}

export interface PromptBoxSubmitButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /**
   * While `isStreaming` is `true` and an `onStop` handler is configured, turn the
   * button into a stop control (default: `true`), like ChatGPT/Claude send buttons.
   */
  stopWhenStreaming?: boolean;
  /**
   * Move focus back to the prompt `<textarea>` after a click submits or stops
   * (default: `true`), so users can keep typing. Pass `false` to keep focus on the button.
   */
  refocusInput?: boolean;
  children?: ReactNode | ((props: PromptBoxSubmitButtonRenderProps) => ReactNode);
}

/**
 * Accessible send button: submits the prompt, is disabled while nothing can be
 * sent (`state.canSubmit`), and (by default) switches to a stop control while a
 * response is streaming. Exposes `data-status="ready|submitting|streaming"` and
 * `data-action="submit|stop"` for styling.
 */
export const PromptBoxSubmitButton: ForwardRefExoticComponent<
  PromptBoxSubmitButtonProps & RefAttributes<HTMLButtonElement>
> = forwardRef<HTMLButtonElement, PromptBoxSubmitButtonProps>(function PromptBoxSubmitButton(
  {
    stopWhenStreaming = true,
    refocusInput = true,
    disabled,
    onClick,
    children,
    "aria-label": ariaLabel,
    ...rest
  },
  ref,
) {
  const ctx = usePromptBoxContext();
  const { isStreaming, isSubmitting, canSubmit } = ctx.state;
  const status: PromptBoxSubmitButtonRenderProps["status"] = isStreaming
    ? "streaming"
    : isSubmitting
      ? "submitting"
      : "ready";
  const isStopAction = stopWhenStreaming && ctx.state.canStop;
  const isDisabled = disabled ?? (isStopAction ? ctx.state.disabled : !canSubmit);

  return (
    <button
      ref={ref}
      type="button"
      aria-label={ariaLabel ?? (isStopAction ? "Stop generating" : "Send message")}
      disabled={isDisabled}
      data-promptbox-submit="true"
      data-status={status}
      data-action={isStopAction ? "stop" : "submit"}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || isDisabled) return;
        if (isStopAction) {
          ctx.stop();
        } else {
          ctx.submit();
        }
        if (refocusInput) ctx.focus();
      }}
      {...rest}
    >
      {typeof children === "function"
        ? children({ status, canSubmit, isStopAction })
        : (children ?? (isStopAction ? "Stop" : "Send"))}
    </button>
  );
});
