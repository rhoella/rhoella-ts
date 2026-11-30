#!/bin/sh
# Pack-and-smoke CI gate: npm pack (which builds via prepack), install
# the tarball in a scratch dir, and run a plain require() and a plain
# import() of both entry points. Packaging regressions must fail here,
# before any publish.
set -eu
cd "$(dirname "$0")/.."
tgz=$(npm pack --silent | tail -n 1)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cp "$tgz" scripts/smoke-cjs.cjs scripts/smoke-esm.mjs "$scratch/"
cd "$scratch"
npm init --yes >/dev/null
npm install --no-audit --no-fund --silent "./$tgz"
echo "== plain require() (CJS) =="
node smoke-cjs.cjs
echo "== plain import() (ESM) =="
node smoke-esm.mjs
echo "pack smoke: OK"
