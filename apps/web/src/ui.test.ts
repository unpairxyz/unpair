import { describe, expect, it, vi } from "vitest";
import { providerOfName, soft } from "./ui";
import ui from "./ui.tsx?raw";
import app from "./App.tsx?raw";
import routes from "./routes.tsx?raw";

describe("buttons that are off while prices refresh", () => {
  it("say they are off and ignore a click, but keep the focus", () => {
    const go = vi.fn();
    const off = soft(true, go);
    expect(off["aria-disabled"]).toBe(true);
    expect("disabled" in off).toBe(false);
    off.onClick();
    expect(go).not.toHaveBeenCalled();
    const on = soft(false, go);
    expect(on["aria-disabled"]).toBeUndefined();
    on.onClick();
    expect(go).toHaveBeenCalledOnce();
  });
  it("are never disabled in the price screens, so the focus does not drop to the page", () => {
    for (const text of [app, routes]) expect(text).not.toMatch(/disabled=\{(dim|off|busy|!pick)/);
  });
  it("keep Refresh on while the prices are old: only a refresh in progress turns it off", () => {
    expect(routes).toContain("soft(busy, onRefresh)");
    expect(app).toMatch(/<RoutesList[^>]*off=\{dim\} busy=\{busy\}/);
    expect(routes).not.toMatch(/className=\{`routes\$\{/);
  });
});

describe("company marks", () => {
  it("LI.FI and Relay show their own icons, not a letter", () => {
    expect(providerOfName("LI.FI")).toBe("lifi");
    expect(providerOfName("Relay")).toBe("relay");
    expect(ui).toMatch(/lifi: lifiLogo/);
    expect(ui).toMatch(/relay: relayLogo/);
  });
});
