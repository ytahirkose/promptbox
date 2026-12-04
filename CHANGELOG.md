# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-04

### Added
- Zero-dependency linear token stream engine (`insertText`, `insertToken`, `deleteBackward`, `removeToken`, `expandPasteToken`, `serializeTokens`).
- Smart Paste-Collapse (`analyzePaste`) with automatic `JSON`, `Code`, `Log`, and `Pasted text` classification plus clipboard/drop file extraction (`extractFilesFromClipboard`).
- Boundary-safe trigger detection (`detectActiveTrigger`) ignoring inline punctuation like `user@example.com` and zero-dep ranked fuzzy matcher (`fuzzyFilterItems`).
- Bounded `UndoStack` (preserving atomic chips and collapsed paste tokens) and terminal-style `PromptHistory` with draft preservation.
- Framework-agnostic `createPromptEngine` / `PromptEngine` compatible with `useSyncExternalStore` and stale-guarded async trigger providers.
- React 18/19 headless bindings (`usePromptBox`, `PromptBox`, `PromptBox.Input`, `PromptBox.Trigger`, `PromptBox.Popover`, `PromptBox.Attachments`, `PromptBox.Chip`) with full IME/CJK composition safety and ARIA combobox/listbox semantics.
- Full SSR safety (`renderToString` compatible, `"use client"` on React entrypoint).
