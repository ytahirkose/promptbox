// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Supply-chain invariants of the release and Pages workflows (plain-text checks, no YAML dependency).

function jobs(file: string): Record<string, string> {
  const text = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8");
  const body = text.slice(text.indexOf("\njobs:\n") + 7);
  const out: Record<string, string> = {};
  const re = /^ {2}([a-z0-9-]+):\n([\s\S]*?)(?=^ {2}[a-z0-9-]+:\n|(?![\s\S]))/gm;
  for (const m of body.matchAll(re)) out[m[1]!] = m[2]!;
  return out;
}

describe("release.yml", () => {
  const { build, publish } = jobs("release.yml");

  it("builds without any OIDC permission", () => {
    expect(build).toBeDefined();
    expect(build).not.toContain("id-token");
    expect(build).toContain("npm pack --ignore-scripts");
    expect(build).toContain("git merge-base --is-ancestor");
    expect(build).toMatch(/\*-\*\) dist_tag=next/);
  });

  it("publishes only the packed tarball, with scripts disabled", () => {
    expect(publish).toContain("id-token: write");
    expect(publish).toContain("environment: npm");
    expect(publish).toContain("needs: build");
    expect(publish).not.toMatch(/actions\/checkout|npm ci|npm install|npm run|npm test/);
    expect(publish).toMatch(/npm publish "\.\/promptbox-\$VERSION\.tgz" .*--ignore-scripts/);
    expect(publish).toContain('--tag "$DIST_TAG"');
    expect(publish).toContain("already on npm");
  });
});

describe("deploy-demo.yml", () => {
  const { build, deploy } = jobs("deploy-demo.yml");

  it("builds read-only and deploys without running repository code", () => {
    expect(build).not.toMatch(/pages: write|id-token/);
    expect(deploy).toContain("id-token: write");
    expect(deploy).not.toMatch(/actions\/checkout|run:/);
  });
});
