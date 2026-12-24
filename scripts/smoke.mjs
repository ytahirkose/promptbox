// Dist smoke test (no test runner): runs on every Node version in `engines`.
// Usage: npm run build && node scripts/smoke.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const esm = await import("promptbox");
const esmReact = await import("promptbox/react");
const cjs = require("promptbox");
const cjsReact = require("promptbox/react");
const esmAgent = await import("promptbox/dom2mcp");
const cjsAgent = require("promptbox/dom2mcp");

for (const [name, mod] of [
  ["esm", esm],
  ["cjs", cjs],
]) {
  for (const key of [
    "createPromptEngine",
    "toVercelAIUIMessage",
    "toVercelAIMessage",
    "toOpenAIContentParts",
    "toOpenAIResponsesContent",
    "toAnthropicContentBlocks",
    "readAttachmentsAsDataUrls",
    "uploadAttachments",
    "mcpPromptsToTriggerItems",
    "mcpResourcesToTriggerItems",
    "getMcpReferences",
    "inferMimeTypeFromName",
    "sanitizeUrl",
  ]) {
    assert.equal(typeof mod[key], "function", `${name}: missing ${key}`);
  }
}
for (const [name, mod] of [
  ["esm", esmReact],
  ["cjs", cjsReact],
]) {
  assert.equal(typeof mod.PromptBox, "object", `${name}: PromptBox`);
  assert.equal(mod.PromptBox.Input.displayName, "PromptBox.Input", `${name}: displayName`);
  assert.equal(typeof mod.usePromptBox, "function", `${name}: usePromptBox`);
  assert.equal(typeof mod.PromptBox.SubmitButton, "object", `${name}: SubmitButton`);
}

for (const { registerPromptTools } of [esmAgent, cjsAgent]) {
  const names = [];
  const bridge = { registerTool: (tool) => names.push(tool.name) && (() => names.pop()) };
  const unregister = registerPromptTools(bridge, esm.createPromptEngine());
  assert.ok(names.includes("prompt_submit"));
  unregister();
  assert.equal(names.length, 0);
}

// React Server Components: the directive must be the very first bytes.
for (const file of ["react.js", "react.cjs"]) {
  const code = readFileSync(new URL(`../dist/${file}`, import.meta.url), "utf8");
  assert.ok(code.startsWith('"use client";'), `${file}: "use client" is not at byte 0`);
}

// Engine round trip.
const engine = esm.createPromptEngine({
  triggers: [{ char: "/", items: esm.mcpPromptsToTriggerItems([{ name: "review" }]) }],
});
engine.setText("/rev", 4);
engine.selectTriggerItem(engine.getSnapshot().triggerItems[0]);
engine.insertText("this");
const submitted = engine.submit();
assert.equal(submitted.text, "/review this");
assert.equal(esm.getMcpReferences(submitted).prompts[0].name, "review");

// Serializers with a Blob (Node 18 has no global File).
const blob = new Blob(["hello"], { type: "text/plain" });
const ready = await esm.readAttachmentsAsDataUrls({
  text: "x",
  attachments: [{ id: "a", kind: "file", name: "n.txt", type: "text/plain", size: 5, file: blob }],
});
assert.deepEqual(esm.toVercelAIUIMessage(ready).parts[1], {
  type: "text",
  text: '<file name="n.txt" type="text/plain">\nhello\n</file>',
});
assert.equal(cjs.toAnthropicContentBlocks(ready)[1].source.data, "hello");

// SSR of every subcomponent (CJS + ESM React entry).
const React = require("react");
const { renderToString } = require("react-dom/server");
const h = React.createElement;
for (const { PromptBox } of [cjsReact, esmReact]) {
  const html = renderToString(
    h(
      PromptBox,
      { accept: "image/*", newlineOnTouchEnter: true, pasteFilesWithText: "prefer-text" },
      h(PromptBox.Attachments),
      h(PromptBox.HighlightOverlay),
      h(PromptBox.Input, { "aria-label": "prompt" }),
      h(PromptBox.Trigger, { char: "@" }),
      h(PromptBox.Popover, { portal: true }),
      h(PromptBox.TokenPreview, { portal: true }),
      h(PromptBox.SubmitButton),
      h(PromptBox.AttachButton),
      h(PromptBox.VoiceButton),
      h(PromptBox.StopButton),
    ),
  );
  assert.match(html, /data-promptbox-submit="true"/);
  assert.doesNotMatch(html, /newlineontouchenter|pastefileswithtext/i);
}

console.log(`promptbox dist smoke OK on Node ${process.versions.node}`);
