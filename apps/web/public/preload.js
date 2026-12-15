// Starts the first calls to /v1 while the page's code still loads. The page uses an answer only when it asks for the
// same link within 10 s. Nothing is stored. The quotes link must match the page's own: see src/preload.test.ts.
(function () {
  try {
    var tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    var pre = {};
    var get = function (path) {
      var p = fetch(path, { headers: { accept: "application/json", "x-timezone": tz } });
      p.catch(function () {});
      pre[path] = { at: Date.now(), p: p };
    };
    window.__unpairPre = pre;
    get("/v1/config");
    get("/v1/assets");
    var s = location.search;
    // An order page, or a link from the old app: no prices are needed first.
    if (location.hash.length > 1 || /[?&](order|route|swap|q|import)=/.test(s)) return;
    var q = new URLSearchParams(s);
    if (q.get("mode") === "parts") return;
    var ok = function (x) { return typeof x === "string" && /^[a-z0-9.-]{1,20}$/.test(x) ? x : undefined; };
    var num = /^\d*\.?\d+$/;
    // The last pair, when the user asked this browser to keep it.
    var mem = {};
    try {
      if (localStorage.getItem("keep") === "1") {
        var v = JSON.parse(localStorage.getItem("last") || "{}");
        mem = { from: ok(v.from), to: ok(v.to), amount: ok(v.amount) && num.test(v.amount) ? v.amount : undefined, mode: v.mode === "parts" ? "parts" : undefined };
      }
    } catch (e) { mem = {}; }
    var id = function (k) { var x = (q.get(k) || "").trim().toLowerCase(); return /^[a-z0-9-]{1,20}$/.test(x) ? x : undefined; };
    var other = function (coin, keep) { return keep && keep !== coin ? keep : coin === "btc" ? "xmr" : "btc"; };
    var from = id("from"), to = id("to");
    if (from && to && from === to) from = to = undefined;
    else if (from && !to) to = other(from, mem.to);
    else if (to && !from) from = other(to, mem.from);
    var a = (q.get("amount") || "").trim().replace(",", ".");
    var amount = num.test(a) && a.length <= 30 ? a : undefined;
    var last = from || amount ? {} : mem;
    if (!from && last.mode === "parts") return;
    from = from || last.from || "btc";
    to = to || last.to || "xmr";
    amount = amount || last.amount || "0.01";
    if (from === to || !(Number(amount) > 0)) return;
    var pr = q.get("priority");
    var priority = pr === "speed" || pr === "trust" || pr === "privacy" ? pr : "price";
    // The page's own first ask, not the person's: auto=1, so the server does not ask Trocador (see src/App.tsx).
    get("/v1/quotes?" + new URLSearchParams({ from: from, to: to, amount: amount, priority: priority, auto: "1" }));
  } catch (e) { /* the page asks by itself */ }
})();
