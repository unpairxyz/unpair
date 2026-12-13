import { getJson } from "./types.js";

/**
 * Our maker board (services/makerboard): it asks every eigenwallet maker for a
 * quote every 5 minutes and checks the reserve proof in it. It runs on the same
 * server and answers on 127.0.0.1 only. It never gives a reserve proof or an
 * XMR address: only "verified" and an amount bucket.
 */
export interface BoardMaker {
  peer_id: string;
  version: string | null;
  agent?: string | null;
  /** Quoted in the latest round. */
  online: boolean;
  /** Listed by a rendezvous point in the latest round. */
  listed: boolean;
  clearnet: boolean;
  onion: boolean;
  via: string | null;
  addresses: string[];
  rendezvous: number;
  latency_ms: number | null;
  quote: { price_sats: number; min_sats: number; max_sats: number; refund: string; deposit_ratio: number | null; at: number } | null;
  reserve: { state: string; bucket: string | null; floor_xmr: number | null; covers_max: boolean | null; nodes: number; checked_at: number | null };
  /** The largest BTC amount, in satoshi, that the checked reserve backs. */
  checked_max_sats: number | null;
  group: { id: string; size: number } | null;
  uptime_24h: number | null;
  uptime_7d: number | null;
  vs_median_pct: number | null;
  change_24h_pct: number | null;
  first_seen: number;
  last_seen: number;
  last_ok: number | null;
  error: string | null;
}

export interface BoardSummary {
  summary: {
    /** When the latest round that worked finished. The age of the data. */
    updated_at: number;
    /** When the latest round started, also when it failed. */
    last_try_at?: number | null;
    /** False when the latest round failed and the board shows the round before it. */
    last_try_ok?: boolean;
    round_started_at: number | null;
    round_seconds: number | null;
    rendezvous: { host: string; ok: boolean; registrations: number | null }[];
    listed: number;
    online: number;
    selling: number;
    verified: number;
    operators: number;
    onion_only: number;
    stated_max_sats: number;
    checked_max_sats: number;
    median_price_sats: number | null;
  };
  interval_secs: number;
  tor: boolean;
  proof_nodes: number;
}

export interface MakerBoard {
  makers(): Promise<{ updatedAt: number; makers: BoardMaker[] }>;
  summary(): Promise<BoardSummary>;
}

/** Board data older than this is not used: the provider falls back to the public list. */
export const BOARD_MAX_AGE_MS = 20 * 60_000;
/** A maker must have answered in at least this share of the last 24 hours of checks. */
export const BOARD_MIN_UPTIME = 0.5;

type Fetch = typeof getJson;

export function makerBoard(baseUrl: string, fetchJson: Fetch = getJson, now: () => number = Date.now): MakerBoard {
  const base = baseUrl.replace(/\/+$/, "");
  let makersCache: { at: number; value: { updatedAt: number; makers: BoardMaker[] } } | null = null;
  let summaryCache: { at: number; value: BoardSummary } | null = null;
  const fresh = (updatedAtSecs: number) => {
    if (now() - updatedAtSecs * 1000 > BOARD_MAX_AGE_MS) throw new Error("maker board data is old");
  };
  return {
    async makers() {
      if (makersCache && now() - makersCache.at < 60_000) {
        fresh(makersCache.value.updatedAt);
        return makersCache.value;
      }
      const r = await fetchJson<{ updated_at?: number; makers?: BoardMaker[] }>(`${base}/makers`, { timeoutMs: 5_000 });
      if (r.status !== 200 || typeof r.body !== "object" || !Array.isArray(r.body.makers) || typeof r.body.updated_at !== "number") throw new Error(`maker board ${r.status}`);
      fresh(r.body.updated_at);
      const value = { updatedAt: r.body.updated_at, makers: r.body.makers };
      makersCache = { at: now(), value };
      return value;
    },
    async summary() {
      if (summaryCache && now() - summaryCache.at < 60_000) return summaryCache.value;
      const r = await fetchJson<BoardSummary>(`${base}/summary`, { timeoutMs: 5_000 });
      if (r.status !== 200 || typeof r.body !== "object" || !r.body.summary) throw new Error(`maker board ${r.status}`);
      summaryCache = { at: now(), value: r.body };
      return r.body;
    },
  };
}

/** Makers the eigenwallet route may offer: online now, selling, reserve checked, and up most of the last day. */
export function boardPicks(makers: BoardMaker[]): BoardMaker[] {
  return makers.filter((m) =>
    m.online && m.quote !== null && m.quote.price_sats > 0 && m.quote.max_sats > 0
    && m.reserve.state === "verified" && (m.checked_max_sats ?? 0) > 0
    && (m.uptime_24h === null || m.uptime_24h >= BOARD_MIN_UPTIME));
}

/** The address the app should dial: a clearnet one when there is one. */
export function dialAddress(m: BoardMaker): string {
  return m.addresses.find((a) => !a.startsWith("/onion")) ?? m.addresses[0] ?? "";
}
