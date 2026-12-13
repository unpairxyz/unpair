import { Component, type ReactNode } from "react";

const RELOADED = "chunk-reload";

/** After a new release, an open page may ask for code files that are gone. Reload once to get the new ones. The order link stays in the address, so an open order opens again. */
export function reloadOnceOnChunkError(): void {
  window.addEventListener("vite:preloadError", (e) => {
    try {
      if (sessionStorage.getItem(RELOADED) === "1") return;
      sessionStorage.setItem(RELOADED, "1");
    } catch {
      return;
    }
    e.preventDefault();
    location.reload();
  });
}

/** If a part of the page fails to load or draw, show a reload button, not an empty page. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app"><div className="col"><div className="page">
        <div className="note-row" role="alert">
          <span className="main"><b>Part of the page did not load.</b><span className="s">Reload to try again. An open order keeps its link in the address bar.</span></span>
        </div>
        <div className="cta"><button type="button" className="primary press" onClick={() => location.reload()}>Reload</button></div>
      </div></div></div>
    );
  }
}
