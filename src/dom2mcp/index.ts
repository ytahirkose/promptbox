import type { PromptEngine } from "../core/engine.js";
import { fuzzyFilterItems } from "../core/triggers.js";
import {
  attachmentLabel,
  isBidiControl,
  isControlCode,
  isInvisible,
  KEPT_IN_DISPLAY_TEXT,
} from "../core/unicode.js";
import type { MentionToken, PromptEngineState, TriggerConfig, TriggerItem } from "../types.js";

/** The part of a dom2mcp tool definition that promptbox uses. */
export interface PromptToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
    additionalProperties: false;
  };
  handler: (args: Record<string, unknown>, context: { signal?: AbortSignal }) => unknown;
  confirm: "never" | "always";
  destructive?: boolean;
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  untrustedContentHint?: boolean;
  sanitizeOutput?: { stripHtmlTags: boolean; maxOutputChars: number };
}

/** Anything that registers tools like the `AgentBridge` of dom2mcp (structural: no import needed). */
export interface PromptToolBridge {
  registerTool(tool: PromptToolDefinition): () => void;
}

/** The tools an agent can get, without the name prefix. */
export type PromptToolName = "read" | "write" | "find_references" | "add_reference" | "submit";

export interface RegisterPromptToolsOptions {
  /** Prefix of the tool names (default: `"prompt"`, e.g. `prompt_read`). Use one per composer. */
  name?: string;
  /** The tools to register (default: all). Leave out `"submit"` to keep sending to the user. */
  tools?: readonly PromptToolName[];
}

const MAX_TEXT_CHARS = 20_000;
const MAX_REFERENCES = 20;

/**
 * Lets a browser agent use the composer through dom2mcp. The agent can read and extend the draft
 * and insert the `@` / `/` items the app offers. Sending always waits for the user's approval,
 * and only the text shown in that approval is sent. File and paste contents are never exposed.
 *
 * Returns a function that unregisters the tools.
 *
 * ```ts
 * useEffect(() => registerPromptTools(bridge, engine), [bridge, engine]);
 * ```
 */
export function registerPromptTools(
  bridge: PromptToolBridge,
  engine: PromptEngine,
  options: RegisterPromptToolsOptions = {},
): () => void {
  const prefix = options.name ?? "prompt";
  const all = createTools(engine);
  const names = options.tools ?? (Object.keys(all) as PromptToolName[]);
  const unregister = [...new Set(names)].map((name) =>
    bridge.registerTool({ ...all[name], name: `${prefix}_${name}` }),
  );
  return () => {
    for (const off of unregister) off();
  };
}

function createTools(engine: PromptEngine): Record<PromptToolName, PromptToolDefinition> {
  // The agent needs the exact text to submit it, so markup in the draft must survive.
  const draftOutput = {
    untrustedContentHint: true,
    sanitizeOutput: { stripHtmlTags: false, maxOutputChars: MAX_TEXT_CHARS * 2 },
  };
  const triggerSchema = {
    type: "string",
    maxLength: 8,
    description: "Trigger character, one of `triggers` in the draft (e.g. @ or /)",
  };

  return {
    read: {
      name: "read",
      title: "Read the prompt draft",
      description:
        "Returns the draft in the chat composer, the names of its attachments and the available reference triggers.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      confirm: "never",
      readOnlyHint: true,
      ...draftOutput,
      handler: () => describeDraft(engine),
    },
    write: {
      name: "write",
      title: "Write into the prompt draft",
      description:
        "Adds text to the end of the draft in the chat composer, or replaces the draft. Does not send it. The user can undo it.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", minLength: 1, maxLength: MAX_TEXT_CHARS },
          mode: { type: "string", enum: ["append", "replace"], default: "append" },
        },
        required: ["text"],
        additionalProperties: false,
      },
      confirm: "never",
      ...draftOutput,
      handler: ({ text, mode }) => {
        assertEditable(engine);
        const clean = cleanAgentText(text);
        if (!clean.trim()) throw new Error("The text is empty.");
        if (mode === "replace") engine.setTokens([{ id: "agent-text", kind: "text", text: clean }]);
        else
          appendToDraft(engine, (space) =>
            engine.insertText(/^\s/.test(clean) ? clean : space + clean),
          );
        engine.dismissTrigger();
        return describeDraft(engine);
      },
    },
    find_references: {
      name: "find_references",
      title: "Find references for the prompt",
      description:
        "Searches the files, people or commands that the composer offers after a trigger character.",
      inputSchema: {
        type: "object",
        properties: { trigger: triggerSchema, query: { type: "string", maxLength: 200 } },
        required: ["trigger"],
        additionalProperties: false,
      },
      confirm: "never",
      readOnlyHint: true,
      untrustedContentHint: true,
      handler: async ({ trigger, query }, { signal }) => {
        const config = findTrigger(engine, trigger);
        const items = await searchItems(config, asText(query), signal);
        return {
          items: items.slice(0, MAX_REFERENCES).map(({ value, label, description }) => ({
            value,
            label,
            ...(description ? { description } : {}),
          })),
        };
      },
    },
    add_reference: {
      name: "add_reference",
      title: "Add a reference to the prompt",
      description:
        "Adds one item returned by find_references to the end of the draft. Pass the same query.",
      inputSchema: {
        type: "object",
        properties: {
          trigger: triggerSchema,
          value: { type: "string", minLength: 1, maxLength: 2_000 },
          query: { type: "string", maxLength: 200 },
        },
        required: ["trigger", "value"],
        additionalProperties: false,
      },
      confirm: "never",
      ...draftOutput,
      handler: async ({ trigger, value, query }, { signal }) => {
        const config = findTrigger(engine, trigger);
        const items = Array.isArray(config.items)
          ? config.items
          : await searchItems(config, asText(query ?? value), signal);
        // Only what the app offers: a made-up value must not look like a real reference.
        const item = items.find((candidate) => candidate.value === value);
        if (!item) throw new Error("No such reference. Use a value returned by find_references.");
        signal?.throwIfAborted();
        assertEditable(engine);
        const kind = item.kind ?? config.tokenKind ?? (config.char === "/" ? "command" : "mention");
        appendToDraft(engine, (space) => {
          engine.insertText(space);
          engine.insertToken(
            {
              kind,
              trigger: config.char,
              value: item.value,
              label: item.label,
              ...(item.meta ? { meta: item.meta } : {}),
              ...(item.data ? { data: item.data } : {}),
            } as Omit<MentionToken, "id">,
            { trailingSpace: true },
          );
        });
        return describeDraft(engine);
      },
    },
    submit: {
      name: "submit",
      title: "Send the prompt",
      description: "Sends the draft in the chat composer. The user has to approve it.",
      inputSchema: {
        type: "object",
        properties: {
          text: {
            type: "string",
            maxLength: MAX_TEXT_CHARS,
            description: "Exactly the current draft text, as returned by read",
          },
          attachments: {
            type: "integer",
            minimum: 0,
            default: 0,
            description: "Number of attachments in the draft",
          },
        },
        required: ["text"],
        additionalProperties: false,
      },
      confirm: "always",
      consequentialHint: true,
      handler: ({ text, attachments }) => {
        const state = engine.getSnapshot();
        // The approval shows these arguments. What the user did not see is not sent.
        if (
          asText(text).trimEnd() !== state.displayText.trimEnd() ||
          (attachments ?? 0) !== state.attachments.length
        ) {
          throw new Error(
            "Not sent: the draft is different from `text` and `attachments`. Read it again; if a part of it is redacted, ask the user to send it.",
          );
        }
        if (!state.canSubmit) throw new Error(`Not sent: ${blockedReason(state)}.`);
        if (!engine.submit()) throw new Error("Not sent: the app refused the prompt.");
        return { sent: true };
      },
    },
  };
}

function describeDraft(engine: PromptEngine): Record<string, unknown> {
  const state = engine.getSnapshot();
  return {
    text: state.displayText,
    attachments: state.attachments.map((item) =>
      item.kind === "paste"
        ? { name: item.label, type: "paste" }
        : { name: attachmentLabel(item.name), type: item.type, size: item.size },
    ),
    triggers: (engine.getOptions().triggers ?? []).map((trigger) => trigger.char),
    canSubmit: state.canSubmit,
  };
}

function blockedReason(state: PromptEngineState): string {
  if (state.disabled || state.readOnly) return "the composer is locked";
  if (state.isStreaming) return "a response is still streaming";
  if (state.isSubmitting) return "the previous prompt is still being sent";
  return "the draft is empty";
}

function assertEditable(engine: PromptEngine): void {
  const { disabled, readOnly } = engine.getSnapshot();
  if (disabled || readOnly) throw new Error("The composer is locked.");
  if (engine.isComposing()) throw new Error("The user is typing. Try again in a few seconds.");
}

/**
 * Runs `insert` at the end of the draft, then puts the user's caret back. `space` is the
 * separator the draft needs before the new content, or `""`.
 */
function appendToDraft(engine: PromptEngine, insert: (space: string) => void): void {
  const { displayText, cursorOffset } = engine.getSnapshot();
  const end = displayText.length;
  engine.setCursorOffset(end);
  insert(end > 0 && !/\s$/.test(displayText) ? " " : "");
  if (cursorOffset < end) engine.setCursorOffset(cursorOffset);
}

function findTrigger(engine: PromptEngine, char: unknown): TriggerConfig {
  const triggers = engine.getOptions().triggers ?? [];
  const found = triggers.find((trigger) => trigger.char === char);
  if (found) return found;
  throw new Error(
    triggers.length > 0
      ? `Unknown trigger. Available: ${triggers.map((trigger) => trigger.char).join(" ")}`
      : "This composer has no references.",
  );
}

async function searchItems(
  config: TriggerConfig,
  query: string,
  signal: AbortSignal | undefined,
): Promise<TriggerItem[]> {
  if (Array.isArray(config.items)) return fuzzyFilterItems(config.items, query, MAX_REFERENCES);
  const items = await config.items(query, signal);
  return Array.isArray(items) ? items : [];
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Removes characters the user cannot see in the draft: they could carry hidden instructions. */
function cleanAgentText(value: unknown): string {
  let out = "";
  for (const ch of asText(value).replace(/\r\n?/g, "\n")) {
    const code = ch.codePointAt(0)!;
    if (ch === "\n" || ch === "\t") out += ch;
    else if (isControlCode(code) || isBidiControl(code)) continue;
    else if (KEPT_IN_DISPLAY_TEXT.has(code) || !isInvisible(code, ch)) out += ch;
  }
  return out;
}
