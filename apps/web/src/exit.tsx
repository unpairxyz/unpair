import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { EXIT_DESCRIPTION, EXIT_SECTIONS, EXIT_SWAP, EXIT_TITLE, exitLead } from "./exitcopy";
import { pageHref, swapXmrHref } from "./pages";
import { setHead, useStoredTheme } from "./storedtheme";
import { ContactRow } from "./contact";
import { Brand } from "./ui";

const BASE = import.meta.env.BASE_URL;

/**
 * The /leave-kucoin-xmr page: KuCoin's dates, and how to move XMR out in safe steps. A plain page with no swap on it.
 * Its words are in exitcopy.ts.
 */
export default function ExitPage() {
  useStoredTheme();
  const [now] = useState(() => Date.now());
  useEffect(() => {
    setHead(`${EXIT_TITLE} · Unpair`, EXIT_DESCRIPTION, new URL(pageHref("leave-kucoin-xmr", BASE), window.location.origin).href);
  }, []);
  const home = pageHref("app", BASE);

  return (
    <div className="app">
      <div className="col how-col">
        <main className="page how" aria-labelledby="exit-h">
          <header className="top">
            <a className="ibtn" href={home} aria-label="Back to the swap"><ArrowLeft size={22} aria-hidden="true" /></a>
            <h1 id="exit-h">{EXIT_TITLE}</h1>
            <a className="ibtn how-brand" href={home} aria-label="Unpair, home"><Brand size={28} /></a>
          </header>

          <section className="how-lead">
            {exitLead(now).map((p) => <p key={p}>{p}</p>)}
          </section>

          {EXIT_SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="how-sec" aria-labelledby={`${s.id}-h`}>
              <h2 className="group-h" id={`${s.id}-h`}>{s.title}</h2>
              <div className="group words">
                {s.paras.map((p) => <p key={p}>{p}</p>)}
                {s.list && <ul className="how-list">{s.list.map((l) => <li key={l}>{l}</li>)}</ul>}
              </div>
              {s.swap && (
                <div className="exit-swap">
                  <a className="primary press" href={swapXmrHref(BASE)}>{EXIT_SWAP}<ArrowRight size={20} aria-hidden="true" /></a>
                </div>
              )}
            </section>
          ))}

          <p className="group-n exit-more"><a href={pageHref("how", BASE)}>How Unpair works</a></p>
          <ContactRow />
        </main>
      </div>
    </div>
  );
}
