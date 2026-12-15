import { afterEach, describe, expect, it } from "vitest";
import { exolix } from "./exolix.js";
import { trocador } from "./trocador.js";
import { wizardswap } from "./wizardswap.js";

// Status answers shaped like the ones in each company's API docs. Only fields the docs name.

const user = { ip: "203.0.113.9", userAgent: "test", timezone: "UTC" };
const real = globalThis.fetch;
const answer = (body: unknown): void => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
};
afterEach(() => { globalThis.fetch = real; });

describe("Exolix: amount paid and deposit received", () => {
  // The example answer of GET /api/v2/transactions/{id} (https://exolix.com/developers), status "exchanging".
  const DOC = {
    id: "ab93061434dd0s", amount: 0.64, amountTo: 0.06584184,
    coinFrom: { coinCode: "XMR", network: "XMR" }, coinTo: { coinCode: "ETH", network: "ETH" },
    comment: null, createdAt: "2022-06-02T05:56:59.719Z",
    depositAddress: "8Ac94Ag5AHWJ6UTNhhs", depositExtraId: null, withdrawalAddress: "0x999e78a3c0", withdrawalExtraId: "",
    hashIn: { hash: "6eb14e310e83d68b5", link: "https://x.test/tx/6eb14e310e83d68b5" }, hashOut: { hash: null, link: null },
    rate: 0.10287788, rateType: "float", refundAddress: null, refundExtraId: null, status: "exchanging",
  };

  it("reads amountTo as the expected amount only, while the swap runs", async () => {
    answer(DOC);
    const o = await exolix().order!({ id: DOC.id }, user);
    expect(o).toMatchObject({ status: "exchanging", amountIn: "0.64", expectedOut: "0.06584184", depositTxId: "6eb14e310e83d68b5" });
    expect(o.actualOut).toBeUndefined();
    expect(o.receivedIn).toBeUndefined();
  });

  it("does not take amountTo as the amount paid after success: the docs do not say it changes", async () => {
    answer({ ...DOC, status: "success", hashOut: { hash: "0xout", link: "https://x.test/tx/0xout" } });
    const o = await exolix().order!({ id: DOC.id }, user);
    expect(o).toMatchObject({ status: "done", expectedOut: "0.06584184", payoutTxId: "0xout" });
    expect(o.actualOut).toBeUndefined();
    expect(o.receivedIn).toBeUndefined();
  });
});

describe("Trocador: amount paid and deposit received", () => {
  // The fields of method trade (https://trocador.app/en/docs/).
  const DOC = {
    trade_id: "tr1", date: "2026-12-01 10:00:00", ticker_from: "btc", ticker_to: "xmr", coin_from: "Bitcoin", coin_to: "Monero",
    network_from: "Mainnet", network_to: "Mainnet", amount_from: 0.01, amount_to: 1.234, provider: "ChangeNow", fixed: false,
    status: "finished", address_provider: "bc1qdeposit", address_provider_memo: null, address_user: "4XMRpayout", address_user_memo: null,
    refund_address: "", refund_address_memo: null, password: "", id_provider: "cn1", details: { hashout: "xmrout", expiresAt: null }, payment: false,
  };

  it("reads amount_from and amount_to as the order's amounts, not as what arrived or was paid", async () => {
    answer([DOC]);
    const o = await trocador("k").order!({ id: "tr1" }, user);
    expect(o).toMatchObject({ status: "done", amountIn: "0.01", expectedOut: "1.234", payoutTxId: "xmrout" });
    expect(o.actualOut).toBeUndefined();
    expect(o.receivedIn).toBeUndefined();
  });
});

describe("WizardSwap: amount paid and deposit received", () => {
  // The fields of "Retrieve exchange" (https://www.wizardswap.io/api).
  const DOC = {
    id: "wz1", type: "float", timestamp: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:30:00Z",
    currency_from: "btc", currency_to: "xmr", amount_from: "0.0098", expected_amount: "0.01", amount_to: "1.2",
    address_from: "bc1qdeposit", address_to: "4XMRpayout", extra_id_from: "", extra_id_to: "",
    tx_from: "btcin", tx_to: "xmrout", status: "finished", refund_address: "", refund_extra_id: "",
  };

  it("reads amount_from as the deposit that arrived, and never amount_to as the amount paid", async () => {
    answer(DOC);
    const o = await wizardswap().order!({ id: "wz1" }, user);
    expect(o).toMatchObject({ status: "done", amountIn: "0.01", expectedOut: "1.2", receivedIn: "0.0098", depositTxId: "btcin", payoutTxId: "xmrout" });
    expect(o.actualOut).toBeUndefined();
  });

  it("does not take amount_from as a deposit before one is seen", async () => {
    answer({ ...DOC, status: "waiting", amount_from: "0.01", tx_from: null, tx_to: null });
    const o = await wizardswap().order!({ id: "wz1" }, user);
    expect(o.status).toBe("waiting_deposit");
    expect(o.receivedIn).toBeUndefined();
  });

  it("reads the deposit once it is confirming", async () => {
    answer({ ...DOC, status: "confirming", tx_to: null });
    const o = await wizardswap().order!({ id: "wz1" }, user);
    expect(o.receivedIn).toBe("0.0098");
    expect(o.actualOut).toBeUndefined();
  });

  it("leaves the deposit out when amount_from is empty", async () => {
    answer({ ...DOC, status: "confirming", amount_from: null });
    const o = await wizardswap().order!({ id: "wz1" }, user);
    expect(o.receivedIn).toBeUndefined();
  });
});
