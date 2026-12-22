import { readFile, writeFile } from "node:fs/promises";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    react: "src/react/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  minify: true,
  splitting: false,
  treeshake: true,
  external: ["react", "react-dom"],
  async onSuccess() {
    for (const file of ["dist/react.js", "dist/react.cjs"]) {
      const content = await readFile(file, "utf8");
      if (!content.startsWith('"use client";')) {
        await writeFile(file, `"use client";\n${content}`, "utf8");
        // The directive adds a line before the generated code: shift the sourcemap by one line.
        const mapFile = `${file}.map`;
        const map = JSON.parse(await readFile(mapFile, "utf8")) as { mappings: string };
        map.mappings = `;${map.mappings}`;
        await writeFile(mapFile, JSON.stringify(map), "utf8");
      }
    }
  },
});
