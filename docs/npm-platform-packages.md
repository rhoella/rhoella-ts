# Publishing the native platform packages (`rhoella-<platform>`)

The eight native platform packages (`rhoella-linux-x64-gnu`,
`-linux-x64-musl`, `-linux-arm64-gnu`, `-linux-arm64-musl`,
`rhoella-darwin-x64`, `-darwin-arm64`, `rhoella-win32-x64-msvc`,
`-win32-arm64-msvc`) are the `optionalDependencies` of the `rhoella`
package (rhoella/rhoella-ts#108). `release-napi.yml` builds and
publishes them, `release.yml` publishes `rhoella` after checking they
resolve, and `scripts/check-platform-packages.mjs` is the gate.

## Status (2026-12-31)

The eight names do **not exist on npm yet** (all 404): `npm i rhoella`
installs the main package only, npm skips the unresolved optional
dependencies, and the loader falls back loudly (`useNodeCldrData()`
prints one warning; UCA collation raises). `rhoella@0.3.77` was
published with `release.yml`'s `allow_missing_platforms=true` path.

Why it cannot be finished from CI alone: npm Trusted Publishing (OIDC,
what `release-napi.yml` and `release.yml` use — no npm token exists in
the repository) can publish only a package that **already exists** on
the registry and has a trusted publisher configured; `npm trust`
states the same prerequisite ("The package you're configuring must
already exist on the npm registry"). So the first publish of each of
the eight package names is an owner action with npm credentials + 2FA;
every release after that is fully automated by OIDC.

## The one-time owner steps

The dry-run workflow builds the eight packages for the current
`package.json` version (0.3.77) and uploads them as artifacts without
writing to the registry. Publishing them at that version makes the
already-published `rhoella@0.3.77` (whose `optionalDependencies` pin
0.3.77) pick the native addon up immediately.

1. Build the packages (no registry writes):

       gh workflow run release-napi.yml -R rhoella/rhoella-ts --ref main -f dry_run=true

   Wait for the run, then download the eight artifacts (each lands in
   `dist-napi/rhoella-<platform>/` with `package.json`, `README.md` and
   `rhoella.<platform>.node`):

       gh run download <run-id> -R rhoella/rhoella-ts -p 'rhoella-*' -D dist-napi

2. First-publish the eight packages with owner credentials (`npm login`
   with 2FA; npm publishes each directory using its `files` list):

       for d in dist-napi/rhoella-*/; do npm publish "$d" --access public; done

   (Any order; npm may prompt for an OTP per publish.)

3. Register the trusted publisher for each package (npm >= 11.15.0,
   logged in, 2FA; the package must exist — step 2):

       for p in linux-x64-gnu linux-x64-musl linux-arm64-gnu linux-arm64-musl \
                darwin-x64 darwin-arm64 win32-x64-msvc win32-arm64-msvc; do
         npm trust github "rhoella-$p" --repo rhoella/rhoella-ts --file release-napi.yml --allow-publish -y
       done

   Verify one: `npm trust list rhoella-darwin-arm64`.
   The workflow filename must be exactly `release-napi.yml` (the OIDC
   claim matches repository `rhoella/rhoella-ts` + workflow file, no
   environment). npm requires a newly created trust configuration to
   complete its first OIDC publish within 2 days — run the next patch's
   `release-napi.yml` (step 5 below) within that window.

4. Verify the native lane on each supported host:

       mkdir /tmp/rhoella-native && cd /tmp/rhoella-native
       npm init -y && npm i rhoella@0.3.77
       node -e "console.log(require('rhoella/node').napiStatus())"
       # { available: true, platform: 'darwin-arm64', package: 'rhoella-darwin-arm64', ... }

5. Next patch (fully automated, no owner token):

   - bump `package.json` version, run `node scripts/sync-napi-version.mjs`
     (syncs `npm/<platform>/package.json` + `optionalDependencies`),
     PR, merge;
   - `gh workflow run release-napi.yml -R rhoella/rhoella-ts --ref main`
     — builds all eight, smokes the native ones, publishes via OIDC,
     verifies resolution;
   - `gh workflow run release.yml -R rhoella/rhoella-ts --ref main`
     — without `allow_missing_platforms`: the gate verifies the eight
     platform packages are on the registry before `npm publish`;
   - tag + GitHub Release object as for every release.

## What the workflows do

- `release-napi.yml` (`workflow_dispatch`, input `dry_run`): `platforms`
  matrix builds each target on its own runner (`napi build --platform
  --release -p rhoella-napi --target <triple>`; zig for the cross
  Linux targets), runs `scripts/smoke-napi-install.mjs` on the native
  builds (main tarball + platform tarball in a scratch dir: the native
  outputs must equal the pure lane), and uploads `rhoella-<platform>`
  artifacts. `publish` downloads them, runs
  `node scripts/sync-napi-version.mjs --check`, publishes each
  directory (`npm publish <dir> --access public`, skipped when the
  package version is already on the registry so a re-run is safe), and
  verifies every `rhoella-<platform>@<version>` resolves on the
  registry. `dry_run=true` packages with `npm publish --dry-run` (no
  registry writes) and skips the registry verification.
- `release.yml` (`workflow_dispatch`, input `allow_missing_platforms`):
  builds the TS + browser + wasm output, runs
  `scripts/check-platform-packages.mjs` (every platform package for
  the version must answer `200` at
  `https://registry.npmjs.org/<name>/<version>`; `--allow-missing`
  downgrades the check to a warning and is passed only when
  `allow_missing_platforms=true`), the wasm export smoke, then
  `npm publish`.

## Local checks

    node scripts/sync-napi-version.mjs --check      # manifests + optionalDependencies match the root version
    node scripts/check-platform-packages.mjs        # exit 1 listing the missing platform packages
    node scripts/check-platform-packages.mjs --allow-missing
    actionlint .github/workflows/release-napi.yml .github/workflows/release.yml
