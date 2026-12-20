import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { serviceWorkerSource } from "./pwa.ts";

const publicAssets = [
  "manifest.webmanifest",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable.png",
];
const publicFiles = new Set(["index.html", "sw.js", "CNAME", ...publicAssets]);

export function assertPublicOutput(directory: string): void {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && publicFiles.has(entry.name)) continue;
    if (entry.isDirectory() && entry.name === "assets") {
      const assets = readdirSync(path.join(directory, entry.name), { withFileTypes: true });
      if (
        assets.every(
          (asset) => asset.isFile() && /^[\w.-]+-[\w-]{8,}\.(?:js|css)$/.test(asset.name),
        )
      )
        continue;
    }
    throw new Error(
      `Unexpected build output: ${path.join(directory, entry.name)}. Move private files before building.`,
    );
  }
}

export function offlineShell(): Plugin {
  let publicDirectory: string;
  return {
    name: "gym-bro-offline-shell",
    enforce: "post",
    configResolved(config) {
      publicDirectory = config.publicDir;
      if (config.command === "build")
        assertPublicOutput(path.resolve(config.root, config.build.outDir));
    },
    generateBundle(_options, bundle) {
      const names = Object.keys(bundle).sort();
      const hash = createHash("sha256");
      for (const name of names) {
        const file = bundle[name]!;
        hash.update(name);
        hash.update(file.type === "chunk" ? file.code : file.source);
      }
      for (const name of publicAssets) {
        hash.update(name);
        hash.update(readFileSync(path.join(publicDirectory, name)));
      }
      const version = hash.digest("hex").slice(0, 16);
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: serviceWorkerSource(version, [
          "./",
          ...names.map((name) => `./${name}`),
          ...publicAssets.map((name) => `./${name}`),
        ]),
      });
    },
  };
}
