import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";
import { offlineShell } from "./tools/build.ts";

export default defineConfig({
  plugins: [solid(), offlineShell()],
  build: {
    target: "es2023",
    sourcemap: false,
  },
  server: { strictPort: true },
  preview: { strictPort: true },
});
