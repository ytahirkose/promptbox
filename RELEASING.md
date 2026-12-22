# Releasing promptbox

Releases are published from GitHub Actions with **npm trusted publishing** (OIDC).
No long-lived `NPM_TOKEN` is stored anywhere; npm attaches a provenance attestation
to every version published this way.

## One-time setup (maintainer)

1. npmjs.com → `promptbox` → Settings → **Trusted publisher** → GitHub Actions:
   repository `ytahirkose/promptbox`, workflow `release.yml`, environment `npm`.
2. Then set **Publishing access** to "Require two-factor authentication and disallow tokens".
3. GitHub → Settings → Environments → create `npm` (optionally with required reviewers).

## Each release

1. Update `CHANGELOG.md` and bump the version everywhere it appears
   (`package.json`/`package-lock.json` via `npm version X.Y.Z --no-git-tag-version`,
   `README.md`, `AGENTS.md`, `llms.txt`, `llms-full.txt`, `demo/index.html`).
2. Merge to `main` with CI green.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. `release.yml` checks the tag matches `package.json`, requires npm ≥ 11.5.1,
   verifies registry signatures, runs `prepublishOnly` (typecheck, type tests, lint,
   tests, build, dist smoke) and publishes.
5. Check the provenance badge on https://www.npmjs.com/package/promptbox.

Manual `npm publish` from a laptop still works as a fallback (it has no provenance),
but should not be needed once trusted publishing is configured.

## Supported Node.js versions

`engines.node` is `>=18`. CI runs the full suite on Node 20, 22, 24 and 26 and a dist
smoke test on Node 18. Node 18 and 20 are end-of-life upstream; they stay in the
declared range (narrowing `engines` would be a breaking change) and will be dropped
in the next major release.
