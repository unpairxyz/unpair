import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Boundary, reloadOnceOnChunkError } from "./boundary";
import { links } from "./links";
import { pageOf } from "./pages";
import "./theme.css";

// /how and /leave-kucoin-xmr are plain pages. Each loads on its own and never shows the swap.
const HowPage = lazy(() => import("./how"));
const ExitPage = lazy(() => import("./exit"));
const page = pageOf(window.location.pathname, import.meta.env.BASE_URL);

// Saved orders from the old address of this page come in the "#". Read them before the page reads the address.
// The page asks before it keeps any of them.
const moved = page === "app" ? links.readHash() : [];
reloadOnceOnChunkError();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Boundary>
      {page === "how" ? <Suspense fallback={null}><HowPage /></Suspense>
        : page === "leave-kucoin-xmr" ? <Suspense fallback={null}><ExitPage /></Suspense>
        : <App moved={moved} />}
    </Boundary>
  </StrictMode>,
);
