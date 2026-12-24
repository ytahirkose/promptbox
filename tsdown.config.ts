import { readFile, writeFile } from "node:fs/promises";
import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    react: "src/react/index.ts",
  },
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "es2022",
  dts: true,
  sourcemap: true,
  clean: true,
  minify: true,
  treeshake: true,
  fixedExtension: false,
  deps: { neverBundle: ["react", "react-dom"] },
  async onSuccess() {
    for (const file of ["dist/react.js", "dist/react.cjs"]) {
      const content = await readFile(file, "utf8");
      if (!content.startsWith('"use client";')) {
        await writeFile(file, `"use client";\n${content}`, "utf8");
        const mapFile = `${file}.map`;
        const map = JSON.parse(await readFile(mapFile, "utf8")) as { mappings: string };
        map.mappings = `;${map.mappings}`;
        await writeFile(mapFile, JSON.stringify(map), "utf8");
      }
    }
  },
});
