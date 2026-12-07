# Security Policy

## Supported Versions

Only the latest minor release (`1.x`) receives active security fixes.

| Version | Supported |
| :--- | :--- |
| `1.1.x` | Yes |
| `< 1.1` | Upgrade to latest `1.x` |

## Scope & Threat Model

`promptbox` is a zero-dependency client-side composer engine and React UI library. Security-sensitive boundaries include:

- **XSS & Unsanitized HTML Rendering:** `PromptBox` renders tokens and highlight overlays as plain React/DOM text nodes (`textContent`) — avoid passing untrusted raw HTML into custom `renderToken` callbacks without sanitization.
- **File & Paste Guardrails:** Always configure `maxFiles`, `maxFileSize`, and `accept` on untrusted user inputs, and validate uploaded blobs server-side before persistence.
- **Clipboard & IME Data:** Paste-to-chip content is stored as structured strings (`PromptAttachment`) and never evaluated as code.

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities.

Report privately via **ytahirkose@gmail.com** with:
- A minimal reproduction or proof-of-concept
- Affected version (`promptbox@x.y.z`) and runtime environment
- Any suggested remediation or patch

We aim to acknowledge reports within **48 hours** and provide a fix timeline shortly after triage.
