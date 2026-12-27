import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/** Writes dist/sw.js: which files make up the app, and a version that changes with any of them. */
const offline = (): Plugin => ({
  name: "offline",
  apply: "build",
  generateBundle(_options, bundle) {
    const files = ["/", ...Object.keys(bundle).filter((f) => f !== "index.html").map((f) => `/${f}`), "/icon.svg", "/icon-192.png", "/manifest.webmanifest"].sort();
    const page = bundle["index.html"];
    const version = createHash("sha256").update(files.join()).update(page && "source" in page ? String(page.source) : "").digest("hex").slice(0, 12);
    this.emitFile({ type: "asset", fileName: "sw.js", source: readFileSync("client/sw.js", "utf8").replace("__VERSION__", version).replace("__FILES__", JSON.stringify(files)) });
  },
});

export default defineConfig({
  root: "client",
  plugins: [react(), offline()],
  // On Windows Vite climbs out of this folder, finds the old version's Tailwind settings at the top of the repository and fails
  css: { postcss: {} },
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0 },
});
