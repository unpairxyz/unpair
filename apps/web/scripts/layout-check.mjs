// Opens home, the route list, every route's detail, the order form and the order screens, at each width and theme.
// Fails on sideways overflow, a page error, a tap target under 44 px, text under 13 px, or a company mark that is cut off.
// Needs playwright-core and Chrome, which are not dependencies of this repo:
//   PLAYWRIGHT_DIR=/path/with/node_modules PAGE=http://localhost:5173 node scripts/layout-check.mjs
// BASE=/swap/ checks a build made with BASE_PATH=/swap/ (served under that path). The default is "/".
// Every POST to /v1 is blocked: the check never makes an order.
// AXE=/path/to/axe.min.js also runs axe (WCAG A and AA) on each screen.
import { createRequire } from "node:module";
import { join } from "node:path";
const require = createRequire(join(process.env.PLAYWRIGHT_DIR ?? process.cwd(), "x.js"));
const { chromium } = require("playwright-core");
const BASE = process.env.BASE ?? "/";
if (!/^\/([\w-]+\/)*$/.test(BASE)) throw new Error(`BASE must start and end with "/": ${BASE}`);
const PAGE = (process.env.PAGE ?? "http://localhost:5173").replace(/\/$/, "") + BASE.replace(/\/$/, "");
const SHOTS = process.env.SHOTS;
const PAIRS = ["btc&to=xmr&amount=0.01", "eth&to=xmr&amount=0.5", "usdt-tron&to=xmr&amount=5000", "zec&to=xmr&amount=5", "xmr&to=btc&amount=50"];
const only = process.env.PAIRS ? process.env.PAIRS.split(",").map((i) => PAIRS[Number(i)]) : PAIRS;
const WIDTHS = (process.env.WIDTHS ?? "320,390,820,1360,1920").split(",").map(Number);
const bad = [];

const XMR = `4${"A".repeat(94)}`;
const order = (provider, status) => ({ provider, providerOrderId: "4f0c1b1e-9a77-4c1e-8a55-0123456789ab", status, providerStatus: status, depositAddress: `u1${"q".repeat(120)}`, depositMemo: "1234567890", amountIn: "10", expectedOut: "0.17", payoutAddress: XMR, trackUrl: "https://example.org", expiresAt: new Date(Date.now() + 36e5).toISOString() });
const leg = (index, provider, name, from, to, payTo, status) => ({ index, segment: 0, provider, name, from, to, amountIn: "10", amountOut: "0.17", payTo, order: status ? order(provider, status) : null });
const routeOrder = (x) => ({
  id: "demo", updatedAt: 1, routeId: "r4:oneclick+nanswap", kind: "R4", name: "Shielded Entry", from: "btc", to: "xmr", amountIn: "0.01", amountOut: "1.4590584", status: "waiting_deposit", step: 1, steps: 2,
  legs: [leg(0, "oneclick", "1Click (NEAR Intents)", "btc", "zec", "held", "waiting_deposit"), leg(1, "nanswap", "Nanswap", "zec", "xmr", "user", null)],
  deposit: { step: 1, asset: "btc", address: "bc1qlwmj0yeugqykk4m869pzq366y0pg0zt8fey9qn", amount: "0.01", memo: "1234567890", expiresAt: new Date(Date.now() + 36e5).toISOString() },
  next: null, receipt: ["1Click saw your BTC address."], planned: [], notes: ["A note."], ...x,
});
const SCREENS = {
  "route deposit": ["routes", "route", routeOrder({})],
  "route swapping": ["routes", "route", routeOrder({ status: "confirming", deposit: null, legs: [leg(0, "oneclick", "1Click (NEAR Intents)", "btc", "zec", "held", "confirming"), leg(1, "nanswap", "Nanswap", "zec", "xmr", "user", null)] })],
  "route your turn": ["routes", "route", routeOrder({ status: "waiting_you", step: 2, deposit: null, next: { step: 2, ready: true, amount: "0.55" }, legs: [leg(0, "oneclick", "1Click (NEAR Intents)", "btc", "zec", "held", "done"), leg(1, "nanswap", "Nanswap", "zec", "xmr", "user", null)] })],
  "route later": ["routes", "route", routeOrder({ status: "confirming", deposit: null, next: { step: 2, ready: false } })],
  "route failed": ["routes", "route", routeOrder({ status: "failed", deposit: null })],
  "route done": ["routes", "route", routeOrder({ status: "done", step: null, deposit: null })],
  ...Object.fromEntries(["waiting_deposit", "exchanging", "done", "failed"].map((s) => [`order ${s}`, ["orders", "order", { id: "demo", from: "xmr", to: "btc", routeId: "nanswap", updatedAt: 1, order: order("nanswap", s) }]])),
};

const audit = async (p, where) => {
  const r = await p.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const vis = (e) => !e.closest("[inert]") && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    const all = [...document.querySelectorAll("body *")].filter(vis);
    const name = (e) => `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""} "${(e.textContent ?? "").trim().slice(0, 30)}"`;
    const clipBox = (e) => { for (let a = e.parentElement; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.overflowX !== "visible" || s.overflowY !== "visible") return a.getBoundingClientRect(); } return null; };
    return {
      page: document.documentElement.scrollWidth - vw,
      out: all.filter((e) => !e.closest("svg") && e.getBoundingClientRect().right > vw + 0.5).slice(0, 3).map(name),
      small: all.filter((e) => e.matches("button, a, summary, input, textarea") && !e.closest("p")).filter((e) => { const b = e.getBoundingClientRect(); return Math.min(b.width, b.height) < 43.5; }).slice(0, 3).map(name),
      tiny: all.filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).slice(0, 3).map(name),
      cut: all.filter((e) => e.matches(".co, .coin")).filter((e) => { const b = e.getBoundingClientRect(), c = clipBox(e); return c && (b.left < c.left - 0.5 || b.right > c.right + 0.5); }).slice(0, 3).map(name),
    };
  });
  if (r.page > 0 || r.out.length || r.small.length || r.tiny.length || r.cut.length) bad.push(`${where}: ${JSON.stringify(r)}`);
};
const axe = async (p, where) => {
  if (!process.env.AXE) return;
  await p.addScriptTag({ path: process.env.AXE });
  const v = await p.evaluate(() => window.axe.run({ runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] }).then((x) => x.violations.map((y) => `${y.id}: ${y.nodes.slice(0, 2).map((n) => n.html.slice(0, 110)).join(" | ")}`)));
  if (v.length) bad.push(`${where} a11y: ${v.join("; ")}`);
};
const openAll = (p) => p.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; })).then(() => p.waitForTimeout(150));

const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const quotes = new Map();
for (const scheme of ["light", "dark"]) for (const w of WIDTHS) {
  // Reduced motion: screens change at once, so a click never lands during a screen change. This checks layout, not motion.
  const p = await b.newPage({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce" });
  p.on("pageerror", (e) => bad.push(`${scheme} ${w}: ${e.message}`));
  // Never make an order: a POST that is not answered by a route below is stopped here.
  await p.route("**/v1/**", (r) => (r.request().method() === "POST" ? r.abort() : r.fallback()));
  const shot = (n) => (SHOTS ? p.screenshot({ path: `${SHOTS}/${scheme}-${w}-${n}.png`, fullPage: true }) : null);
  await p.route("**/v1/quotes?*", async (r) => {
    const k = r.request().url();
    if (!quotes.has(k)) quotes.set(k, await (await r.fetch()).text());
    await r.fulfill({ body: quotes.get(k), contentType: "application/json", headers: { "access-control-allow-origin": "*" } });
  });
  const wide = w >= 1100;
  for (const pair of scheme === "dark" ? only.slice(0, 1) : only) {
    const at = `${scheme} ${w} ${pair}`;
    await p.goto(`${PAGE}/?from=${pair}`);
    await p.locator(".route-row:not([aria-busy]), .note-row").first().waitFor({ timeout: 90000 });
    await p.waitForTimeout(300);
    await audit(p, `${at} home`);
    await axe(p, `${at} home`);
    await shot(`${pair.replace(/\W/g, "_")}-home`);
    // Every route: open the list, then the route, with all its parts open.
    const listRows = wide ? ".pane .routes .row" : ".sheet .routes .row";
    const openList = async () => {
      if (wide) { if (await p.locator(".pane .detail").count()) await p.locator(".pane .top .ibtn").first().click(); }
      // Back from a route opened in the list goes back to the list, as on a phone.
      else if (!(await p.locator(".sheet .routes").count())) await p.locator(".alt-link", { hasText: "All routes" }).click();
      await p.locator(listRows).first().waitFor();
      await p.waitForTimeout(400);
    };
    if (!(await p.locator(".route-row:not([aria-busy])").count())) continue;
    await openList();
    await audit(p, `${at} list`);
    await axe(p, `${at} list`);
    const n = await p.locator(listRows).count();
    for (let i = 0; i < n; i++) {
      if (i > 0) await openList();
      const row = p.locator(listRows).nth(i);
      const label = (await row.getAttribute("aria-label")) ?? `row ${i}`;
      await row.click();
      const detail = p.locator(".detail .hero");
      if (!(await detail.count().then((c) => c > 0).catch(() => false))) {
        // A row that opens a sheet (no answer, parts): check it, then close it.
        await p.waitForTimeout(350);
        await audit(p, `${at} ${label}`);
        // A sheet slides out before it closes: wait for it before the next key.
        await p.keyboard.press("Escape");
        await p.waitForTimeout(400);
        if (!wide) { await p.keyboard.press("Escape"); await p.waitForTimeout(400); }
        continue;
      }
      await detail.waitFor();
      await openAll(p);
      await audit(p, `${at} detail ${label}`);
      if (i === 0) await axe(p, `${at} detail`);
      // Back goes through the browser history: wait until the detail has left.
      if (!wide) { await p.locator(".detail .top .ibtn").first().click(); await p.locator(".detail").waitFor({ state: "detached" }); }
    }
    // How we found these routes: the count, the market price and each service.
    await p.goto(`${PAGE}/?from=${pair}&how=1`);
    await p.locator(".sheet .how-stats").waitFor({ timeout: 90000 });
    await p.waitForTimeout(450);
    await audit(p, `${at} how`);
    if (pair === only[0]) await axe(p, `${at} how`);
    if (pair === only[0]) {
      await p.goto(`${PAGE}/?from=${pair}`);
      await p.locator(".route-row:not([aria-busy])").waitFor({ timeout: 90000 });
      await p.locator(".home .cta .primary").click();
      if (await p.locator("#addr").count()) {
        await audit(p, `${at} form`);
        await p.locator("#addr").fill("not an address at all, this is too long to be one");
        await p.locator("#addr").blur();
        await audit(p, `${at} form error`);
        await axe(p, `${at} form`);
      }
    }
  }
  for (const [n, [kind, key, body]] of Object.entries(SCREENS)) {
    await p.route(`**/v1/${kind}/*`, (r) => r.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } }));
    await p.goto(`${PAGE}/#${key}=${"a".repeat(60)}`);
    await p.locator(".page .top h1").first().waitFor();
    await p.waitForTimeout(200);
    await openAll(p);
    await audit(p, `${scheme} ${w} ${n}`);
    await axe(p, `${scheme} ${w} ${n}`);
    await shot(n.replace(/ /g, "-"));
    if (await p.locator(".dep-page").count()) {
      await p.locator(".cta .ghost", { hasText: "I sent it" }).click();
      await openAll(p);
      await audit(p, `${scheme} ${w} ${n} after sent`);
    }
    await p.unroute(`**/v1/${kind}/*`);
  }
  await p.close();
}
await b.close();
console.log(bad.length ? [...new Set(bad)].join("\n") : "No problems found.");
process.exit(bad.length ? 1 : 0);
