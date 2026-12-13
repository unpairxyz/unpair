import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Where the page is served: "/" (the default) or a sub path such as "/swap/". It must start and end with "/".
 * The API stays at /v1 on the same host. VITE_API_URL points a build at another API base.
 */
const base = process.env["BASE_PATH"] ?? "/";
if (!/^\/([\w-]+\/)*$/.test(base)) throw new Error(`BASE_PATH must start and end with "/", for example /swap/. It is "${base}".`);

/** Preload the Inter font, so the text does not jump when it arrives. Its file name has a hash, known only after the build. */
const preloadFont = (): Plugin => ({
  name: "preload-font",
  transformIndexHtml: {
    order: "post",
    handler: (_html, ctx) => {
      const f = Object.keys(ctx.bundle ?? {}).find((k) => /(^|\/)inter-[\w-]+\.woff2$/.test(k));
      return f ? [{ tag: "link", attrs: { rel: "preload", href: `${base}${f}`, as: "font", type: "font/woff2", crossorigin: "" }, injectTo: "head" }] : [];
    },
  },
});

export default defineConfig({
  base,
  plugins: [react(), preloadFont()],
  server: { port: 5173 },
  build: { sourcemap: false, target: "es2022" },
});
