import { handoffUrl } from "../src/handoff";
import { links } from "../src/links";

// Read the saved orders of this host, then go to the main host. No network call is made here.
const next = handoffUrl(window.location, links.list());
if (next) {
  const a = document.getElementById("go");
  if (a instanceof HTMLAnchorElement) a.href = next;
  window.location.replace(next);
}
