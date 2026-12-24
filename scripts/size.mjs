// Raw + gzip size of each entry point, including the chunks it imports. Fails above the budget.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dist = new URL("../dist/", import.meta.url);

function collect(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const code = readFileSync(new URL(file, dist), "utf8");
  for (const [, dep] of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+)["']/g))
    collect(dep, seen);
  return seen;
}

/** gzip bytes; raise a limit on purpose, not by accident */
const BUDGET = { "index.js": 24_000, "react.js": 28_500, "dom2mcp.js": 3_600 };

for (const [entry, limit] of Object.entries(BUDGET)) {
  let raw = 0;
  let gzip = 0;
  for (const file of collect(entry)) {
    const content = readFileSync(new URL(file, dist));
    raw += content.length;
    gzip += gzipSync(content).length;
  }
  console.log(`dist/${entry} (with chunks) raw: ${raw} gzip: ${gzip} (limit ${limit})`);
  if (gzip > limit) process.exitCode = 1;
}
