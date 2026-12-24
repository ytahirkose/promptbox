import type {
  ButtonHTMLAttributes,
  ForwardRefExoticComponent,
  InputHTMLAttributes,
  RefAttributes,
} from "react";
import { forwardRef, useRef } from "react";
import { usePromptBoxContext } from "../context.js";

export interface PromptBoxAttachButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accepted file types for the picker (default: the composer's `accept` option). */
  accept?: string;
  /** Allow selecting several files (default: `true`, or `false` when `maxFiles === 1`). */
  multiple?: boolean;
  /** Extra props for the hidden `<input type="file">` (e.g. `capture`). */
  inputProps?: Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "type" | "accept" | "multiple" | "onChange"
  >;
}

/**
 * Button that opens the native file picker and adds the chosen files through
 * `addFiles()` (validated against `accept`, `maxFileSize`, `maxFiles`). Renders a
 * hidden (`display: none`) `<input type="file">` next to the button.
 */
export const PromptBoxAttachButton: ForwardRefExoticComponent<
  PromptBoxAttachButtonProps & RefAttributes<HTMLButtonElement>
> = forwardRef<HTMLButtonElement, PromptBoxAttachButtonProps>(function PromptBoxAttachButton(
  { accept, multiple, inputProps, disabled, onClick, children, "aria-label": ariaLabel, ...rest },
  ref,
) {
  const ctx = usePromptBoxContext();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Render-time options: `engine.getOptions()` is only synced after render.
  const options = ctx.options;
  const optionAccept = Array.isArray(options.accept) ? options.accept.join(",") : options.accept;
  const resolvedAccept = accept ?? optionAccept;
  const resolvedMultiple = multiple ?? options.maxFiles !== 1;
  const isDisabled = disabled ?? (ctx.state.disabled || ctx.state.readOnly);

  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={ariaLabel ?? "Attach files"}
        disabled={isDisabled}
        data-promptbox-attach="true"
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented || isDisabled) return;
          fileInputRef.current?.click();
        }}
        {...rest}
      >
        {children ?? "Attach"}
      </button>
      <input
        tabIndex={-1}
        aria-hidden="true"
        {...inputProps}
        ref={fileInputRef}
        type="file"
        accept={resolvedAccept || undefined}
        multiple={resolvedMultiple}
        disabled={isDisabled}
        data-promptbox-file-input="true"
        style={{ display: "none", ...inputProps?.style }}
        onChange={(e) => {
          const input = e.currentTarget;
          ctx.addFiles(input.files ? Array.from(input.files) : []);
          // Allow re-selecting the same file later.
          input.value = "";
          ctx.focus();
        }}
      />
    </>
  );
});
