import { asset } from "@unpair/core";
import { describe, expect, it } from "vitest";
import { changenow } from "./changenow.js";
import { exolix } from "./exolix.js";
import { godex } from "./godex.js";
import { lifi } from "./lifi.js";
import { nanswap } from "./nanswap.js";
import { mapTokens, type TokenInfo } from "./oneclick.js";
import type { Provider } from "./types.js";
import { wizardswap } from "./wizardswap.js";

/**
 * The assets added on 2026-12-09. Each must be quoted by 2 providers or more. The codes in each adapter were read
 * from the providers' public lists that day: Exolix /currencies/{coin}/networks, Nanswap /all-currencies, Godex
 * /coins, ChangeNOW /exchange/currencies, WizardSwap /currency, 1Click /tokens and LI.FI /tokens.
 */
const ADDED: Record<string, string[]> = {
  "eth-base": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "eth-arb": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "eth-op": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "usdc-bsc": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "usdc-pol": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "usdc-op": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "usdc-avax": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "usdt-bsc": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "usdt-pol": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  // 1Click lists no USDT on Arbitrum.
  "usdt-arb": ["lifi", "exolix", "godex", "nanswap", "changenow"],
  // USDT0. 1Click and Exolix list only the old bridged USDT on Optimism (0x94b0...), a different coin.
  "usdt-op": ["lifi", "godex", "nanswap", "changenow"],
  "usdt-avax": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  "dai-eth": ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  pol: ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  avax: ["oneclick", "lifi", "exolix", "godex", "nanswap", "changenow"],
  trx: ["oneclick", "exolix", "godex", "nanswap", "changenow"],
  doge: ["oneclick", "exolix", "godex", "nanswap", "changenow", "wizardswap"],
  xrp: ["oneclick", "exolix", "godex", "nanswap", "changenow"],
  // 1Click and Exolix list no native TON.
  ton: ["godex", "nanswap", "changenow"],
  ada: ["oneclick", "exolix", "godex", "nanswap", "changenow"],
  bch: ["oneclick", "exolix", "godex", "nanswap", "changenow", "wizardswap"],
};

/** The entries of 1Click's /tokens for these assets, as it listed them on 2026-12-09, with its DEPRECATED copies. */
const ONECLICK: TokenInfo[] = [
  {assetId: "nep141:doge.omft.near", decimals: 8, blockchain: "doge", symbol: "DOGE"},
  {assetId: "nep141:xrp.omft.near", decimals: 6, blockchain: "xrp", symbol: "XRP"},
  {assetId: "nep141:eth-0x6b175474e89094c44da98b954eedeac495271d0f.omft.near", decimals: 18, blockchain: "eth", symbol: "DAI", contractAddress: "0x6b175474e89094c44da98b954eedeac495271d0f"},
  {assetId: "nep141:pol.omdep.near", decimals: 18, blockchain: "pol", symbol: "POL"},
  {assetId: "nep141:tron.omft.near", decimals: 6, blockchain: "tron", symbol: "TRX"},
  {assetId: "nep141:avax.omdep.near", decimals: 18, blockchain: "avax", symbol: "AVAX"},
  {assetId: "nep141:cardano.omft.near", decimals: 6, blockchain: "cardano", symbol: "ADA"},
  {assetId: "nep141:bch.omft.near", decimals: 8, blockchain: "bch", symbol: "BCH"},
  {assetId: "nep141:arb.omft.near", decimals: 18, blockchain: "arb", symbol: "ETH"},
  {assetId: "nep141:base.omft.near", decimals: 18, blockchain: "base", symbol: "ETH"},
  {assetId: "nep245:v2_1.omni.hot.tg:137_qiStmoQJDQPTebaPjgx5VBxZv6L", decimals: 6, blockchain: "pol", symbol: "USDC(DEPRECATED)", contractAddress: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"},
  {assetId: "nep141:pol-0x3c499c542cef5e3811e1192ce70d8cc03d5c3359.omdep.near", decimals: 6, blockchain: "pol", symbol: "USDC", contractAddress: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359"},
  {assetId: "nep245:v2_1.omni.hot.tg:137_3hpYoaLtt8MP1Z2GH1U473DMRKgr", decimals: 6, blockchain: "pol", symbol: "USDT(DEPRECATED)", contractAddress: "0xc2132d05d31c914a87c6611c10748aeb04b58e8f"},
  {assetId: "nep141:pol-0xc2132d05d31c914a87c6611c10748aeb04b58e8f.omdep.near", decimals: 6, blockchain: "pol", symbol: "USDT", contractAddress: "0xc2132d05d31c914a87c6611c10748aeb04b58e8f"},
  {assetId: "nep245:v2_1.omni.hot.tg:56_2w93GqMcEmQFDru84j3HZZWt557r", decimals: 18, blockchain: "bsc", symbol: "USDC(DEPRECATED)", contractAddress: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d"},
  {assetId: "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near", decimals: 18, blockchain: "bsc", symbol: "USDC", contractAddress: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d"},
  {assetId: "nep245:v2_1.omni.hot.tg:56_2CMMyVTGZkeyNZTSvS5sarzfir6g", decimals: 18, blockchain: "bsc", symbol: "USDT(DEPRECATED)", contractAddress: "0x55d398326f99059ff775485246999027b3197955"},
  {assetId: "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near", decimals: 18, blockchain: "bsc", symbol: "USDT", contractAddress: "0x55d398326f99059ff775485246999027b3197955"},
  {assetId: "nep245:v2_1.omni.hot.tg:10_11111111111111111111", decimals: 18, blockchain: "op", symbol: "ETH"},
  {assetId: "nep245:v2_1.omni.hot.tg:10_359RPSJVdTxwTJT9TyGssr2rFoWo", decimals: 6, blockchain: "op", symbol: "USDT", contractAddress: "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58"},
  {assetId: "nep245:v2_1.omni.hot.tg:10_A2ewyUyDp6qsue1jqZsGypkCxRJ", decimals: 6, blockchain: "op", symbol: "USDC", contractAddress: "0x0b2c639c533813f4aa9d7837caf62653d097ff85"},
  {assetId: "nep245:v2_1.omni.hot.tg:43114_372BeH7ENZieCaabwkbWkBiTTgXp", decimals: 6, blockchain: "avax", symbol: "USDT(DEPRECATED)", contractAddress: "0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7"},
  {assetId: "nep141:avax-0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7.omdep.near", decimals: 6, blockchain: "avax", symbol: "USDT", contractAddress: "0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7"},
  {assetId: "nep245:v2_1.omni.hot.tg:43114_3atVJH3r5c4GqiSYmg9fECvjc47o", decimals: 6, blockchain: "avax", symbol: "USDC(DEPRECATED)", contractAddress: "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e"},
  {assetId: "nep141:avax-0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e.omdep.near", decimals: 6, blockchain: "avax", symbol: "USDC", contractAddress: "0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e"},
];

describe("the assets added on 2026-12-09", () => {
  const map = mapTokens(ONECLICK);
  const exchanges: Provider[] = [exolix(), godex(), nanswap(undefined), changenow("key"), wizardswap()];
  const li = lifi();
  const xmr = asset("xmr");
  const eth = asset("eth");
  const supporters = (id: string): string[] => {
    const a = asset(id);
    const out = exchanges.filter((p) => p.supports(a, xmr)).map((p) => p.id);
    if (map.has(id)) out.push("oneclick");
    // LI.FI starts on an EVM chain and pays ETH, or starts on Ethereum and pays the asset.
    if (li.supports(a, eth) || li.supports(eth, a)) out.push("lifi");
    return out.sort();
  };
  for (const [id, want] of Object.entries(ADDED)) {
    it(`${id}: ${want.length} providers`, () => {
      expect(supporters(id)).toEqual([...want].sort());
      expect(want.length).toBeGreaterThanOrEqual(2);
    });
  }
  it("1Click maps the live token, never its DEPRECATED copy, with the right decimals", () => {
    expect(map.get("usdc-pol")?.assetId).toBe("nep141:pol-0x3c499c542cef5e3811e1192ce70d8cc03d5c3359.omdep.near");
    expect(map.get("usdt-bsc")?.assetId).toBe("nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near");
    expect(map.get("usdt-avax")?.assetId).toBe("nep141:avax-0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7.omdep.near");
    for (const [id, t] of map) expect(t.decimals, id).toBe(asset(id).decimals);
    expect(map.has("usdt-op")).toBe(false);
  });
});
