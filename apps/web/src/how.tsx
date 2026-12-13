import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type ConfigResponse } from "./api";
import { COMPANIES_FAILED, COMPANIES_LEAD, COMPANIES_TITLE, HOW_DESCRIPTION, HOW_LEAD, HOW_SECTIONS, HOW_TITLE, kindLine } from "./howcopy";
import { pageHref } from "./pages";
import { setHead, useStoredTheme } from "./storedtheme";
import { ContactRow } from "./contact";
import { Brand, ProviderMark, providerName } from "./ui";

const BASE = import.meta.env.BASE_URL;

type Companies = { s: "loading" } | { s: "error" } | { s: "ok"; cfg: ConfigResponse };

/**
 * The /how page: what Unpair does, who sees what, what is kept, fees, risks and where to get help.
 * A plain page with no swap on it. The company list comes from the server, so it shows only the companies asked now.
 */
export default function HowPage() {
  useStoredTheme();
  const [co, setCo] = useState<Companies>({ s: "loading" });
  useEffect(() => {
    setHead(`${HOW_TITLE} · Unpair`, HOW_DESCRIPTION, new URL(pageHref("how", BASE), window.location.origin).href);
    let live = true;
    api.config().then((cfg) => live && setCo({ s: "ok", cfg }), () => live && setCo({ s: "error" }));
    return () => { live = false; };
  }, []);
  const home = pageHref("app", BASE);

  return (
    <div className="app">
      <div className="col how-col">
        <main className="page how" aria-labelledby="how-h">
          <header className="top">
            <a className="ibtn" href={home} aria-label="Back to the swap"><ArrowLeft size={22} aria-hidden="true" /></a>
            <h1 id="how-h">{HOW_TITLE}</h1>
            <a className="ibtn how-brand" href={home} aria-label="Unpair, home"><Brand size={28} /></a>
          </header>

          <section className="how-lead">
            {HOW_LEAD.map((p) => <p key={p}>{p}</p>)}
          </section>

          <nav className="how-toc" aria-label="On this page">
            {HOW_SECTIONS.map((s) => <a key={s.id} className="chip" href={`#${s.id}`}>{s.title}</a>)}
            <a className="chip" href="#companies">{COMPANIES_TITLE}</a>
          </nav>

          {HOW_SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="how-sec" aria-labelledby={`${s.id}-h`}>
              <h2 className="group-h" id={`${s.id}-h`}>{s.title}</h2>
              <div className="group words">
                {s.paras.map((p) => <p key={p}>{p}</p>)}
                {s.list && <ul className="how-list">{s.list.map((l) => <li key={l}>{l}</li>)}</ul>}
              </div>
            </section>
          ))}

          <section id="companies" className="how-sec" aria-labelledby="companies-h">
            <h2 className="group-h" id="companies-h">{COMPANIES_TITLE}</h2>
            <p className="group-n">{COMPANIES_LEAD}</p>
            <div className="group" aria-busy={co.s === "loading"}>
              {co.s === "loading" && <div className="row"><span className="main"><span className="s">Loading</span></span></div>}
              {co.s === "error" && <div className="row"><span className="main"><span className="s">{COMPANIES_FAILED}</span></span></div>}
              {co.s === "ok" && co.cfg.providers.map((id) => {
                const f = co.cfg.facts[id];
                return (
                  <div key={id} className="row">
                    <ProviderMark p={id} />
                    <span className="main">
                      <span className="t"><span className="name">{f?.name ?? providerName(id)}</span></span>
                      <span className="s"><span className="sub">{kindLine(f?.kind ?? "", f?.execution ?? "")}</span></span>
                    </span>
                    {f?.termsUrl && <a className="btn-s" href={f.termsUrl} target="_blank" rel="noreferrer noopener" aria-label={`${f.name} terms`}>Terms</a>}
                  </div>
                );
              })}
            </div>
          </section>

          <div className="cta how-cta">
            <a className="primary press" href={home}>Compare prices</a>
          </div>
          <ContactRow />
        </main>
      </div>
    </div>
  );
}
