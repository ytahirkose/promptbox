import type { PromptSubmitPayload, PromptToken, TriggerItem } from "../types.js";

/**
 * Structural shape of an MCP prompt (`prompts/list` result item). No dependency on
 * `@modelcontextprotocol/sdk`: any object with these fields works.
 */
export interface McpPromptLike {
  name: string;
  title?: string;
  description?: string;
  arguments?: readonly McpPromptArgumentLike[];
}

/** Structural shape of an MCP prompt argument. */
export interface McpPromptArgumentLike {
  name: string;
  description?: string;
  required?: boolean;
}

/** Structural shape of an MCP resource (`resources/list` result item). */
export interface McpResourceLike {
  uri: string;
  name?: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

/** Options for the MCP trigger-item adapters. */
export interface McpTriggerItemOptions {
  /** Server/client label stored on each item (`data.mcp.server`) and in its `id`. */
  server?: string;
  /** Maximum label length (default: `80`). Longer labels are cut with `…`. */
  maxLabelLength?: number;
  /** Maximum description length (default: `200`). */
  maxDescriptionLength?: number;
}

/** MCP reference stored on a mention/command token's `data.mcp`. */
export type McpTokenReference =
  | {
      type: "prompt";
      name: string;
      server?: string;
      arguments: McpPromptArgumentLike[];
    }
  | {
      type: "resource";
      uri: string;
      server?: string;
      mimeType?: string;
    };

/** MCP references collected from a submitted prompt by `getMcpReferences`. */
export interface McpReferences {
  prompts: Extract<McpTokenReference, { type: "prompt" }>[];
  resources: Extract<McpTokenReference, { type: "resource" }>[];
}

const MAX_NAME_LENGTH = 512;
const MAX_URI_LENGTH = 4096;

/**
 * Normalise untrusted server-provided text for display: strips control and
 * bidi-override characters, collapses whitespace, and caps the length. The
 * React components always render labels as text (never HTML).
 */
function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  let out = "";
  let prevSpace = false;
  // Bound the work on untrusted, possibly huge server strings before scanning.
  const input = value.length > max * 4 + 16 ? value.slice(0, max * 4 + 16) : value;
  for (const ch of input) {
    const code = ch.codePointAt(0)!;
    const isControl =
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0x200e ||
      code === 0x200f;
    if (isControl || /\s/.test(ch)) {
      if (!prevSpace && out.length > 0) {
        out += " ";
        prevSpace = true;
      }
      continue;
    }
    out += ch;
    prevSpace = false;
  }
  out = out.trim();
  if (out.length === 0) return undefined;
  const limit = Math.max(1, Math.floor(max));
  return out.length > limit ? `${out.slice(0, Math.max(1, limit - 1))}…` : out;
}

function unwrapList<T>(input: unknown, key: string): T[] {
  if (Array.isArray(input)) return input as T[];
  if (input && typeof input === "object" && Array.isArray((input as Record<string, unknown>)[key])) {
    return (input as Record<string, T[]>)[key]!;
  }
  return [];
}

function lastUriSegment(uri: string): string {
  const withoutQuery = uri.split(/[?#]/)[0] ?? uri;
  const segments = withoutQuery.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? uri;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function idPart(value: string): string {
  return value.replace(/[^A-Za-z0-9._:/@-]/g, "_");
}

/**
 * Map MCP prompts (from `client.listPrompts()`, either the result object or its
 * `prompts` array) to `/command` trigger items. The command value is the prompt
 * name; `data.mcp` keeps `{ type: "prompt", name, server, arguments }` so the server
 * can call `prompts/get`. Names/descriptions are treated as untrusted text.
 *
 * @example
 * ```ts
 * const { prompts } = await mcp.listPrompts();
 * const triggers = [{ char: "/", items: mcpPromptsToTriggerItems(prompts, { server: "github" }) }];
 * ```
 */
export function mcpPromptsToTriggerItems(
  prompts: readonly McpPromptLike[] | { prompts?: readonly McpPromptLike[] } | null | undefined,
  options: McpTriggerItemOptions = {},
): TriggerItem[] {
  const list = unwrapList<McpPromptLike>(prompts, "prompts");
  const maxLabel = options.maxLabelLength ?? 80;
  const maxDesc = options.maxDescriptionLength ?? 200;
  const server = cleanText(options.server, 120);
  const seen = new Set<string>();
  const items: TriggerItem[] = [];

  for (const prompt of list) {
    if (!prompt || typeof prompt !== "object") continue;
    const name = typeof prompt.name === "string" ? prompt.name.trim() : "";
    if (!name || name.length > MAX_NAME_LENGTH || /\s/.test(name) || hasControlChars(name)) continue;
    const id = `mcp-prompt:${server ? `${idPart(server)}:` : ""}${idPart(name)}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const args: McpPromptArgumentLike[] = [];
    if (Array.isArray(prompt.arguments)) {
      for (const arg of prompt.arguments) {
        const argName = cleanText(arg?.name, 120);
        if (!argName) continue;
        const description = cleanText(arg.description, maxDesc);
        args.push({
          name: argName,
          ...(description ? { description } : {}),
          ...(arg.required === true ? { required: true } : {}),
        });
      }
    }

    const label = cleanText(prompt.title, maxLabel) ?? cleanText(name, maxLabel) ?? name;
    const description = cleanText(prompt.description, maxDesc);
    items.push({
      id,
      label,
      value: name,
      kind: "command",
      ...(label !== name ? { keywords: [name] } : {}),
      ...(description ? { description } : {}),
      data: {
        mcp: {
          type: "prompt",
          name,
          ...(server ? { server } : {}),
          arguments: args,
        },
      },
    });
  }
  return items;
}

/**
 * Map MCP resources (from `client.listResources()`, either the result object or its
 * `resources` array) to `@mention` trigger items. The mention value is the resource
 * URI (it is never fetched); `data.mcp` keeps `{ type: "resource", uri, mimeType, server }`
 * so the server can call `resources/read`. Text is treated as untrusted.
 */
export function mcpResourcesToTriggerItems(
  resources: readonly McpResourceLike[] | { resources?: readonly McpResourceLike[] } | null | undefined,
  options: McpTriggerItemOptions = {},
): TriggerItem[] {
  const list = unwrapList<McpResourceLike>(resources, "resources");
  const maxLabel = options.maxLabelLength ?? 80;
  const maxDesc = options.maxDescriptionLength ?? 200;
  const server = cleanText(options.server, 120);
  const seen = new Set<string>();
  const items: TriggerItem[] = [];

  for (const resource of list) {
    if (!resource || typeof resource !== "object") continue;
    const uri = typeof resource.uri === "string" ? resource.uri.trim() : "";
    if (!uri || uri.length > MAX_URI_LENGTH || /\s/.test(uri) || hasControlChars(uri)) continue;
    const id = `mcp-resource:${server ? `${idPart(server)}:` : ""}${uri}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const label =
      cleanText(resource.title, maxLabel) ??
      cleanText(resource.name, maxLabel) ??
      cleanText(lastUriSegment(uri), maxLabel) ??
      uri;
    const description = cleanText(resource.description, maxDesc);
    const mimeType = cleanText(resource.mimeType, 120);
    items.push({
      id,
      label,
      value: uri,
      kind: "mention",
      keywords: [uri],
      ...(description ? { description } : {}),
      data: {
        mcp: {
          type: "resource",
          uri,
          ...(server ? { server } : {}),
          ...(mimeType ? { mimeType } : {}),
        },
      },
    });
  }
  return items;
}

function readMcpData(token: PromptToken): McpTokenReference | null {
  if (token.kind !== "mention" && token.kind !== "command") return null;
  const raw = token.data?.mcp;
  if (!raw || typeof raw !== "object") return null;
  const ref = raw as Record<string, unknown>;
  const server = typeof ref.server === "string" ? ref.server : undefined;
  if (ref.type === "prompt" && typeof ref.name === "string") {
    const args = Array.isArray(ref.arguments)
      ? (ref.arguments as unknown[]).filter(
          (a): a is McpPromptArgumentLike =>
            Boolean(a) && typeof (a as McpPromptArgumentLike).name === "string",
        )
      : [];
    return { type: "prompt", name: ref.name, ...(server ? { server } : {}), arguments: args };
  }
  if (ref.type === "resource" && typeof ref.uri === "string") {
    const mimeType = typeof ref.mimeType === "string" ? ref.mimeType : undefined;
    return {
      type: "resource",
      uri: ref.uri,
      ...(server ? { server } : {}),
      ...(mimeType ? { mimeType } : {}),
    };
  }
  return null;
}

/**
 * Collect the MCP prompts (`/commands`) and resources (`@mentions`) referenced in
 * a submitted prompt (deduplicated, in order), e.g. to call `prompts/get` /
 * `resources/read` on the server before running the model.
 */
export function getMcpReferences(
  prompt: Pick<PromptSubmitPayload, "tokens"> | { tokens?: readonly PromptToken[] },
): McpReferences {
  const result: McpReferences = { prompts: [], resources: [] };
  const seen = new Set<string>();
  for (const token of prompt.tokens ?? []) {
    const ref = readMcpData(token);
    if (!ref) continue;
    const key =
      ref.type === "prompt"
        ? `p:${ref.server ?? ""}:${ref.name}`
        : `r:${ref.server ?? ""}:${ref.uri}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (ref.type === "prompt") result.prompts.push(ref);
    else result.resources.push(ref);
  }
  return result;
}
