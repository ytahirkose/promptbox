import type {
  CommandToken,
  MentionToken,
  PasteToken,
  PromptAttachment,
  PromptSubmitPayload,
  PromptToken,
} from "../types.js";
import { isPasteAttachment, pasteAttachmentToToken } from "./paste.js";
import { cloneTokens, getDisplayText, serializeTokens } from "./tokens.js";

/** Payload for `onSubmit`: tray pastes are appended to the text, tokens are copies. */
export function buildSubmitPayload(
  editorTokens: readonly PromptToken[],
  attachments: readonly PromptAttachment[],
): PromptSubmitPayload {
  const tokens = cloneTokens(editorTokens);
  const editorText = serializeTokens(tokens);
  const inlinePastes = tokens.filter((t): t is PasteToken => t.kind === "paste");
  const trayPastes = attachments.filter(isPasteAttachment);
  const trayPasteTokens = trayPastes.map(pasteAttachmentToToken);

  let fullText = editorText;
  if (trayPastes.length > 0) {
    const trayBlock = trayPastes.map((p) => p.content).join("\n\n");
    if (editorText.length === 0) {
      fullText = trayBlock;
    } else if (/\s$/.test(editorText)) {
      fullText = `${editorText}${trayBlock}`;
    } else {
      fullText = `${editorText}\n\n${trayBlock}`;
    }
  }

  return {
    text: fullText,
    displayText: getDisplayText(tokens),
    tokens,
    mentions: tokens.filter((t): t is MentionToken => t.kind === "mention"),
    commands: tokens.filter((t): t is CommandToken => t.kind === "command"),
    pastes: [...inlinePastes, ...trayPasteTokens],
    attachments: [...attachments],
  };
}
