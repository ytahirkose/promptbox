/**
 * A chat composer (promptbox) that a browser agent can use (dom2mcp), with a live layout check
 * during development (layout-scan). `npm run check:example` drives it in a real browser.
 *
 * `?state=menu` and `?state=approval` open the suggestion list and the approval dialog, so that
 * these states are checked as well.
 */
import { AgentGuard, AgentProvider, useAgentBridge } from "dom2mcp/react";
import { startLayoutScan } from "layout-scan";
import { registerPromptTools } from "promptbox/dom2mcp";
import { PromptBox, usePromptBoxContext } from "promptbox/react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const params = new URLSearchParams(location.search);
const FILES = [
  { id: "1", label: "engine.ts", value: "src/core/engine.ts", description: "State engine" },
  { id: "2", label: "PromptBox.tsx", value: "src/react/PromptBox.tsx", description: "React UI" },
];
const PASTE = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join("\n");

function AgentTools() {
  const bridge = useAgentBridge();
  const { engine } = usePromptBoxContext();
  useEffect(() => registerPromptTools(bridge, engine), [bridge, engine]);

  useEffect(() => {
    const state = params.get("state");
    if (state === "menu") engine.openTrigger("@");
    if (state === "approval") {
      engine.setText("Summarize the open issues");
      void bridge.callTool("prompt_submit", { text: "Summarize the open issues" });
    }
    if (state === "paste") engine.paste(PASTE);
  }, [bridge, engine]);
  return null;
}

function App() {
  const [sent, setSent] = useState<string[]>([]);
  return (
    <main>
      <h1>Agent-ready composer</h1>
      <PromptBox
        className="composer"
        accept=".txt,.md"
        triggers={[{ char: "@", items: FILES }]}
        onSubmit={(payload) => setSent((list) => [...list, payload.text])}
      >
        <AgentTools />
        <PromptBox.Attachments />
        <div className="editor">
          <PromptBox.HighlightOverlay className="text" />
          <PromptBox.Input className="text input" aria-label="Prompt" minRows={2} maxRows={8} />
        </div>
        <div className="actions">
          <PromptBox.AttachButton>Attach</PromptBox.AttachButton>
          <PromptBox.Trigger char="@" />
          <PromptBox.SubmitButton />
        </div>
        <PromptBox.Popover portal className="popover" />
      </PromptBox>
      <ol data-sent>
        {sent.map((text, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list only grows
          <li key={i}>{text}</li>
        ))}
      </ol>
      <AgentGuard />
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <AgentProvider options={{ approvalTimeoutMs: 15_000 }}>
      <App />
    </AgentProvider>,
  );
}
// The live overlay is a development tool; the automated check does not need it.
if (params.has("scan")) startLayoutScan();
