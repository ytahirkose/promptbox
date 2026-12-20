# Security Policy

## Supported Versions

Only the latest minor release (`1.x`) receives active security fixes.

| Version | Supported |
| :--- | :--- |
| `1.4.x` | Yes |
| `< 1.4` | Upgrade to latest `1.x` |

## Scope & Threat Model

`promptbox` is a zero-dependency client-side composer engine and React UI library. Security-sensitive boundaries include:

- **XSS & Unsanitized HTML Rendering:** `PromptBox` renders tokens and highlight overlays as plain React/DOM text nodes (`textContent`) — avoid passing untrusted raw HTML into custom `renderToken` callbacks without sanitization.
- **URL Allowlisting (`sanitizeUrl`, serializers, `<PromptBox.Attachments>`):** Attachment preview `<img>` elements and multimodal serializers (`toVercelAIMessage`, `toOpenAIContentParts`, `toAnthropicContentBlocks`) enforce an explicit protocol/MIME allowlist — rejecting `javascript:`, `vbscript:`, `file:`, `data:text/html`, `data:application/xhtml+xml`, `data:image/svg+xml`, and ASCII control-character obfuscation (e.g. `java\tscript:`). Serializers reject `blob:` URLs by default unless `allowBlobUrls: true` is opted in.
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
