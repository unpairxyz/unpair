import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The handoff page for the old host. It is served at the root of xmr.unpair.xyz and sends every page there to
 * unpair.xyz (see src/handoff.ts). The script is a file of its own, so a CSP with script-src 'self' allows it.
 */
export default defineConfig({
  root: fileURLToPath(new URL("./handoff", import.meta.url)),
  base: "/",
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL("./dist-handoff", import.meta.url)),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
    modulePreload: false,
    // Its own name, so it never clashes with the app's files under /assets/.
    rollupOptions: { output: { entryFileNames: "assets/handoff-[hash].js" } },
  },
});
