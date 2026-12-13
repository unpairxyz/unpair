import type { ProviderId, Quote } from "@unpair/core";
import { beluga } from "./beluga.js";
import { changenow } from "./changenow.js";
import { eigenwallet } from "./eigenwallet.js";
import { exolix } from "./exolix.js";
import { godex } from "./godex.js";
import { nanswap } from "./nanswap.js";
import { houdini } from "./houdini.js";
import { lifi } from "./lifi.js";
import { makerBoard, type MakerBoard } from "./makerboard.js";
import { oneclick } from "./oneclick.js";
import { relay } from "./relay.js";
import { trocador } from "./trocador.js";
import type { Provider, QuoteRequest } from "./types.js";
import { wizardswap } from "./wizardswap.js";

export interface ProviderEnv {
  HOUDINI_API_KEY?: string;
  HOUDINI_API_SECRET?: string;
  /** Houdini quote requests allowed per hour; 20 on the free tier. */
  HOUDINI_QUOTES_PER_HOUR?: string;
  CHANGENOW_API_KEY?: string;
  TROCADOR_API_KEY?: string;
  NANSWAP_API_KEY?: string;
  /** Beluga partner API: the gate token and the key, sent as X-Beluga-Gate and X-Beluga-Key. With both, Beluga orders are created here. */
  BELUGA_GATE?: string;
  BELUGA_KEY?: string;
  /** Godex partner key, sent as the public-key header. With it, Godex orders are created here. */
  GODEX_API_KEY?: string;
  /** Lowest Trocador KYC grade shown, A to D; C by default. */
  TROCADOR_MIN_KYC?: string;
  /** 1Click partner JWT, optional. Without it 1Click keeps a higher fee inside its price. */
  ONECLICK_JWT?: string;
  /** Our maker board on this server, such as http://127.0.0.1:8397. Without it eigenwallet uses the public list. */
  MAKERBOARD_URL?: string;
  /** "on" adds Relay. Off by default. */
  RELAY?: string;
  /** Relay key, optional. With it Relay quotes use /quote/v3, take Solana sources, and status is read by deposit address. */
  RELAY_API_KEY?: string;
  /** "on" adds LI.FI, whose routes the user signs in a phone wallet. Off by default. */
  LIFI?: string;
  /** LI.FI key, optional. Without it LI.FI allows 75 quotes in two hours. */
  LIFI_API_KEY?: string;
}

/** Every adapter whose keys are present. Houdini needs both halves of its credential. */
export function providers(env: ProviderEnv, opts: { board?: MakerBoard } = {}): Provider[] {
  const board = opts.board ?? (env.MAKERBOARD_URL ? makerBoard(env.MAKERBOARD_URL) : undefined);
  const list: Provider[] = [];
  if (env.HOUDINI_API_KEY && env.HOUDINI_API_SECRET) list.push(houdini(env.HOUDINI_API_KEY, env.HOUDINI_API_SECRET, Number(env.HOUDINI_QUOTES_PER_HOUR ?? 20) || 20));
  list.push(changenow(env.CHANGENOW_API_KEY));
  if (env.TROCADOR_API_KEY) list.push(trocador(env.TROCADOR_API_KEY, grade(env.TROCADOR_MIN_KYC)));
  list.push(exolix());
  list.push(godex(env.GODEX_API_KEY));
  list.push(nanswap(env.NANSWAP_API_KEY));
  list.push(wizardswap());
  list.push(eigenwallet(undefined, board));
  list.push(env.BELUGA_GATE && env.BELUGA_KEY ? beluga(undefined, undefined, { gate: env.BELUGA_GATE, key: env.BELUGA_KEY }) : beluga());
  list.push(oneclick(env.ONECLICK_JWT));
  if ((env.RELAY ?? "off").trim().toLowerCase() === "on") list.push(relay(env.RELAY_API_KEY));
  if ((env.LIFI ?? "off").trim().toLowerCase() === "on") list.push(lifi(env.LIFI_API_KEY));
  return list;
}

function grade(s: string | undefined): "A" | "B" | "C" | "D" {
  const g = (s ?? "C").trim().toUpperCase();
  return g === "A" || g === "B" || g === "D" ? g : "C";
}

export interface QuoteFailure { provider: ProviderId; message: string }

/**
 * Ask every provider that supports the pair, at once, with one deadline each. A failing provider is reported, not fatal.
 * `budgetMs`: the answer goes out after this long with the quotes found so far; a provider still asking is reported.
 */
export async function quoteAll(list: Provider[], req: QuoteRequest, opts: { budgetMs?: number } = {}): Promise<{ quotes: Quote[]; failures: QuoteFailure[] }> {
  const able = list.filter((p) => p.supports(req.from, req.to));
  const quotes: Quote[] = [];
  const failures: QuoteFailure[] = [];
  let done = false;
  const answered = new Set<ProviderId>();
  const jobs = able.map(async (p) => {
    try {
      const qs = await p.quote(req);
      if (!done) quotes.push(...qs);
    } catch (e) {
      if (!done) failures.push({ provider: p.id, message: e instanceof Error ? e.message : String(e) });
    } finally {
      answered.add(p.id);
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = opts.budgetMs === undefined ? null : new Promise<void>((r) => { timer = setTimeout(r, opts.budgetMs); });
  await (late ? Promise.race([Promise.all(jobs), late]) : Promise.all(jobs));
  clearTimeout(timer);
  done = true;
  for (const p of able) if (!answered.has(p.id)) failures.push({ provider: p.id, message: "no answer in the time limit" });
  // In the order of `able`, as before.
  const order = new Map(able.map((p, i) => [p.id, i]));
  quotes.sort((a, b) => (order.get(a.provider) ?? 0) - (order.get(b.provider) ?? 0));
  return { quotes, failures };
}
