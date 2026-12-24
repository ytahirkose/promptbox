import { defineConfig } from "tsdown";

// The `"use client"` directive of src/react/index.ts is kept at byte 0 of dist/react.{js,cjs};
// scripts/smoke.mjs checks it.
export default defineConfig({
  entry: {
    index: "src/index.ts",
    dom2mcp: "src/dom2mcp/index.ts",
    react: "src/react/index.ts",
  },
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "es2022",
  tsconfig: "tsconfig.build.json",
  dts: true,
  // Not published ("files" in package.json) and not referenced from the code.
  sourcemap: "hidden",
  clean: true,
  minify: true,
  treeshake: true,
  fixedExtension: false,
  deps: { neverBundle: ["react", "react-dom"] },
});
