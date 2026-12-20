/** Lifecycle state of a voice dictation session. */
export type DictationState = "idle" | "listening" | "error";

/** Structured error reported by a `DictationAdapter`. */
export interface DictationError {
  /** Machine-readable error code (e.g. `"not-supported"`, `"not-allowed"`, `"no-speech"`). */
  code: string;
  /** Human-readable error message. */
  message: string;
  /** Optional underlying browser or adapter error value. */
  cause?: unknown;
}

/** Event callbacks accepted by dictation adapters. */
export interface DictationCallbacks {
  /** Fired with live unfinalized transcript text while speaking. */
  onInterim?: (transcript: string) => void;
  /** Fired when a speech segment is finalized and ready to insert. */
  onFinal?: (transcript: string) => void;
  /** Fired when dictation fails or is unavailable. */
  onError?: (error: DictationError) => void;
  /** Fired whenever the adapter transitions between `"idle"`, `"listening"`, and `"error"`. */
  onStateChange?: (state: DictationState) => void;
}

/**
 * Framework-agnostic voice dictation adapter contract.
 * Implement this interface to plug in Web Speech API, Whisper, Deepgram, or test doubles.
 */
export interface DictationAdapter {
  /** Whether the underlying speech engine is available in the current runtime. */
  readonly isSupported: boolean;
  /** Return the current dictation lifecycle state. */
  getState(): DictationState;
  /** Begin listening. Returns `true` when recognition started successfully. */
  start(callbacks?: DictationCallbacks): boolean;
  /** Request graceful stop, allowing buffered final results to emit. */
  stop(): void;
  /** Cancel immediately, discarding pending results and detaching listeners. */
  abort(): void;
}

/** Minimal Web Speech API alternative shape (avoids requiring `@types/dom-speech-recognition`). */
export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

/** Minimal Web Speech API result shape. */
export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

/** Minimal Web Speech API result list shape. */
export interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike | undefined;
}

/** Minimal Web Speech API result event shape. */
export interface SpeechRecognitionEventLike {
  readonly resultIndex?: number;
  readonly results: SpeechRecognitionResultListLike;
}

/** Minimal Web Speech API error event shape. */
export interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
  readonly message?: string;
}

/** Minimal Web Speech API `SpeechRecognition` instance shape. */
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

/** Minimal constructor signature for `SpeechRecognition` / `webkitSpeechRecognition`. */
export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionLike;

/** Window-like host object checked for Web Speech constructors. */
export interface SpeechRecognitionHostLike {
  SpeechRecognition?: SpeechRecognitionConstructorLike;
  webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
}

/** Options for `createWebSpeechDictation`. */
export interface WebSpeechDictationOptions extends DictationCallbacks {
  /** BCP-47 language tag (e.g. `"en-US"`, `"tr-TR"`, `"ja-JP"`). */
  lang?: string;
  /** Keep recognizing across pauses until stopped (default: `true`). */
  continuous?: boolean;
  /** Emit interim transcripts while the user is still speaking (default: `true`). */
  interimResults?: boolean;
  /** Maximum recognition hypotheses per result (default: `1`). */
  maxAlternatives?: number;
  /** Optional window/global host override (useful for iframes and unit tests). */
  host?: SpeechRecognitionHostLike | null;
}

function getSpeechRecognitionConstructor(
  host?: SpeechRecognitionHostLike | null,
): SpeechRecognitionConstructorLike | null {
  const target: SpeechRecognitionHostLike | null =
    host !== undefined
      ? host
      : typeof window !== "undefined"
        ? (window as unknown as SpeechRecognitionHostLike)
        : null;
  if (!target) return null;
  const ctor = target.SpeechRecognition ?? target.webkitSpeechRecognition;
  return typeof ctor === "function" ? ctor : null;
}

/**
 * Detect whether the browser Web Speech API (`SpeechRecognition` or `webkitSpeechRecognition`)
 * is available in the current runtime. Safe to call during SSR.
 */
export function isWebSpeechSupported(host?: SpeechRecognitionHostLike | null): boolean {
  return getSpeechRecognitionConstructor(host) !== null;
}

function describeSpeechError(code: string, message?: string): string {
  if (message && message.trim().length > 0) return message;
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied.";
    case "no-speech":
      return "No speech was detected.";
    case "audio-capture":
      return "No microphone was found or audio capture failed.";
    case "network":
      return "Network error occurred during speech recognition.";
    case "not-supported":
      return "SpeechRecognition is not supported in this environment.";
    default:
      return `Speech recognition error (${code}).`;
  }
}

/**
 * Create a zero-dependency `DictationAdapter` backed by the browser Web Speech API
 * (`SpeechRecognition` / `webkitSpeechRecognition`).
 *
 * Fully SSR-safe, gracefully handles unsupported browsers, guards duplicate starts,
 * separates interim from final transcript emissions, and detaches all listeners on
 * `stop()`, `abort()`, and `onend` to prevent memory leaks.
 */
export function createWebSpeechDictation(
  options: WebSpeechDictationOptions = {},
): DictationAdapter {
  let state: DictationState = "idle";
  let activeInstance: SpeechRecognitionLike | null = null;
  let activeCallbacks: DictationCallbacks = {};
  let intentionalAbort = false;
  let stopRequested = false;

  const setState = (next: DictationState, cbs: DictationCallbacks) => {
    if (state === next) return;
    state = next;
    cbs.onStateChange?.(next);
    if (options.onStateChange && options.onStateChange !== cbs.onStateChange) {
      options.onStateChange(next);
    }
  };

  const emitInterim = (text: string, cbs: DictationCallbacks) => {
    cbs.onInterim?.(text);
    if (options.onInterim && options.onInterim !== cbs.onInterim) {
      options.onInterim(text);
    }
  };

  const emitFinal = (text: string, cbs: DictationCallbacks) => {
    cbs.onFinal?.(text);
    if (options.onFinal && options.onFinal !== cbs.onFinal) {
      options.onFinal(text);
    }
  };

  const emitError = (error: DictationError, cbs: DictationCallbacks) => {
    cbs.onError?.(error);
    if (options.onError && options.onError !== cbs.onError) {
      options.onError(error);
    }
  };

  const detach = (instance: SpeechRecognitionLike) => {
    instance.onstart = null;
    instance.onresult = null;
    instance.onerror = null;
    instance.onend = null;
  };

  const mergeCallbacks = (callbacks?: DictationCallbacks): DictationCallbacks => ({
    onInterim: callbacks?.onInterim ?? options.onInterim,
    onFinal: callbacks?.onFinal ?? options.onFinal,
    onError: callbacks?.onError ?? options.onError,
    onStateChange: callbacks?.onStateChange ?? options.onStateChange,
  });

  return {
    get isSupported(): boolean {
      return isWebSpeechSupported(options.host);
    },

    getState(): DictationState {
      return state;
    },

    start(callbacks?: DictationCallbacks): boolean {
      if (activeInstance) {
        return false;
      }

      const cbs = mergeCallbacks(callbacks);
      const Ctor = getSpeechRecognitionConstructor(options.host);
      if (!Ctor) {
        const error: DictationError = {
          code: "not-supported",
          message: describeSpeechError("not-supported"),
        };
        setState("error", cbs);
        emitError(error, cbs);
        return false;
      }

      let recognition: SpeechRecognitionLike;
      try {
        recognition = new Ctor();
      } catch (cause) {
        const error: DictationError = {
          code: "init-failed",
          message: "Failed to initialize SpeechRecognition.",
          cause,
        };
        setState("error", cbs);
        emitError(error, cbs);
        return false;
      }

      if (options.lang) {
        recognition.lang = options.lang;
      }
      recognition.continuous = options.continuous ?? true;
      recognition.interimResults = options.interimResults ?? true;
      recognition.maxAlternatives = Math.max(1, options.maxAlternatives ?? 1);

      intentionalAbort = false;
      stopRequested = false;
      activeCallbacks = cbs;
      activeInstance = recognition;

      recognition.onstart = () => {
        if (activeInstance !== recognition) return;
        setState("listening", activeCallbacks);
      };

      recognition.onresult = (event) => {
        if (activeInstance !== recognition) return;
        const results = event.results;
        if (!results || typeof results.length !== "number") return;

        const startIdx = Math.max(0, event.resultIndex ?? 0);
        let interim = "";
        let finalized = "";

        for (let i = startIdx; i < results.length; i++) {
          const result = results[i];
          if (!result || result.length === 0) continue;
          const transcript = result[0]?.transcript ?? "";
          if (!transcript) continue;
          if (result.isFinal) {
            finalized += transcript;
          } else {
            interim += transcript;
          }
        }

        if (finalized.length > 0) {
          emitInterim("", activeCallbacks);
          emitFinal(finalized, activeCallbacks);
        }
        if (interim.length > 0) {
          emitInterim(interim, activeCallbacks);
        } else if (finalized.length === 0) {
          emitInterim("", activeCallbacks);
        }
      };

      recognition.onerror = (event) => {
        if (activeInstance !== recognition) return;
        const code = event.error || "unknown";
        if (intentionalAbort && code === "aborted") {
          return;
        }
        const error: DictationError = {
          code,
          message: describeSpeechError(code, event.message),
          cause: event,
        };
        emitInterim("", activeCallbacks);
        setState("error", activeCallbacks);
        emitError(error, activeCallbacks);
      };

      recognition.onend = () => {
        if (activeInstance !== recognition) return;
        const cbsAtEnd = activeCallbacks;
        detach(recognition);
        activeInstance = null;
        stopRequested = false;
        emitInterim("", cbsAtEnd);
        if (state !== "error" || intentionalAbort) {
          setState("idle", cbsAtEnd);
        }
        intentionalAbort = false;
      };

      try {
        setState("listening", cbs);
        recognition.start();
        return true;
      } catch (cause) {
        detach(recognition);
        activeInstance = null;
        const error: DictationError = {
          code: "start-failed",
          message: "Failed to start speech recognition.",
          cause,
        };
        setState("error", cbs);
        emitError(error, cbs);
        return false;
      }
    },

    stop(): void {
      const instance = activeInstance;
      if (!instance || stopRequested) return;
      stopRequested = true;
      try {
        instance.stop();
      } catch {
        const cbsAtStop = activeCallbacks;
        detach(instance);
        activeInstance = null;
        stopRequested = false;
        emitInterim("", cbsAtStop);
        setState("idle", cbsAtStop);
      }
    },

    abort(): void {
      const instance = activeInstance;
      if (!instance) {
        if (state !== "idle") {
          setState("idle", activeCallbacks);
        }
        return;
      }
      const cbsAtAbort = activeCallbacks;
      intentionalAbort = true;
      stopRequested = false;
      detach(instance);
      activeInstance = null;
      emitInterim("", cbsAtAbort);
      setState("idle", cbsAtAbort);
      try {
        instance.abort();
      } catch {
        // Ignore teardown errors from already-ended recognition sessions
      }
      intentionalAbort = false;
    },
  };
}
