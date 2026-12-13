import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import html from "../index.html?raw";
import manifest from "../public/manifest.json?raw";

// The names of the files in public/, and the text of the SVG icons.
const files = new Set(Object.keys(import.meta.glob("../public/*", { query: "?url" })).map((k) => k.replace("../public", "")));
const svgs = import.meta.glob<string>("../public/*.svg", { query: "?raw", import: "default", eager: true });

describe("icons and share image", () => {
  it("every icon and the manifest the page names are in public/", () => {
    const refs = [...html.matchAll(/href="%BASE_URL%([^"]+\.(?:svg|png|json))"/g)].map((m) => `/${m[1] ?? ""}`);
    expect(refs).toEqual(expect.arrayContaining(["/favicon.svg", "/apple-touch-icon.png", "/manifest.json"]));
    for (const r of refs) expect(files.has(r), r).toBe(true);
  });

  it("the share image, og:url and canonical name the main host", () => {
    expect(html).toContain('property="og:image" content="https://unpair.xyz/og.png"');
    expect(html).toContain('name="twitter:image" content="https://unpair.xyz/og.png"');
    expect(html).toContain('property="og:url" content="https://unpair.xyz/"');
    expect(html).toContain('rel="canonical" href="https://unpair.xyz/"');
    expect(html).not.toContain("xmr.unpair.xyz");
    expect(html).not.toMatch(/noindex/);
    expect(files.has("/og.png")).toBe(true);
  });

  it("the description names Monero and Zcash, in the page, the share tags and the manifest", () => {
    const descs = [...html.matchAll(/(?:name|property)="(?:description|og:description|twitter:description)" content="([^"]+)"/g)].map((m) => m[1]);
    expect(descs).toHaveLength(3);
    const m = JSON.parse(manifest) as { description: string };
    for (const d of [...descs, m.description]) expect(d).toMatch(/Monero, Zcash/);
  });

  it("has a theme colour for light and for dark", () => {
    expect(html).toMatch(/name="theme-color" media="\(prefers-color-scheme: dark\)"/);
    expect(html).toMatch(/name="theme-color" media="\(prefers-color-scheme: light\)"/);
  });

  it("the manifest names the app and points at icons that exist", () => {
    const m = JSON.parse(manifest) as { name: string; short_name: string; icons: { src: string; purpose?: string }[] };
    expect(m.name).toBe("Unpair");
    expect(m.short_name).toBe("Unpair");
    expect(m.icons.some((i) => i.purpose === "maskable")).toBe(true);
    for (const i of m.icons) expect(files.has(`/${i.src}`), i.src).toBe(true);
  });

  it("the icons load no outside files, so the CSP allows them", () => {
    expect(Object.keys(svgs).length).toBeGreaterThanOrEqual(3);
    for (const [f, s] of Object.entries(svgs)) expect(s, f).not.toMatch(/<image|<script|@import|url\(\s*['"]?http/);
  });
});

describe("the page under a sub path", () => {
  it("names every icon from the base, never from the host root", () => {
    expect(html).not.toMatch(/(href|src)="\/(?!src\/main\.tsx)/);
    const m = JSON.parse(manifest) as { start_url: string; scope: string; icons: { src: string }[] };
    expect(m.start_url).toBe("./");
    expect(m.scope).toBe("./");
    for (const i of m.icons) expect(i.src, i.src).not.toMatch(/^\/|^https?:/);
  });
  it("builds with BASE_PATH=/swap/ and every path points under /swap/ or is relative", async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const outDir = join(root, "node_modules", ".cache", "base-check");
    const before = process.env["BASE_PATH"];
    process.env["BASE_PATH"] = "/swap/";
    try {
      await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "silent", build: { outDir, emptyOutDir: true } });
    } finally {
      if (before === undefined) delete process.env["BASE_PATH"]; else process.env["BASE_PATH"] = before;
    }
    const out = readFileSync(join(outDir, "index.html"), "utf8");
    const paths = [...out.matchAll(/(?:href|src)="([^"]+)"/g)].map((x) => x[1] ?? "");
    expect(paths.length).toBeGreaterThan(5);
    for (const p of paths) expect(p.startsWith("/swap/") || !p.startsWith("/"), p).toBe(true);
    const m = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8")) as { start_url: string; icons: { src: string }[] };
    for (const i of m.icons) expect(i.src.startsWith("/swap/") || !i.src.startsWith("/"), i.src).toBe(true);
  }, 60_000);
});
