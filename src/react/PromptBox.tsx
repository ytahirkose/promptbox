import type { ForwardRefExoticComponent, HTMLAttributes, ReactNode, RefAttributes } from "react";
import { forwardRef } from "react";
import {
  PromptBoxAttachButton,
  type PromptBoxAttachButtonProps,
} from "./components/AttachButton.js";
import { PromptBoxAttachments, type PromptBoxAttachmentsProps } from "./components/Attachments.js";
import { PromptBoxChip, type PromptBoxChipProps } from "./components/Chip.js";
import {
  PromptBoxHighlightOverlay,
  type PromptBoxHighlightOverlayProps,
} from "./components/HighlightOverlay.js";
import { PromptBoxInput, type PromptBoxInputProps } from "./components/Input.js";
import { PromptBoxPopover, type PromptBoxPopoverProps } from "./components/Popover.js";
import { PromptBoxStopButton, type PromptBoxStopButtonProps } from "./components/StopButton.js";
import {
  PromptBoxSubmitButton,
  type PromptBoxSubmitButtonProps,
} from "./components/SubmitButton.js";
import {
  PromptBoxTokenPreview,
  type PromptBoxTokenPreviewProps,
} from "./components/TokenPreview.js";
import { PromptBoxTrigger, type PromptBoxTriggerProps } from "./components/Trigger.js";
import { PromptBoxVoiceButton, type PromptBoxVoiceButtonProps } from "./components/VoiceButton.js";
import { PromptBoxContext } from "./context.js";
import type { UsePromptBoxOptions, UsePromptBoxReturn } from "./usePromptBox.js";
import { usePromptBox } from "./usePromptBox.js";

export interface PromptBoxProps
  extends UsePromptBoxOptions,
    Omit<HTMLAttributes<HTMLDivElement>, "children" | "onChange" | "onSubmit" | "defaultValue"> {
  children?: ReactNode | ((ctx: UsePromptBoxReturn) => ReactNode);
}

const PromptBoxRoot: ForwardRefExoticComponent<PromptBoxProps & RefAttributes<HTMLDivElement>> =
  forwardRef<HTMLDivElement, PromptBoxProps>(function PromptBoxRoot(props, ref) {
    const {
      children,
      engine,
      value,
      defaultValue,
      initialValue,
      initialTokens,
      triggers,
      pasteMode,
      collapsePasteLines,
      collapsePasteChars,
      collapsePaste,
      maxUndoStack,
      maxHistory,
      maxSentHistory,
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      submitMode,
      newlineOnTouchEnter,
      pasteFilesWithText,
      inferMimeType,
      clearOnSubmit,
      allowConcurrentSubmit,
      isStreaming,
      onStop,
      disabled,
      readOnly,
      maxFiles,
      maxFileSize,
      accept,
      onSubmit,
      onSubmitError,
      revokePreviewUrlsOnSubmit,
      onChange,
      onFilesAdded,
      onFileRejected,
      onTokenClick,
      onTokenHover,
      ...divProps
    } = props;

    const ctx = usePromptBox({
      engine,
      value,
      defaultValue,
      initialValue,
      initialTokens,
      triggers,
      pasteMode,
      collapsePasteLines,
      collapsePasteChars,
      collapsePaste,
      maxUndoStack,
      maxHistory,
      maxSentHistory,
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      submitMode,
      newlineOnTouchEnter,
      pasteFilesWithText,
      inferMimeType,
      clearOnSubmit,
      allowConcurrentSubmit,
      isStreaming,
      onStop,
      disabled,
      readOnly,
      maxFiles,
      maxFileSize,
      accept,
      onSubmit,
      onSubmitError,
      revokePreviewUrlsOnSubmit,
      onChange,
      onFilesAdded,
      onFileRejected,
      onTokenClick,
      onTokenHover,
    });

    const content = typeof children === "function" ? children(ctx) : children;

    return (
      <PromptBoxContext.Provider value={ctx}>
        <div ref={ref} {...ctx.getRootProps(divProps)}>
          {content}
        </div>
      </PromptBoxContext.Provider>
    );
  });

/** `<PromptBox>` with its parts as static members. */
export interface PromptBoxComponent
  extends ForwardRefExoticComponent<PromptBoxProps & RefAttributes<HTMLDivElement>> {
  Input: ForwardRefExoticComponent<PromptBoxInputProps & RefAttributes<HTMLTextAreaElement>>;
  HighlightOverlay: ForwardRefExoticComponent<
    PromptBoxHighlightOverlayProps & RefAttributes<HTMLDivElement>
  >;
  Trigger: ForwardRefExoticComponent<PromptBoxTriggerProps & RefAttributes<HTMLButtonElement>>;
  Popover: ForwardRefExoticComponent<PromptBoxPopoverProps & RefAttributes<HTMLDivElement>>;
  Attachments: ForwardRefExoticComponent<PromptBoxAttachmentsProps & RefAttributes<HTMLDivElement>>;
  Chip: ForwardRefExoticComponent<PromptBoxChipProps & RefAttributes<HTMLSpanElement>>;
  TokenPreview: ForwardRefExoticComponent<
    PromptBoxTokenPreviewProps & RefAttributes<HTMLDivElement>
  >;
  StopButton: ForwardRefExoticComponent<
    PromptBoxStopButtonProps & RefAttributes<HTMLButtonElement>
  >;
  SubmitButton: ForwardRefExoticComponent<
    PromptBoxSubmitButtonProps & RefAttributes<HTMLButtonElement>
  >;
  AttachButton: ForwardRefExoticComponent<
    PromptBoxAttachButtonProps & RefAttributes<HTMLButtonElement>
  >;
  VoiceButton: ForwardRefExoticComponent<
    PromptBoxVoiceButtonProps & RefAttributes<HTMLButtonElement>
  >;
}

/** Headless compound AI prompt composer components. */
export const PromptBox: PromptBoxComponent = Object.assign(PromptBoxRoot, {
  Input: PromptBoxInput,
  HighlightOverlay: PromptBoxHighlightOverlay,
  Trigger: PromptBoxTrigger,
  Popover: PromptBoxPopover,
  Attachments: PromptBoxAttachments,
  Chip: PromptBoxChip,
  TokenPreview: PromptBoxTokenPreview,
  StopButton: PromptBoxStopButton,
  SubmitButton: PromptBoxSubmitButton,
  AttachButton: PromptBoxAttachButton,
  VoiceButton: PromptBoxVoiceButton,
});

// React DevTools and warnings show these; the function names are lost when the build is minified.
PromptBox.displayName = "PromptBox";
for (const [name, part] of Object.entries(PromptBox)) {
  if (/^[A-Z]/.test(name)) part.displayName = `PromptBox.${name}`;
}
