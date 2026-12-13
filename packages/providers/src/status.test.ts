import { describe, expect, it } from "vitest";
import { status as beluga } from "./beluga.js";
import { status as changenow } from "./changenow.js";
import { status as exolix } from "./exolix.js";
import { status as godex } from "./godex.js";
import { status as houdini } from "./houdini.js";
import { status as nanswap } from "./nanswap.js";
import { status as trocador } from "./trocador.js";
import { status as wizardswap } from "./wizardswap.js";
import type { OrderStatus } from "./types.js";

// Every word each company documents, and what it means here. The doc links are on each status() function.
const WORDS: Record<string, [(s: string) => OrderStatus, Record<string, OrderStatus>]> = {
  nanswap: [nanswap, { waiting: "waiting_deposit", exchanging: "exchanging", sending: "exchanging", completed: "done", error: "failed" }],
  wizardswap: [wizardswap, {
    waiting: "waiting_deposit", confirming: "confirming", exchanging: "exchanging", sending: "exchanging", finished: "done",
    failed: "failed", refunded: "refunded", verifying: "action_required",
  }],
  exolix: [exolix, {
    wait: "waiting_deposit", confirmation: "confirming", confirmed: "exchanging", exchanging: "exchanging", sending: "exchanging",
    success: "done", overdue: "expired", refund: "action_required", refunded: "refunded",
  }],
  godex: [godex, {
    wait: "waiting_deposit", confirmation: "confirming", confirmed: "exchanging", exchanging: "exchanging", sending: "exchanging",
    sending_confirmation: "exchanging", success: "done", overdue: "expired", error: "failed", refunded: "refunded",
  }],
  changenow: [changenow, {
    new: "waiting_deposit", waiting: "waiting_deposit", confirming: "confirming", exchanging: "exchanging", sending: "exchanging",
    finished: "done", failed: "failed", refunded: "refunded", verifying: "action_required", expired: "expired",
  }],
  beluga: [beluga, {
    new: "waiting_deposit", awaiting_deposit: "waiting_deposit", awaiting_tokens: "waiting_deposit", confirming: "confirming",
    swapping: "exchanging", paying: "exchanging", crediting: "exchanging", completed: "done", expired: "expired",
    review: "action_required", refund_pending: "action_required", refunded: "refunded",
  }],
  trocador: [trocador, {
    new: "waiting_deposit", anonpaynew: "waiting_deposit", waiting: "waiting_deposit", confirming: "confirming",
    exchanging: "exchanging", sending: "exchanging", finished: "done", "paid partially": "action_required", failed: "failed",
    error: "failed", expired: "expired", halted: "action_required", refunded: "refunded",
  }],
};

describe("status words", () => {
  for (const [name, [map, words]] of Object.entries(WORDS)) {
    it(`${name}: every documented word`, () => {
      for (const [word, want] of Object.entries(words)) expect([word, map(word)]).toEqual([word, want]);
    });
    it(`${name}: a word the docs do not name sends the person to the company's page, not "swapping" forever`, () => {
      expect(map("deleted")).toBe("action_required");
      expect(map("")).toBe("action_required");
      // The words are exact: another case is not a known word.
      expect(map(Object.keys(words)[0]!.toUpperCase())).toBe("action_required");
    });
  }

  it("houdini: every documented number, and an unknown one", () => {
    const want: [number, OrderStatus][] = [
      [-2, "waiting_deposit"], [-1, "waiting_deposit"], [0, "waiting_deposit"], [1, "confirming"], [2, "exchanging"],
      [3, "exchanging"], [4, "done"], [5, "expired"], [6, "failed"], [7, "refunded"], [8, "action_required"],
    ];
    for (const [n, s] of want) expect([n, houdini(n)]).toEqual([n, s]);
  });

  it("only an expired order starts the late-deposit reads, so each company's timeout word maps to expired", () => {
    expect(exolix("overdue")).toBe("expired");
    expect(godex("overdue")).toBe("expired");
    expect(changenow("expired")).toBe("expired");
    expect(beluga("expired")).toBe("expired");
    expect(trocador("expired")).toBe("expired");
  });
});
