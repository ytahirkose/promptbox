/** `registerPromptTools` must accept the real dom2mcp bridge without a cast. */

import { type AgentBridge, createAgentBridge } from "dom2mcp";
import { registerPromptTools } from "../src/dom2mcp/index.js";
import { createPromptEngine } from "../src/index.js";

const bridge: AgentBridge = createAgentBridge();
export const unregister: () => void = registerPromptTools(bridge, createPromptEngine(), {
  tools: ["read", "write"],
});
