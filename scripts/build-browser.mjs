// The browser artifact: one ESM file of the pure engine (rhoella-ts#19).
// The napi loader is Node-only (node:module, createRequire) — in browser
// builds it resolves to a stub that throws the same error the real loader
// throws without a built addon, so every call site takes the pure path
// exactly as it does in Node without the addon. Nothing else in the core
// leaves the platform line.
import { readFileSync, mkdirSync, statSync } from "node:fs";
import { build } from "esbuild";

const stub = readFileSync(new URL("./native.browser-stub.js", import.meta.url), "utf-8");

const result = await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: "dist/browser/rhoella.js",
  sourcemap: true,
  metafile: true,
  logLevel: "info",
  plugins: [
    {
      name: "native-loader-stub",
      setup(build) {
        build.onLoad({ filter: /src[/\\]native\.ts$/ }, () => ({
          contents: stub,
          loader: "ts",
          resolveDir: "src",
        }));
      },
    },
  ],
});

const out = statSync("dist/browser/rhoella.js").size;
mkdirSync("dist/browser", { recursive: true });
const kb = (result.metafile.inputs ? Object.keys(result.metafile.inputs).length : 0);
console.log(`build-browser: dist/browser/rhoella.js (${out} bytes from ${kb} inputs)`);
