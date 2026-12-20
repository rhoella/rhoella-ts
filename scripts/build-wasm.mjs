// The WebAssembly core shipped inside the rhoella package as rhoella/wasm:
// crates/wasm (wasm-bindgen, web target) built into dist/wasm.
import { execFileSync } from "node:child_process";
import { unlinkSync } from "node:fs";

execFileSync(
  "wasm-pack",
  ["build", "crates/wasm", "--target", "web", "--out-dir", "../../dist/wasm"],
  { stdio: "inherit" },
);
// wasm-pack writes a `*` .gitignore in the out dir (it would hide the
// built files from the npm tarball) and a nested package.json naming a
// separate rhoella-wasm package; this is a subpath export of rhoella.
for (const stray of ["dist/wasm/.gitignore", "dist/wasm/package.json"]) {
  try {
    unlinkSync(stray);
  } catch {
    // not written
  }
}
