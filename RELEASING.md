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
3. Tag and push **right after the merge**: `git tag vX.Y.Z && git push origin vX.Y.Z`.
   The merge also redeploys the demo (`deploy-demo.yml`), which loads
   `https://esm.sh/promptbox@X.Y.Z`; that URL only works once the version is on npm.
   The release workflow requires the tagged commit to be on `origin/main`, so the
   version cannot be published before the merge: keep the gap short, and if the demo
   was deployed before the publish finished, re-run "Deploy Demo to GitHub Pages"
   (workflow_dispatch) afterwards.
4. `release.yml` runs two jobs:
   - `build` (read-only, no OIDC token): checks the tag equals `v` + `package.json`
     version and that the tagged commit is on `origin/main`, runs `npm ci`,
     `npm audit signatures`, typecheck, type tests, lint, tests, build and the dist smoke
     test, then `npm pack` and uploads the tarball.
   - `publish` (`environment: npm`, `id-token: write`): checks out nothing and installs
     nothing; requires npm ≥ 11.5.1, skips with a notice if the version is already on
     npm, and runs `npm publish <tarball> --provenance --ignore-scripts`. Versions with a
     pre-release suffix (`1.7.0-rc.1`) go to the `next` dist-tag, never `latest`.
5. Check the provenance badge on https://www.npmjs.com/package/promptbox.

Manual `npm publish` from a laptop still works as a fallback (it has no provenance),
but should not be needed once trusted publishing is configured.

## Supported Node.js versions

`engines.node` is `>=18`. CI runs the full suite on Node 22, 24 and 26 (the dev
toolchain needs Node 22+) and a dist smoke test on Node 18 and 20. Node 18 and 20 are end-of-life upstream; they stay in the
declared range (narrowing `engines` would be a breaking change) and will be dropped
in the next major release.
