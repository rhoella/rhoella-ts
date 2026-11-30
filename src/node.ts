/**
 * Node entry: filesystem-backed resource loading for the rhoella core.
 * The core (index.ts) has no platform APIs and stays deployable to
 * wasm and browser runtimes.
 */
import * as fs from "node:fs";
import { Bundle } from "./index.js";

export function loadResource(path: string): Bundle {
  return new Bundle().addResource(fs.readFileSync(path, "utf-8"));
}
