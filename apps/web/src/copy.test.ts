import { describe, expect, it } from "vitest";

// Every source file of the page, as text. Tests are left out: they name the banned words on purpose.
const files = import.meta.glob<string>(["./*.ts", "./*.tsx", "!./*.test.ts", "!./*.test.tsx"], { query: "?raw", import: "default", eager: true });

/** Words the page never uses. "mix" as a whole word only. */
const BANNED: [string, RegExp][] = [
  ["trustless", /trustless/i],
  ["non custodial", /non.?custodial/i],
  ["mix", /\bmix(es|ed|ing|er)?\b/i],
  ["unlink", /unlink/i],
  ["anonymous", /anonym/i],
  ["untraceable", /untraceable/i],
  ["em dash", /\u2014/],
];

describe("the page's words", () => {
  it("reads every source file", () => {
    expect(Object.keys(files).length).toBeGreaterThan(20);
    expect(Object.keys(files).some((f) => f.endsWith(".test.ts"))).toBe(false);
  });
  for (const [name, rx] of BANNED) {
    it(`never says ${name}`, () => {
      const hits = Object.entries(files).flatMap(([f, text]) => text.split("\n").map((line, i) => [f, i + 1, line] as const).filter(([, , line]) => rx.test(line)).map(([f2, n]) => `${f2}:${n}`));
      expect(hits).toEqual([]);
    });
  }
  it("puts no 'private' on a button", () => {
    const hits = Object.entries(files).filter(([, text]) => /<button[^>]*>[^<]*\bprivate\b[^<]*<\/button>/i.test(text)).map(([f]) => f);
    expect(hits).toEqual([]);
  });
});
