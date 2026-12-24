// Drives examples/agent-composer in a real browser with the CLIs of dom2mcp and layout-scan.
// Usage: npm run build && node scripts/check-example.mjs   (needs Chrome, Chromium or Edge)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsdown";

const root = fileURLToPath(new URL("..", import.meta.url));
const example = path.join(root, "examples/agent-composer");
const outDir = await mkdtemp(path.join(tmpdir(), "promptbox-example-"));

function run(bin, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, "node_modules", bin), ...args]);
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("close", (code) => resolve({ code, out, err }));
  });
}
async function binOf(name) {
  const { bin } = JSON.parse(await readFile(path.join(root, "node_modules", name, "package.json")));
  return path.join(name, bin[name]);
}
const [DOM2MCP, LAYOUT_SCAN] = await Promise.all(["dom2mcp", "layout-scan"].map(binOf));

const server = createServer(async (req, res) => {
  const file = new URL(req.url, "http://x").pathname === "/main.js" ? "main.js" : "index.html";
  res.setHeader("content-type", file === "main.js" ? "text/javascript" : "text/html");
  res.end(await readFile(path.join(outDir, file)));
});

try {
  await build({
    config: false,
    cwd: root,
    entry: { main: path.join(example, "main.tsx") },
    outDir,
    format: "esm",
    platform: "browser",
    fixedExtension: false,
    dts: false,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": '"production"' },
    deps: { alwaysBundle: [/./], onlyBundle: false },
  });
  await cp(path.join(example, "index.html"), path.join(outDir, "index.html"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const agent = async () => {
    const list = await run(DOM2MCP, ["list", url, "--json"]);
    assert.equal(list.code, 0, list.err);
    for (const name of ["prompt_read", "prompt_write", "prompt_submit"]) {
      assert.ok(list.out.includes(`"${name}"`), `dom2mcp list: ${name} is missing`);
    }
    const args = JSON.stringify({ trigger: "@", value: "src/core/engine.ts" });
    const call = await run(DOM2MCP, ["call", url, "prompt_add_reference", args]);
    assert.equal(call.code, 0, call.err);
    assert.ok(call.out.includes("@engine.ts"), call.out);
    return "agent tools: ok";
  };

  const layout = async (state) => {
    const page = state ? `${url}?state=${state}` : url;
    const { code, out, err } = await run(LAYOUT_SCAN, ["check", page, "--check-a11y"]);
    assert.equal(code, 0, `layout of ${page}\n${out}${err}`);
    return `layout ${state || "start"}: ok`;
  };

  const results = await Promise.allSettled([
    agent(),
    ...["", "menu", "paste", "approval"].map(layout),
  ]);
  for (const result of results) console.log(result.value ?? String(result.reason?.message));
  if (results.some((result) => result.status === "rejected")) process.exitCode = 1;
} finally {
  server.closeAllConnections();
  server.close();
  await rm(outDir, { recursive: true, force: true });
}
