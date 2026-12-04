import {
  createContext,
  forwardRef,
  useContext,
} from "react";
import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import { getTokenDisplayText } from "../core/tokens.js";
import type {
  AtomicToken,
  PromptAttachment,
  TriggerItem,
} from "../types.js";
import { usePromptBox } from "./usePromptBox.js";
import type { UsePromptBoxOptions, UsePromptBoxReturn } from "./usePromptBox.js";

const PromptBoxContext = createContext<UsePromptBoxReturn | null>(null);

/** Access the nearest `<PromptBox>` context value. */
export function usePromptBoxContext(): UsePromptBoxReturn {
  const ctx = useContext(PromptBoxContext);
  if (!ctx) {
    throw new Error(
      "PromptBox compound components must be rendered inside <PromptBox>.",
    );
  }
  return ctx;
}

export interface PromptBoxProps
  extends UsePromptBoxOptions,
    Omit<HTMLAttributes<HTMLDivElement>, "children" | "onChange" | "onSubmit"> {
  children?: ReactNode | ((ctx: UsePromptBoxReturn) => ReactNode);
}

const PromptBoxRoot = forwardRef<HTMLDivElement, PromptBoxProps>(
  function PromptBoxRoot(props, ref) {
    const {
      children,
      engine,
      initialValue,
      initialTokens,
      triggers,
      collapsePasteLines,
      collapsePasteChars,
      collapsePaste,
      maxUndoStack,
      maxHistory,
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      onSubmit,
      onChange,
      onFilesAdded,
      ...divProps
    } = props;

    const ctx = usePromptBox({
      engine,
      initialValue,
      initialTokens,
      triggers,
      collapsePasteLines,
      collapsePasteChars,
      collapsePaste,
      maxUndoStack,
      maxHistory,
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      onSubmit,
      onChange,
      onFilesAdded,
    });

    const content = typeof children === "function" ? children(ctx) : children;

    return (
      <PromptBoxContext.Provider value={ctx}>
        <div ref={ref} {...ctx.getRootProps(divProps)}>
          {content}
        </div>
      </PromptBoxContext.Provider>
    );
  },
);

export type PromptBoxInputProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

const PromptBoxInput = forwardRef<HTMLTextAreaElement, PromptBoxInputProps>(
  function PromptBoxInput(props, ref) {
    const ctx = usePromptBoxContext();
    const inputProps = ctx.getInputProps({
      ...props,
      ref: ref as React.RefObject<HTMLTextAreaElement | null>,
    } as PromptBoxInputProps & { ref?: React.RefObject<HTMLTextAreaElement | null> });

    return (
      <textarea
        data-empty={ctx.state.isEmpty ? "true" : "false"}
        {...inputProps}
      />
    );
  },
);

export interface PromptBoxTriggerProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Trigger character inserted when clicked (default: `"@"`). */
  char?: string;
}

const PromptBoxTrigger = forwardRef<HTMLButtonElement, PromptBoxTriggerProps>(
  function PromptBoxTrigger({ char = "@", onClick, children, ...rest }, ref) {
    const ctx = usePromptBoxContext();
    const isActive = ctx.state.activeTrigger?.char === char;

    return (
      <button
        ref={ref}
        type="button"
        data-active={isActive ? "true" : "false"}
        aria-pressed={isActive}
        onClick={(e) => {
          ctx.openTrigger(char);
          onClick?.(e);
        }}
        {...rest}
      >
        {children ?? char}
      </button>
    );
  },
);

export interface PromptBoxPopoverRenderProps {
  items: TriggerItem[];
  activeIndex: number;
  loading: boolean;
  query: string;
  char: string;
  selectItem: (item: TriggerItem) => void;
  getOptionProps: (
    item: TriggerItem,
    index: number,
  ) => ButtonHTMLAttributes<HTMLButtonElement> & {
    role: "option";
    id: string;
    "aria-selected": boolean;
    "data-active": "true" | "false";
  };
}

export interface PromptBoxPopoverProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Keep the popover mounted in the DOM even when closed. */
  keepMounted?: boolean;
  /** Content shown when no items match and not loading. */
  emptyContent?: ReactNode;
  children?: ReactNode | ((props: PromptBoxPopoverRenderProps) => ReactNode);
}

const PromptBoxPopover = forwardRef<HTMLDivElement, PromptBoxPopoverProps>(
  function PromptBoxPopover(
    { keepMounted = false, emptyContent = "No matches", children, ...rest },
    ref,
  ) {
    const ctx = usePromptBoxContext();
    const { activeTrigger, triggerItems, activeItemIndex, triggerLoading } =
      ctx.state;

    const isOpen = Boolean(activeTrigger);
    if (!isOpen && !keepMounted) {
      return null;
    }

    const getOptionProps = (item: TriggerItem, index: number) => {
      const active = index === activeItemIndex;
      return {
        type: "button" as const,
        role: "option" as const,
        id: ctx.getOptionId(index),
        "aria-selected": active,
        "data-active": (active ? "true" : "false") as "true" | "false",
        onMouseDown: (e: React.MouseEvent<HTMLButtonElement>) => {
          // Keep textarea focus intact so selection works smoothly
          e.preventDefault();
        },
        onClick: () => ctx.selectTriggerItem(item),
      };
    };

    let body: ReactNode;
    if (typeof children === "function") {
      body = children({
        items: triggerItems,
        activeIndex: activeItemIndex,
        loading: triggerLoading,
        query: activeTrigger?.query ?? "",
        char: activeTrigger?.char ?? "",
        selectItem: ctx.selectTriggerItem,
        getOptionProps,
      });
    } else if (children !== undefined) {
      body = children;
    } else if (triggerLoading) {
      body = <div data-loading="true">Loading...</div>;
    } else if (triggerItems.length === 0) {
      body = emptyContent;
    } else {
      body = triggerItems.map((item, idx) => (
        <button key={item.id} {...getOptionProps(item, idx)}>
          <span>{item.label}</span>
          {item.description ? <span>{item.description}</span> : null}
        </button>
      ));
    }

    return (
      <div
        ref={ref}
        id={ctx.listboxId}
        role="listbox"
        hidden={!isOpen}
        data-open={isOpen ? "true" : "false"}
        data-loading={triggerLoading ? "true" : "false"}
        {...rest}
      >
        {body}
      </div>
    );
  },
);

export interface PromptBoxChipProps extends HTMLAttributes<HTMLSpanElement> {
  token: AtomicToken;
  onRemove?: (tokenId: string) => void;
  onExpand?: (tokenId: string) => void;
}

const PromptBoxChip = forwardRef<HTMLSpanElement, PromptBoxChipProps>(
  function PromptBoxChip(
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
              <button
                type="button"
                aria-label={`Remove ${label}`}
                onClick={() => onRemove(token.id)}
              >
                ×
              </button>
            ) : null}
          </>
        )}
      </span>
    );
  },
);

export interface PromptBoxAttachmentsRenderProps {
  tokens: AtomicToken[];
  attachments: PromptAttachment[];
  removeToken: (id: string) => void;
  expandPaste: (id: string) => void;
  removeAttachment: (id: string) => void;
}

export interface PromptBoxAttachmentsProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Render non-text inline tokens (`mention`, `command`, `paste`) alongside files (default: `true`). */
  showTokens?: boolean;
  children?:
    | ReactNode
    | ((props: PromptBoxAttachmentsRenderProps) => ReactNode);
}

const PromptBoxAttachments = forwardRef<
  HTMLDivElement,
  PromptBoxAttachmentsProps
>(function PromptBoxAttachments({ showTokens = true, children, ...rest }, ref) {
  const ctx = usePromptBoxContext();
  const atomicTokens = ctx.state.tokens.filter(
    (t): t is AtomicToken => t.kind !== "text",
  );
  const { attachments } = ctx.state;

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
      {attachments.map((file) => (
        <span key={file.id} data-token-kind="attachment">
          <span>{file.name}</span>
          <button
            type="button"
            aria-label={`Remove ${file.name}`}
            onClick={() => ctx.removeAttachment(file.id)}
          >
            ×
          </button>
        </span>
      ))}
      {children}
    </div>
  );
});

/** Headless compound AI prompt composer components. */
export const PromptBox = Object.assign(PromptBoxRoot, {
  Input: PromptBoxInput,
  Trigger: PromptBoxTrigger,
  Popover: PromptBoxPopover,
  Attachments: PromptBoxAttachments,
  Chip: PromptBoxChip,
});
