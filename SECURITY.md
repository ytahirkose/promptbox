# Security Policy

## Supported Versions

Security fixes go into the latest `1.x` release.

| Version | Supported |
| :--- | :--- |
| `1.8.x` (latest patch) | Yes |
| `< 1.8` | Upgrade to latest `1.x` |

## Scope & Threat Model

promptbox runs in the browser. It makes no network requests, has no telemetry and does not use `eval` or `innerHTML`. Voice input uses the speech recognition of the browser, and some browsers send the audio to a server of their vendor. What it does with untrusted input:

- **XSS & Unsanitized HTML Rendering:** `PromptBox` renders tokens and highlight overlays as plain React/DOM text nodes (`textContent`) — avoid passing untrusted raw HTML into custom `renderToken` callbacks without sanitization.
- **URL Allowlisting (`sanitizeUrl`, serializers, `<PromptBox.Attachments>`):** Attachment preview `<img>` elements and multimodal serializers (`toVercelAIMessage`, `toOpenAIContentParts`, `toAnthropicContentBlocks`) enforce an explicit protocol/MIME allowlist — rejecting `javascript:`, `vbscript:`, `file:`, `data:text/html`, `data:application/xhtml+xml`, `data:image/svg+xml`, and ASCII control-character obfuscation (e.g. `java\tscript:`). Serializers reject `blob:` URLs by default unless `allowBlobUrls: true` is opted in.
- **Untrusted text sent to models:** With `textAttachments: "inline"` (default) the serializers decode text attachments into the prompt. Decoding is bounded (`maxInlineTextChars`, only the needed prefix of a base64 payload is decoded) and invalid/binary bytes fall back to a placeholder, but the content is user input: treat it, like `payload.text`, as untrusted on the server (prompt injection). The `<file name="…" type="…">…</file>` wrapper is framing for the model, **not a security boundary**: attribute values are escaped and a closing `</file` in the content is rewritten to `<\/file` (any case; ASCII or fullwidth `<` `/` `file`, i.e. `＜` `﹤` / `／` `⁄` `∕` `⧸` / `ｆｉｌｅ`; with whitespace, C1 controls or any default-ignorable code point around the slash or inside the word; 7-bit ANSI escape sequences and C1 control characters are removed first), so a file cannot close the wrapper and pose as another attachment. Homoglyphs, combining marks and non-default-ignorable format characters are not covered. HTML entities such as `&lt;/file&gt;` are left as they are: the wrapper is plain text, not markup, so an entity does not close it. Attachment names are single-line wherever promptbox emits them (placeholders, wrapper attribute, document titles, `filename` fields): control and bidi characters and U+2028/U+2029 become spaces, other invisible characters are removed (except ZWNJ/ZWJ and U+FE0E/U+FE0F), and `[` `]` become `(` `)` inside `[Attached file: …]` placeholders. The model can still be steered by what the file says.
- **MCP metadata:** `mcpPromptsToTriggerItems` / `mcpResourcesToTriggerItems` treat server-provided names, titles and descriptions as untrusted: control and bidi characters become spaces, Unicode tag characters (U+E0000–E007F, "ASCII smuggling") and every other default-ignorable code point (zero-width space, soft hyphen, fillers, invisible operators, …) are removed from titles and descriptions, except ZWNJ/ZWJ and U+FE0E/U+FE0F, which scripts and emoji need, lengths are capped and at most 64 arguments are kept per prompt; names/URIs containing any default-ignorable code point, ZWNJ/ZWJ and variation selectors included (checked per code point), scheme-less URIs and `javascript:`/`vbscript:`/`data:` URIs are skipped. promptbox renders them as text (never HTML) and never fetches resource URIs; a custom `renderToken` must not turn a URI into a link without `sanitizeUrl`. `getMcpReferences()` returns what the client submitted: re-validate references against your own server-side MCP lists before calling the MCP server.
- **Denial of service from untrusted text:** paste classification, trigger detection, MCP list mapping and `sanitizeUrl` run in linear time on adversarial input (regression-tested with 40k–100k character / 6k item inputs). Inline text decoding copies at most a bounded prefix of a data URL.
- **Uploads:** `uploadAttachments` only stores `http(s)` URLs that pass `sanitizeUrl`; the upload itself is your callback (no network calls inside promptbox).
- **Prototype Pollution Guard:** `cloneTokens()` and `deserializeDraft()` recursively strip `__proto__`, `constructor`, and `prototype` keys from token `meta` and `data` records and handle circular references safely.
- **File & Paste Guardrails:** Always configure `maxFiles`, `maxFileSize`, and `accept` on untrusted user inputs, and validate uploaded blobs server-side before persistence.
- **Clipboard, IME & Dictation Data:** Paste-to-chip content and voice transcripts are stored as structured strings and never evaluated as code. `createWebSpeechDictation` detaches all `SpeechRecognition` listeners on `stop()`, `abort()`, `onend`, and component unmount.

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities.

Report privately through **GitHub private vulnerability reporting**
(https://github.com/ytahirkose/promptbox/security/advisories/new) or by email to
**ytahirkose@gmail.com**, with:
- A minimal reproduction or proof-of-concept
- Affected version (`promptbox@x.y.z`) and runtime environment
- Any suggested remediation or patch

This project has one maintainer. Expect a first answer within a week.

## Supply chain

- Zero runtime dependencies. Releases are published from GitHub Actions with npm trusted publishing (OIDC) and carry npm provenance (see `RELEASING.md`). Exceptions: 1.8.0, 1.7.0 and earlier versions have no provenance. The publish job only receives the packed tarball: no dependency install or build runs in the job that holds the OIDC token; CI runs `npm audit` and `npm audit signatures`.
- GitHub Actions are pinned by commit SHA; Dependabot updates them and dev dependencies with a 7-day cooldown.
