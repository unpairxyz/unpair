import { afterEach, describe, expect, it, vi } from "vitest";
import { godex } from "./godex.js";

const user = { ip: "203.0.113.9", userAgent: "test", timezone: "UTC" };
const XMR = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";

/** Every call gets `body`. No call leaves the process. */
function mock(body: unknown): string[] {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify(body), { status: 200 }); }));
  return urls;
}
afterEach(() => vi.unstubAllGlobals());

const tx = (over: Record<string, unknown>) => ({
  transaction_id: "g-1", status: "wait", deposit: "bc1qdeposit", withdrawal: XMR, deposit_amount: "0.1", withdrawal_amount: "13.1",
  real_deposit_amount: "0", real_withdrawal_amount: "0", ...over,
});

describe("godex status read", () => {
  it("gives the amount it sent and the deposit that arrived, from its real_ fields, once done", async () => {
    const urls = mock(tx({ status: "success", real_deposit_amount: "0.098", real_withdrawal_amount: "12.83", hash_out: "out" }));
    const o = await godex("k").order!({ id: "g-1" }, user);
    expect(urls[0]).toBe("https://api.godex.io/api/v1/transaction/g-1");
    expect(o).toMatchObject({ status: "done", amountIn: "0.1", expectedOut: "13.1", receivedIn: "0.098", actualOut: "12.83" });
  });

  it("gives no amount while it is 0 or the order is not done", async () => {
    mock(tx({}));
    const wait = await godex("k").order!({ id: "g-1" }, user);
    expect(wait.receivedIn).toBeUndefined();
    expect(wait.actualOut).toBeUndefined();
    mock(tx({ status: "exchanging", real_deposit_amount: "0.1", real_withdrawal_amount: "13.0" }));
    const running = await godex("k").order!({ id: "g-1" }, user);
    expect(running.receivedIn).toBe("0.1");
    expect(running.actualOut).toBeUndefined();
  });
});
