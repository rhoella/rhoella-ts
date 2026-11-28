# rhoella-ts

The TypeScript port of [rhoella](https://github.com/rhoella/rhoella) —
a minimal Fluent (FTL) engine for Metanorma (from the Greek ῥοία: the
flow). The engine core (`src/index.ts`) has no platform APIs and is
wasm-deployable; Node filesystem loading lives in `src/node.ts`.
Conformance contract: the vendored `testsuite/` snapshots
rhoella/rhoella's testsuite at a pinned ref; CI re-verifies the
snapshot against the SSOT and runs the parity + conformance suites.

    npm test
