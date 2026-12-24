// The body reader's engine is served by this app, so no photo and no request leaves for another company.
import { cpSync, mkdirSync } from "node:fs";
const from = "node_modules/@mediapipe/tasks-vision/wasm";
const to = "client/public/vendor/mediapipe";
mkdirSync(to, { recursive: true });
for (const file of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) cpSync(`${from}/${file}`, `${to}/${file}`);
