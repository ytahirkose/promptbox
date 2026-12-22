# Security Policy

## Supported Versions

Only the latest minor release (`1.x`) receives active security fixes.

| Version | Supported |
| :--- | :--- |
| `1.6.x` | Yes |
| `< 1.6` | Upgrade to latest `1.x` |

## Scope & Threat Model

`promptbox` is a zero-dependency client-side composer engine and React UI library. Security-sensitive boundaries include:

- **XSS & Unsanitized HTML Rendering:** `PromptBox` renders tokens and highlight overlays as plain React/DOM text nodes (`textContent`) — avoid passing untrusted raw HTML into custom `renderToken` callbacks without sanitization.
- **URL Allowlisting (`sanitizeUrl`, serializers, `<PromptBox.Attachments>`):** Attachment preview `<img>` elements and multimodal serializers (`toVercelAIMessage`, `toOpenAIContentParts`, `toAnthropicContentBlocks`) enforce an explicit protocol/MIME allowlist — rejecting `javascript:`, `vbscript:`, `file:`, `data:text/html`, `data:application/xhtml+xml`, `data:image/svg+xml`, and ASCII control-character obfuscation (e.g. `java\tscript:`). Serializers reject `blob:` URLs by default unless `allowBlobUrls: true` is opted in.
- **Untrusted text sent to models:** With `textAttachments: "inline"` (default) the serializers decode text attachments into the prompt. Decoding is bounded (`maxInlineTextChars`, only the needed prefix of a base64 payload is decoded) and invalid/binary bytes fall back to a placeholder, but the content is user input: treat it, like `payload.text`, as untrusted on the server (prompt injection). The `<file name="…" type="…">…</file>` wrapper is framing for the model, **not a security boundary**: attribute values are escaped and any `</file` in the content is rewritten to `<\/file` so a file cannot close the wrapper and pose as another attachment, but the model can still be steered by what the file says.
- **MCP metadata:** `mcpPromptsToTriggerItems` / `mcpResourcesToTriggerItems` treat server-provided names, titles and descriptions as untrusted: control, bidi and zero-width characters are stripped and lengths capped; names/URIs containing them, scheme-less URIs and `javascript:`/`vbscript:`/`data:` URIs are skipped. promptbox renders them as text (never HTML) and never fetches resource URIs; a custom `renderToken` must not turn a URI into a link without `sanitizeUrl`. `getMcpReferences()` returns what the client submitted: re-validate references against your own server-side MCP lists before calling the MCP server.
- **Uploads:** `uploadAttachments` only stores `http(s)` URLs that pass `sanitizeUrl`; the upload itself is your callback (no network calls inside promptbox).
- **Prototype Pollution Guard:** `cloneTokens()` and `deserializeDraft()` recursively strip `__proto__`, `constructor`, and `prototype` keys from token `meta` and `data` records and handle circular references safely.
- **File & Paste Guardrails:** Always configure `maxFiles`, `maxFileSize`, and `accept` on untrusted user inputs, and validate uploaded blobs server-side before persistence.
- **Clipboard, IME & Dictation Data:** Paste-to-chip content and voice transcripts are stored as structured strings and never evaluated as code. `createWebSpeechDictation` detaches all `SpeechRecognition` listeners on `stop()`, `abort()`, `onend`, and component unmount.

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities.

Report privately via **ytahirkose@gmail.com** with:
- A minimal reproduction or proof-of-concept
- Affected version (`promptbox@x.y.z`) and runtime environment
- Any suggested remediation or patch

We aim to acknowledge reports within **48 hours** and provide a fix timeline shortly after triage.
