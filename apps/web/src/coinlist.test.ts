import { ASSETS } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { coinName, groupCoins, networksLine } from "./coinlist";
import { chainName, onOtherChain } from "./ui";

const ids = (q: string, cur = "btc") => groupCoins(ASSETS, q, cur, chainName).map((g) => `${g.symbol}:${g.items.map((a) => a.id).join(",")}${g.open ? ":open" : ""}`);

describe("the coin picker", () => {
  it("shows each coin once, so the list stays short", () => {
    const g = groupCoins(ASSETS, "", "btc", chainName);
    expect(g.length).toBe(new Set(ASSETS.map((a) => a.symbol)).size);
    expect(g.length).toBeLessThan(ASSETS.length);
    const usdc = g.find((x) => x.symbol === "USDC")!;
    expect(usdc.name).toBe("USD Coin");
    expect(usdc.items.map((a) => a.chain)).toEqual(["ethereum", "base", "arbitrum", "solana", "bsc", "polygon", "optimism", "avalanche"]);
    expect(usdc.open).toBe(false);
  });
  it("searches by symbol, name and network", () => {
    expect(ids("doge")).toEqual(["DOGE:doge"]);
    expect(ids("cardano")).toEqual(["ADA:ada"]);
    expect(ids("tether")[0]).toMatch(/^USDT:usdt-eth,usdt-tron/);
    // A network: only the coins on it, opened.
    expect(ids("polygon")).toEqual(["USDC:usdc-pol:open", "USDT:usdt-pol:open", "POL:pol"]);
    expect(ids("optimism")).toEqual(["ETH:eth-op:open", "USDC:usdc-op:open", "USDT:usdt-op:open"]);
    expect(ids("zzz")).toEqual([]);
  });
  it("opens the coin whose network is picked now", () => {
    expect(ids("", "usdc-base").find((x) => x.startsWith("USDC"))).toMatch(/:open$/);
    expect(ids("", "usdc-eth").find((x) => x.startsWith("USDC"))).toMatch(/:open$/);
    expect(ids("", "btc").find((x) => x.startsWith("USDC"))).not.toMatch(/:open$/);
    expect(ids("usdc").find((x) => x.startsWith("USDC"))).toMatch(/:open$/);
  });
  it("names the networks on one line", () => {
    expect(networksLine([{ chain: "ethereum" }], chainName)).toBe("Ethereum");
    expect(networksLine([{ chain: "ethereum" }, { chain: "base" }], chainName)).toBe("Ethereum and Base");
    expect(networksLine(["ethereum", "base", "arbitrum", "optimism", "polygon"].map((chain) => ({ chain: chain as never })), chainName)).toBe("Ethereum, Base, Arbitrum and 2 more");
    expect(coinName({ name: "Tether on Tron" })).toBe("Tether");
  });
});

describe("coin icons", () => {
  const svgs = import.meta.glob<string>("./coins/*.svg", { query: "?raw", import: "default", eager: true });
  it("every coin in the list has its own icon", () => {
    for (const sym of new Set(ASSETS.map((a) => a.symbol))) expect(Object.keys(svgs), sym).toContain(`./coins/${sym.toLowerCase()}.svg`);
  });
  it("each icon is small, square and loads nothing from outside", () => {
    for (const [f, s] of Object.entries(svgs)) {
      expect(s.length, f).toBeLessThanOrEqual(1500);
      expect(s, f).toMatch(/viewBox="0 0 (32 32|56 56)"/);
      expect(s, f).not.toMatch(/<image|<script|@import|url\(|xlink:href|<filter/);
    }
  });
  it("shows the chain for a token, and for a coin away from its own chain", () => {
    expect(onOtherChain({ symbol: "USDC", chain: "polygon" })).toBe(true);
    expect(onOtherChain({ symbol: "DAI", chain: "ethereum" })).toBe(true);
    expect(onOtherChain({ symbol: "ETH", chain: "optimism" })).toBe(true);
    expect(onOtherChain({ symbol: "ETH", chain: "ethereum" })).toBe(false);
    expect(onOtherChain({ symbol: "POL", chain: "polygon" })).toBe(false);
    expect(onOtherChain({ symbol: "DOGE", chain: "dogecoin" })).toBe(false);
  });
});
