/**
 * Compile-only checks (`npm run typecheck:types`): the documented serializer
 * snippets must type-check against the real Vercel AI SDK types. `ai` and
 * `@ai-sdk/react` are devDependencies only and never enter the bundle.
 */

import type { UseChatHelpers } from "@ai-sdk/react";
import type { CreateUIMessage, ModelMessage, UIMessage, UserModelMessage } from "ai";
import {
  type PromptSubmitPayload,
  readAttachmentsAsDataUrls,
  toVercelAIMessage,
  toVercelAIUIMessage,
  uploadAttachments,
  type VercelAIMessage,
  type VercelAIUserMessage,
} from "../src/index.js";

declare const payload: PromptSubmitPayload;
declare const sendMessage: UseChatHelpers<UIMessage>["sendMessage"];

export async function readmeQuickStart(): Promise<void> {
  // README Quick Start / GUIDE useChat recipe.
  await sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(payload)));
  await sendMessage(toVercelAIUIMessage(payload, { id: "m1", metadata: { source: "composer" } }));
  const ui: CreateUIMessage<UIMessage> = toVercelAIUIMessage(payload);
  void ui;
}

export async function serverModelMessages(): Promise<ModelMessage[]> {
  // README: streamText({ messages: [toVercelAIMessage(ready)] })
  const ready = await readAttachmentsAsDataUrls(payload);
  const messages: ModelMessage[] = [toVercelAIMessage(ready, { includeContext: true })];
  const user: UserModelMessage = toVercelAIMessage(ready, { imagePart: "file" });
  messages.push(user, toVercelAIMessage(ready, { role: "user" }));
  return messages;
}

export async function uploads(): Promise<void> {
  const hosted = await uploadAttachments(payload, async (att) => `https://cdn.example/${att.id}`);
  const ok: PromptSubmitPayload = hosted;
  void ok;
}

// Pre-1.6 annotations keep compiling.
export const legacy: VercelAIMessage = toVercelAIMessage(payload);
export const legacyAssistant: VercelAIMessage = toVercelAIMessage(payload, { role: "assistant" });
export const narrowed: VercelAIUserMessage = toVercelAIMessage(payload);
declare const dynamicRole: "user" | "assistant" | "system";
export const dynamic: VercelAIMessage = toVercelAIMessage(payload, { role: dynamicRole });

// @ts-expect-error a non-user role does not narrow to the user message type
export const wrong: VercelAIUserMessage = toVercelAIMessage(payload, { role: "assistant" });
