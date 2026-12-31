# Security policy

This repository ships the `rhoella` npm package (the TypeScript port of
rhoella, including the `rhoella/wasm` WebAssembly core and the optional
native platform packages `rhoella-<platform>`).

## Supported versions

Security fixes are released as patch versions of the current release
line (currently `0.3.x`). Use the latest published version from npm.

| Version | Supported |
| ------- | --------- |
| latest `0.3.x` | yes |
| older releases | no — please upgrade |

## Reporting a vulnerability

Please report security issues **privately** through GitHub's private
vulnerability reporting:

<https://github.com/rhoella/rhoella-ts/security/advisories/new>

Do not open a public issue, discussion or pull request for a suspected
vulnerability. Include what you can of:

- the affected package and version,
- a reproduction (input, script or test case),
- the impact you believe it has,
- any suggested fix.

We aim to acknowledge a report within a week, confirm the impact, and
coordinate disclosure and a patched release with you.

## Supply chain

- **Build provenance (SLSA)**: release tarballs are attested with
  `actions/attest-build-provenance` in `.github/workflows/release.yml`;
  verify a downloaded tarball with
  `gh attestation verify rhoella-<version>.tgz --repo rhoella/rhoella-ts`.
- **No long-lived publish tokens**: npm releases use Trusted Publishing
  (OIDC); the native platform packages are published by
  `.github/workflows/release-napi.yml` the same way.
- **OpenSSF Scorecard**: `.github/workflows/scorecard.yml` runs weekly
  and publishes the result to the Scorecard API.
- **Sealed locale data**: the optional CLDR data package
  (`rhoella-cldr`) verifies every artifact's SHA-256 against its sealed
  manifest before use; see the
  [rhoella-cldr repository](https://github.com/rhoella/rhoella-cldr).
- **No runtime network access or ICU dependency**: the engine is pure
  TypeScript + an optional WebAssembly/native core; locale data is
  loaded only from the configured package path or the verified
  on-demand loader.
