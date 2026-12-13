/**
 * The old Unpair Zcash app used to be served at unpair.xyz. It is gone. Its links were "/?swap=<id>" (a swap held on
 * the server) and "/?q=<id>" (a swap whose key stayed in the browser). A swap of the second kind wrote a recovery file:
 * 24 words and a birthday height. This page cannot open that file, but any Zcash wallet that restores 24 words and a
 * birthday height can. Nothing here calls our server.
 */

/** True when the address is a link from the old Zcash app. */
export function fromOldApp(search: string): boolean {
  const p = new URLSearchParams(search);
  return [p.get("swap"), p.get("q")].some((v) => v !== null && /^[0-9a-f]{32}$/.test(v));
}

/** The help line for a recovery file from the old app. */
export const RECOVERY_LINE = "Have an Unpair recovery file? Restore its 24 words and birthday height in Zingo! or Zkool.";
