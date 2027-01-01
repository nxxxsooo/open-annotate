import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"

export default defineConfig({
  plugins: [gui({ entry: "index.tsx", outFile: process.env.GUI_BUNDLE_OUT ?? "dist/gui-experimental.cjs" })],
  // Shared modules such as targets.mjs also import Node built-ins for their terminal-side exports.
  build: { rollupOptions: { treeshake: { moduleSideEffects: id => !id.startsWith("node:") } } },
})
