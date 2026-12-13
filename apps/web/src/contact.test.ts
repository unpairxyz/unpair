import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CONTACT_EMAIL, CONTACT_GITHUB, CONTACT_X, ContactRow } from "./contact";

const html = renderToStaticMarkup(createElement(ContactRow));
/** Each <a ...> opening tag in the row. */
const tags = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
const tagFor = (href: string) => tags.find((t) => t.includes(`href="${href}"`)) ?? "";

describe("the contact row", () => {
  it("has the email, X and GitHub links, in that order", () => {
    expect(CONTACT_EMAIL).toBe("hi@unpair.xyz");
    expect(CONTACT_X).toBe("https://x.com/Unpairxyz");
    expect(CONTACT_GITHUB).toBe("https://github.com/unpairxyz/unpair");
    expect(tags.map((t) => /href="([^"]+)"/.exec(t)?.[1])).toEqual(["mailto:hi@unpair.xyz", CONTACT_X, CONTACT_GITHUB]);
  });
  it("gives each link a name and a tooltip", () => {
    expect(tagFor("mailto:hi@unpair.xyz")).toContain('aria-label="Email hi@unpair.xyz"');
    expect(tagFor("mailto:hi@unpair.xyz")).toContain('title="Email hi@unpair.xyz"');
    expect(tagFor(CONTACT_X)).toContain('aria-label="Unpair on X"');
    expect(tagFor(CONTACT_X)).toContain('title="Unpair on X"');
    expect(tagFor(CONTACT_GITHUB)).toContain('aria-label="Unpair on GitHub"');
    expect(tagFor(CONTACT_GITHUB)).toContain('title="Unpair on GitHub"');
  });
  it("opens X and GitHub in a new tab with no opener, and email in the mail app", () => {
    for (const href of [CONTACT_X, CONTACT_GITHUB]) {
      expect(tagFor(href)).toContain('target="_blank"');
      expect(tagFor(href)).toContain('rel="noopener noreferrer"');
    }
    expect(tagFor("mailto:hi@unpair.xyz")).not.toContain("target=");
  });
  it("hides the icons from screen readers and draws them in the text colour", () => {
    const svgs = [...html.matchAll(/<svg [^>]*>/g)].map((m) => m[0]);
    expect(svgs).toHaveLength(3);
    for (const s of svgs) expect(s).toContain('aria-hidden="true"');
    expect(html.match(/fill="currentColor"/g)?.length).toBe(2);
  });
  it("is a footer with a name", () => {
    expect(html).toMatch(/^<footer class="contact" aria-label="Contact">/);
  });
});

const pages = import.meta.glob<string>(["./App.tsx", "./how.tsx", "./exit.tsx"], { query: "?raw", import: "default", eager: true });

describe("the contact row on each page", () => {
  it("ends the swap page, /how and /leave-kucoin-xmr", () => {
    for (const f of ["./App.tsx", "./how.tsx", "./exit.tsx"]) {
      expect(pages[f], f).toContain('import { ContactRow } from "./contact";');
      expect(pages[f]?.match(/<ContactRow \/>/g)?.length, f).toBe(1);
    }
  });
  it("is not in the sticky button bar of the swap page", () => {
    const app = pages["./App.tsx"] ?? "";
    const cta = app.indexOf('<div className="cta">');
    const row = app.indexOf("<ContactRow />");
    expect(cta).toBeGreaterThan(0);
    expect(row).toBeGreaterThan(cta);
    expect(app.slice(cta, row)).toMatch(/<\/div>\s*\)\}\s*$/);
  });
});
