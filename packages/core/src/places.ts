import type { ProviderId } from "./facts.js";

/**
 * Where a request comes from, as the edge (Cloudflare) sees its IP. `country` is ISO 3166-1 alpha-2, or Cloudflare's
 * T1 (Tor) or XX (not known). `region` is ISO 3166-2 ("UA-43"), when the edge sends a region.
 */
export interface Place {
  country?: string;
  region?: string;
}

/**
 * Regions of Ukraine under full sanctions or occupied, as ISO 3166-2 codes: Crimea (UA-43), Sevastopol (UA-40),
 * Donetsk (UA-14), Luhansk (UA-09), Zaporizhzhia (UA-23) and Kherson (UA-65). The edge gives the whole oblast, not the
 * occupied part, so Zaporizhzhia and Kherson are blocked as a whole. BLOCKED_REGIONS changes this list.
 */
export const SANCTIONED_REGIONS: readonly string[] = ["UA-43", "UA-40", "UA-14", "UA-09", "UA-23", "UA-65"];

/**
 * Region names the edge can send in place of a code, in lower case. Some IP databases put Crimea and Sevastopol in RU,
 * so these names count in RU too. Each maps to its ISO 3166-2 code in Ukraine.
 */
const REGION_NAMES: readonly (readonly [string, string])[] = [
  ["sevastopol", "UA-40"],
  ["crimea", "UA-43"],
  ["krym", "UA-43"],
  ["donetsk", "UA-14"],
  ["luhansk", "UA-09"],
  ["lugansk", "UA-09"],
  ["zaporizhzhia", "UA-23"],
  ["zaporizhia", "UA-23"],
  ["zaporozhye", "UA-23"],
  ["kherson", "UA-65"],
];

/** Region codes some IP databases use for Crimea and Sevastopol under RU. */
const RU_CODES: Readonly<Record<string, string>> = { CR: "UA-43", SEV: "UA-40" };

/**
 * The place of a request, from the edge's country, region code and region name headers. A region code comes as the
 * part after the dash ("43" for UA-43), or as the whole code.
 */
export function placeOf(country?: string | null, regionCode?: string | null, regionName?: string | null): Place {
  const c = country?.trim().toUpperCase() || undefined;
  const code = regionCode?.trim().toUpperCase() || undefined;
  const name = regionName?.trim().toLowerCase() || undefined;
  let region: string | undefined;
  if (c && code) {
    const full = code.includes("-") ? code : `${c}-${code}`;
    region = c === "RU" && RU_CODES[code] ? RU_CODES[code] : full;
  }
  // A region name of Ukraine's sanctioned regions wins in UA and RU, so a database that files Crimea under RU still matches.
  if (name && (c === "UA" || c === "RU")) {
    const hit = REGION_NAMES.find(([n]) => name.includes(n));
    if (hit) region = hit[1];
  }
  return { ...(c ? { country: c } : {}), ...(region ? { region } : {}) };
}

/** True when the place is on the list. A list entry with a dash is a region ("UA-43"); one without is a country. */
export function inPlaces(place: Place, list: readonly string[]): boolean {
  return list.some((p) => (p.includes("-") ? place.region === p : place.country === p));
}

/** Countries under full sanctions. Every company excludes them, and our own block refuses them first. */
const SANCTIONED = ["CU", "IR", "KP", "SY"] as const;
/** The US and its territories. */
const US = ["US", "PR", "GU", "VI", "AS", "MP", "UM"] as const;
/** The European Economic Area: the EU, Iceland, Liechtenstein and Norway. */
const EEA = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO"] as const;

/**
 * Places each company's own terms exclude, from the geoNote and sources in FACTS. When the user's place is on its
 * list, its routes are not shown and no order is made there. A company with no list of its own gets the sanctioned
 * countries and regions only. Update this with FACTS, from the same reads.
 */
export const EXCLUDED_PLACES: Readonly<Record<ProviderId, readonly string[]>> = {
  // US persons, sanctioned countries, and Tor used to get around country blocks.
  houdini: [...SANCTIONED, ...SANCTIONED_REGIONS, ...US, "T1"],
  // The UK, India, Russia and sanctioned countries. US users need a verified account, and our orders have none.
  changenow: [...SANCTIONED, ...SANCTIONED_REGIONS, "GB", "IN", "RU", ...US],
  eigenwallet: [],
  exolix: [...SANCTIONED, ...SANCTIONED_REGIONS],
  godex: [...SANCTIONED, ...SANCTIONED_REGIONS, ...US],
  // Residents and citizens of the US, the EEA, China, Russia and Iran. We can see only where the IP is.
  trocador: [...SANCTIONED, ...SANCTIONED_REGIONS, ...US, ...EEA, "CN", "RU"],
  nanswap: [...SANCTIONED, ...SANCTIONED_REGIONS, ...US, "SD", "BD", "BO"],
  wizardswap: [],
  oneclick: [...SANCTIONED, ...SANCTIONED_REGIONS],
  beluga: [...SANCTIONED, ...SANCTIONED_REGIONS],
  relay: [...SANCTIONED, ...SANCTIONED_REGIONS],
  lifi: [...SANCTIONED, ...SANCTIONED_REGIONS, ...US],
};

/** True when the company's terms exclude the place. A place with no country (a local run) is never excluded. */
export function excludesPlace(provider: ProviderId, place: Place): boolean {
  if (!place.country) return false;
  return inPlaces(place, EXCLUDED_PLACES[provider] ?? []);
}

/** What the page shows for a company left out because its terms exclude the user's place. */
export function placeNote(): string {
  return "Its terms do not allow users from your country or region. Its routes are not shown.";
}
