import type {
  ButtonHTMLAttributes,
  ForwardRefExoticComponent,
  ReactNode,
  RefAttributes,
} from "react";
import { forwardRef, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  createWebSpeechDictation,
  type DictationAdapter,
  type DictationError,
  type DictationState,
  isWebSpeechSupported,
} from "../../core/dictation.js";
import { usePromptBoxContext } from "../context.js";
import { useIsomorphicLayoutEffect } from "../utils.js";

export interface PromptBoxVoiceButtonRenderProps {
  isListening: boolean;
  isSupported: boolean;
  state: DictationState;
  interimTranscript: string;
  error: DictationError | null;
  start: () => boolean;
  stop: () => void;
  abort: () => void;
  toggle: () => void;
}

export interface PromptBoxVoiceButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Optional custom `DictationAdapter` (defaults to Web Speech API). */
  adapter?: DictationAdapter;
  /** BCP-47 language tag for the default Web Speech adapter (e.g. `"en-US"`). */
  lang?: string;
  /** Keep recognizing across pauses until stopped (default: `true`). */
  continuous?: boolean;
  /** Emit interim transcripts while speaking (default: `true`). */
  interimResults?: boolean;
  /** Insert a separating leading space before appended transcripts (default: `true`). */
  insertLeadingSpace?: boolean;
  /** Fired with live interim transcript text (without mutating editor tokens). */
  onInterimTranscript?: (transcript: string) => void;
  /** Fired after a finalized transcript segment is inserted at the caret. */
  onTranscript?: (transcript: string) => void;
  /** Fired when dictation reports an error. */
  onDictationError?: (error: DictationError) => void;
  children?: ReactNode | ((props: PromptBoxVoiceButtonRenderProps) => ReactNode);
}

const EMPTY_SUBSCRIBE = () => () => {};

function getServerDictationSupported(): boolean {
  return false;
}

function getClientWebSpeechSupported(): boolean {
  return isWebSpeechSupported();
}

/** Accessible zero-dependency voice dictation toggle button. */
export const PromptBoxVoiceButton: ForwardRefExoticComponent<
  PromptBoxVoiceButtonProps & RefAttributes<HTMLButtonElement>
> = forwardRef<HTMLButtonElement, PromptBoxVoiceButtonProps>(function PromptBoxVoiceButton(
  {
    adapter: externalAdapter,
    lang,
    continuous = true,
    interimResults = true,
    insertLeadingSpace = true,
    onInterimTranscript,
    onTranscript,
    onDictationError,
    disabled,
    onClick,
    children,
    "aria-label": ariaLabel,
    ...rest
  },
  ref,
) {
  const ctx = usePromptBoxContext();
  const [dictationState, setDictationState] = useState<DictationState>("idle");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState<DictationError | null>(null);

  const webSpeechSupported = useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    getClientWebSpeechSupported,
    getServerDictationSupported,
  );

  const defaultAdapterRef = useRef<DictationAdapter | null>(null);
  const adapterConfigRef = useRef({ lang, continuous, interimResults });

  const getActiveAdapter = useCallback((): DictationAdapter => {
    if (externalAdapter) return externalAdapter;
    const prevCfg = adapterConfigRef.current;
    if (
      !defaultAdapterRef.current ||
      prevCfg.lang !== lang ||
      prevCfg.continuous !== continuous ||
      prevCfg.interimResults !== interimResults
    ) {
      defaultAdapterRef.current?.abort();
      adapterConfigRef.current = { lang, continuous, interimResults };
      defaultAdapterRef.current = createWebSpeechDictation({
        lang,
        continuous,
        interimResults,
      });
    }
    return defaultAdapterRef.current;
  }, [externalAdapter, lang, continuous, interimResults]);

  const mountedRef = useRef(true);
  const ctxRef = useRef(ctx);
  const insertLeadingSpaceRef = useRef(insertLeadingSpace);
  const onInterimRef = useRef(onInterimTranscript);
  const onTranscriptRef = useRef(onTranscript);
  const onErrorRef = useRef(onDictationError);
  useIsomorphicLayoutEffect(() => {
    ctxRef.current = ctx;
    insertLeadingSpaceRef.current = insertLeadingSpace;
    onInterimRef.current = onInterimTranscript;
    onTranscriptRef.current = onTranscript;
    onErrorRef.current = onDictationError;
  });

  const activeAdapterRef = useRef<DictationAdapter | null>(null);

  const stop = useCallback(() => {
    const target = activeAdapterRef.current ?? externalAdapter ?? defaultAdapterRef.current;
    target?.stop();
  }, [externalAdapter]);

  const abort = useCallback(() => {
    const target = activeAdapterRef.current ?? externalAdapter ?? defaultAdapterRef.current;
    activeAdapterRef.current = null;
    target?.abort();
    if (mountedRef.current) {
      setInterimTranscript("");
      setDictationState("idle");
    }
  }, [externalAdapter]);

  const start = useCallback((): boolean => {
    const currentCtx = ctxRef.current;
    if (currentCtx.state.disabled || currentCtx.state.readOnly || currentCtx.state.isStreaming) {
      return false;
    }
    const adapter = getActiveAdapter();
    if (!adapter.isSupported) {
      return false;
    }
    setError(null);
    activeAdapterRef.current = adapter;
    const started = adapter.start({
      onStateChange: (next) => {
        if (!mountedRef.current) return;
        setDictationState(next);
        if (next === "idle") {
          setInterimTranscript("");
          activeAdapterRef.current = null;
        }
      },
      onInterim: (text) => {
        if (!mountedRef.current) return;
        setInterimTranscript(text);
        onInterimRef.current?.(text);
      },
      onFinal: (rawText) => {
        if (!mountedRef.current) return;
        const normalized = rawText.trim();
        if (!normalized) return;
        const latestCtx = ctxRef.current;
        const snap = latestCtx.engine.getSnapshot();
        if (snap.disabled || snap.readOnly) return;
        const before = snap.displayText.slice(0, snap.cursorOffset);
        const needsSpace =
          insertLeadingSpaceRef.current && before.length > 0 && !/\s$/.test(before);
        const chunk = needsSpace ? ` ${normalized}` : normalized;
        latestCtx.engine.insertText(chunk);
        setInterimTranscript("");
        onInterimRef.current?.("");
        onTranscriptRef.current?.(normalized);
      },
      onError: (err) => {
        if (!mountedRef.current) return;
        setError(err);
        setInterimTranscript("");
        onErrorRef.current?.(err);
      },
    });
    if (!started) {
      activeAdapterRef.current = null;
    }
    return started;
  }, [getActiveAdapter]);

  const isListening = dictationState === "listening";
  const isSupported = externalAdapter ? externalAdapter.isSupported : webSpeechSupported;
  const isDisabled =
    disabled ?? (!isSupported || ctx.state.disabled || ctx.state.readOnly || ctx.state.isStreaming);

  const toggle = useCallback(() => {
    if (isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, start, stop]);

  // Abort active session if composer becomes disabled, readOnly, or streaming.
  useEffect(() => {
    if (
      (ctx.state.disabled || ctx.state.readOnly || ctx.state.isStreaming) &&
      dictationState === "listening"
    ) {
      abort();
    }
  }, [ctx.state.disabled, ctx.state.readOnly, ctx.state.isStreaming, dictationState, abort]);

  // Clean up active dictation session and listeners on unmount or adapter swap.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup must also run when the adapter is swapped.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeAdapterRef.current?.abort();
      activeAdapterRef.current = null;
      defaultAdapterRef.current?.abort();
    };
  }, [externalAdapter]);

  const resolvedLabel =
    ariaLabel ?? (isListening ? "Stop voice dictation" : "Start voice dictation");

  const body =
    typeof children === "function"
      ? children({
          isListening,
          isSupported,
          state: dictationState,
          interimTranscript,
          error,
          start,
          stop,
          abort,
          toggle,
        })
      : (children ?? (isListening ? "Stop dictation" : "Voice"));

  return (
    <button
      ref={ref}
      type="button"
      aria-label={resolvedLabel}
      aria-pressed={isListening}
      disabled={isDisabled}
      data-promptbox-voice="true"
      data-state={dictationState}
      data-listening={isListening ? "true" : "false"}
      data-supported={isSupported ? "true" : "false"}
      data-interim={interimTranscript || undefined}
      onClick={(e) => {
        if (!isDisabled) {
          toggle();
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {body}
    </button>
  );
});
