import { useEffect } from "react";

/** The theme the user chose in Options, read once. "system" leaves the page to the device. For the plain pages. */
export function useStoredTheme() {
  useEffect(() => {
    let t: string | null = null;
    try { t = localStorage.getItem("theme"); } catch { /* private mode */ }
    if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
  }, []);
}

/** Sets the title, the description and the canonical link of a plain page, for search and for shared links. */
export function setHead(title: string, description: string, url: string) {
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute("content", description);
  document.querySelector('link[rel="canonical"]')?.setAttribute("href", url);
}
