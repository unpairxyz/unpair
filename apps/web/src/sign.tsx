import { Check, ExternalLink, LoaderCircle, RefreshCw, Smartphone, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type EvmSignTx, type SignStatusView, type SignTx } from "./api";
import { amount, sig6 } from "./format";
import { isBusy, nextWait } from "./poll";
import { Qr } from "./qr";
import { Sheet } from "./sheet";
import { Copy } from "./ui";
import {
  MemoryStorage, SOLANA_LIFI_ID, SOL_CHAINS, SOL_TX_FRESH_MS, WC_PROJECT_ID, WC_RELAY, accountFor, approveTx, approveWaitSec, caip, explorerAddr, explorerTx, isSolSig, isTxHash, shortAddr, solAccountFor,
} from "./wc";

/** The WalletConnect client, loaded only when this sheet opens. */
type Client = Awaited<ReturnType<typeof import("@walletconnect/sign-client")["SignClient"]["init"]>>;

/** Hashes of the steps already sent: the reset of an old approval to 0, and the approval. */
type Done = { reset?: string; approve?: string };

/** Where the signing is now. Each stage is one screen in the sheet. */
type Stage =
  | { s: "starting" }
  | { s: "pair"; uri: string }
  | { s: "fetching"; address: string }
  | { s: "approve"; address: string; tx: EvmSignTx; done: Done; reset: boolean; sending: boolean }
  | { s: "wait"; address: string; tx: EvmSignTx; done: Done; next: "approve" | "swap"; left: number }
  | { s: "swap"; address: string; tx: SignTx; done: Done; sending: boolean }
  | { s: "track"; address: string; tx: SignTx; done: Done; hash: string; status: SignStatusView | null }
  /** `sent`: the swap request went to the phone, so the swap may be sent. Then there is no "Start again". */
  | { s: "error"; message: string; sent?: { address: string; chainId: number } };

const ENDED = ["done", "failed", "refunded"];
/** LI.FI asks to read the status every 10 to 30 seconds. */
const POLL_MS = 15_000;
const MAYBE_SENT = "Check your wallet before you try again. The swap may already be sent.";

/** The user said no in the wallet: nothing was sent. */
const refused = (m: string): boolean => /reject|denied|cancel|declin/i.test(m);

/** A wallet's error to a short line. */
function said(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  if (refused(m)) return "You said no in your wallet. Nothing was sent.";
  if (/expired/i.test(m)) return "The QR code expired. Make a new one.";
  return m.slice(0, 200) || "Something went wrong.";
}

/** The pairing topic in a WalletConnect URI: "wc:<topic>@2?...". */
const pairingTopic = (uri: string): string | null => /^wc:([0-9a-f]+)@/i.exec(uri)?.[1] ?? null;

/** Close the client's link to the relay. */
const closeRelay = (c: Client | null | undefined): void => {
  const relayer = c?.core.relayer as { transportClose?: () => Promise<void> } | undefined;
  void relayer?.transportClose?.().catch(() => {});
};

/** The chain id for explorer links: LI.FI's number for Solana, or the EVM chain id. */
const chainOf = (tx: SignTx): number => (tx.kind === "solana" ? SOLANA_LIFI_ID : tx.chainId);

/**
 * Sign a route on your own phone wallet, through WalletConnect. The page shows a QR code. You scan it with your
 * phone wallet, and you sign there. The page gets your wallet address, never your keys. Nothing is stored: the
 * WalletConnect keys live in memory only, and the connection ends when this sheet closes.
 *
 * Solana uses WalletConnect's "solana" namespace and solana_signAndSendTransaction, not a Solana Pay transaction
 * request. With Solana Pay the wallet gets the transaction from our server itself, so the page never learns which
 * transaction was made and cannot follow it without the server keeping a record. Our server would also see the
 * phone's IP address next to its wallet address. With WalletConnect, the page asks our server, as for EVM, and the
 * wallet gives the signature back to the page. The WalletConnect relay sees the IP addresses of the page and the phone,
 * as it does for EVM. It cannot read the messages: they are end-to-end encrypted.
 */
export default function SignSheet({ quoteSet, routeId, payout, fromId, chainId, fromSymbol, toSymbol, amountIn, onClose }: {
  quoteSet: string; routeId: string; payout: string; fromId: string; chainId: number | undefined; fromSymbol: string; toSymbol: string; amountIn: string; onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ s: "starting" });
  const [tries, setTries] = useState(0);
  const client = useRef<Client | null>(null);
  const topic = useRef<string | null>(null);
  const live = useRef(true);
  /** 429 answers to status reads since the last good read, and the last Retry-After. */
  const slow = useRef<{ busy: number; retryAfterMs?: number }>({ busy: 0 });
  const sol = chainId === SOLANA_LIFI_ID;
  /** The Solana chain name the wallet gave, for its requests. */
  const solChain = useRef<string>(SOL_CHAINS[0]);
  /** When the page got the transaction. A Solana transaction ends after about one minute. */
  const gotAt = useRef(0);

  /** Ask our server for the transaction for this wallet, and check it is for this wallet and chain. */
  const getTx = async (address: string): Promise<SignTx> => {
    const { tx } = await api.signTx({ quoteSet, routeId, fromAddress: address, payoutAddress: payout });
    const ok = sol
      ? tx.kind === "solana" && tx.from === address
      : tx.kind === "evm" && tx.chainId === chainId && tx.from.toLowerCase() === address.toLowerCase();
    if (!ok) throw new Error("The transaction is not for this wallet. Nothing was sent.");
    gotAt.current = Date.now();
    return tx;
  };

  /** End the session with the phone. Nothing about it is kept. */
  const end = async (): Promise<void> => {
    const c = client.current;
    const t = topic.current;
    topic.current = null;
    if (c && t) await c.disconnect({ topic: t, reason: { code: 6000, message: "User disconnected." } }).catch(() => {});
  };

  // Pair with the phone, then get the transaction from our server.
  useEffect(() => {
    live.current = true;
    let stop = false;
    const set = (s: Stage) => { if (!stop) setStage(s); };
    void (async () => {
      try {
        if (!chainId) throw new Error("This coin cannot be signed here.");
        const { SignClient } = await import("@walletconnect/sign-client");
        const origin = window.location.origin;
        const made = !client.current;
        const c = client.current ?? await SignClient.init({
          projectId: WC_PROJECT_ID,
          relayUrl: WC_RELAY,
          // In memory only: nothing goes to localStorage or IndexedDB.
          storage: new MemoryStorage() as never,
          telemetryEnabled: false,
          logger: "error",
          metadata: { name: "Unpair", description: "Swap coins. You sign on your phone.", url: origin, icons: [`${origin}${import.meta.env.BASE_URL}apple-touch-icon.png`] },
        });
        // The sheet closed, or "Start again" was tapped, while the client started: close this client, keep nothing.
        if (stop || !live.current) { if (made && c !== client.current) closeRelay(c); return; }
        if (made) {
          client.current = c;
          c.on("session_delete", () => {
            topic.current = null;
            if (!live.current) return;
            setStage((x) => (x.s === "track" ? x
              : x.s === "swap" && x.sending ? { s: "error", message: MAYBE_SENT, sent: { address: x.address, chainId: chainOf(x.tx) } }
              : { s: "error", message: "The wallet closed the connection." }));
          });
        }
        const { uri, approval } = await c.connect({
          optionalNamespaces: sol
            ? { solana: { chains: [...SOL_CHAINS], methods: ["solana_signAndSendTransaction"], events: [] } }
            : { eip155: { chains: [caip(chainId)], methods: ["eth_sendTransaction", "wallet_switchEthereumChain"], events: ["chainChanged", "accountsChanged"] } },
        });
        if (stop || !live.current) {
          // Drop the new pairing, so the phone cannot join it later.
          const pt = uri ? pairingTopic(uri) : null;
          if (pt) await c.core.pairing.disconnect({ topic: pt }).catch(() => {});
          if (!live.current) closeRelay(c);
          return;
        }
        if (!uri) throw new Error("No pairing code came back. Try again.");
        set({ s: "pair", uri });
        const session = await approval();
        topic.current = session.topic;
        if (stop || !live.current) { await end(); if (!live.current) closeRelay(c); return; }
        const accounts = Object.values(session.namespaces).flatMap((n) => n.accounts);
        let address: string | null;
        if (sol) {
          const acc = solAccountFor(accounts);
          if (!acc) throw new Error("Your wallet gave no Solana address. Use a wallet that has Solana.");
          if (!(session.namespaces["solana"]?.methods ?? []).includes("solana_signAndSendTransaction")) throw new Error("Your wallet cannot send this transaction from here. Use a different wallet.");
          solChain.current = acc.chain;
          address = acc.address;
        } else {
          address = accountFor(accounts, chainId);
        }
        if (!address) throw new Error("Your wallet gave no address on this chain. Use a wallet that has this chain.");
        set({ s: "fetching", address });
        const tx = await getTx(address);
        set(tx.kind === "evm" && tx.approval ? { s: "approve", address, tx, done: {}, reset: !!tx.approval.resetFirst, sending: false } : { s: "swap", address, tx, done: {}, sending: false });
      } catch (e) {
        set({ s: "error", message: said(e) });
      }
    })();
    return () => { stop = true; };
  }, [tries]);

  // Close: end the connection with the phone, and close the link to the relay.
  useEffect(() => () => {
    live.current = false;
    const c = client.current;
    void end().then(() => closeRelay(c)).catch(() => {});
  }, []);

  // The wait after an approval, so it is in a block before the next step.
  useEffect(() => {
    if (stage.s !== "wait") return;
    if (stage.left <= 0) {
      const { address, tx, done } = stage;
      setStage(stage.next === "approve" ? { s: "approve", address, tx, done, reset: false, sending: false } : { s: "swap", address, tx, done, sending: false });
      return;
    }
    const t = setTimeout(() => setStage({ ...stage, left: stage.left - 1 }), 1000);
    return () => clearTimeout(t);
  }, [stage]);

  // Read the status until it ends. After a 429 the next read waits longer, until a read works again.
  useEffect(() => {
    if (stage.s !== "track" || (stage.status && ENDED.includes(stage.status.status))) return;
    const t = setTimeout(() => {
      api.signStatus(stage.hash, fromId).then((status) => {
        if (!live.current) return;
        slow.current = { busy: 0 };
        setStage((x) => (x.s === "track" && x.hash === stage.hash ? { ...x, status } : x));
        if (ENDED.includes(status.status)) void end();
      }).catch((e: unknown) => {
        if (isBusy(e)) slow.current = { busy: slow.current.busy + 1, ...(e.retryAfterMs !== undefined ? { retryAfterMs: e.retryAfterMs } : {}) };
        setStage((x) => (x.s === "track" ? { ...x } : x));
      });
    }, nextWait(stage.status ? POLL_MS : 4_000, slow.current.busy, slow.current.retryAfterMs));
    return () => clearTimeout(t);
  }, [stage]);

  const send = async (txp: { from: string; to: string; data: string; value: string; gas?: string }, chainId: number): Promise<string> => {
    const c = client.current;
    const t = topic.current;
    if (!c || !t) throw new Error("The connection to your wallet ended. Start again.");
    const hash = await c.request<unknown>({ topic: t, chainId: caip(chainId), request: { method: "eth_sendTransaction", params: [txp] } });
    if (!isTxHash(hash)) throw new Error("Your wallet gave back no transaction hash.");
    return hash;
  };

  /** Solana: the wallet signs and sends, and gives back the signature. */
  const sendSol = async (transaction: string): Promise<string> => {
    const c = client.current;
    const t = topic.current;
    if (!c || !t) throw new Error("The connection to your wallet ended. Start again.");
    const res = await c.request<unknown>({ topic: t, chainId: solChain.current, request: { method: "solana_signAndSendTransaction", params: { transaction } } });
    const sig = typeof res === "object" && res !== null && "signature" in res ? (res as { signature: unknown }).signature : null;
    if (!isSolSig(sig)) throw new Error("Your wallet gave back no transaction signature.");
    return sig;
  };

  const approve = () => {
    if (stage.s !== "approve" || stage.sending || !stage.tx.approval) return;
    const { address, tx, done, reset } = stage;
    setStage({ ...stage, sending: true });
    // An approval sent twice does no harm: it sets the same exact amount. So "Start again" stays safe here.
    send(approveTx(address, tx.approval!, reset), tx.chainId)
      .then((h) => setStage(reset
        ? { s: "wait", address, tx, done: { ...done, reset: h }, next: "approve", left: approveWaitSec(tx.chainId) }
        : { s: "wait", address, tx, done: { ...done, approve: h }, next: "swap", left: approveWaitSec(tx.chainId) }))
      .catch((e) => setStage({ s: "error", message: said(e) }));
  };

  const swap = () => {
    if (stage.s !== "swap" || stage.sending) return;
    const { address, done } = stage;
    setStage({ ...stage, sending: true });
    void (async () => {
      let tx: SignTx = stage.tx;
      // Solana: the transaction ends about one minute after it was made. When it is older, get a new one. Nothing
      // was sent yet, so a failure here is safe to try again.
      if (tx.kind === "solana" && Date.now() - gotAt.current > SOL_TX_FRESH_MS) {
        try {
          tx = await getTx(address);
          if (!live.current) return;
          setStage({ s: "swap", address, tx, done, sending: true });
        } catch (e) {
          setStage({ s: "error", message: said(e) });
          return;
        }
      }
      const signed: SignTx = tx;
      const sent = signed.kind === "solana"
        ? sendSol(signed.transaction)
        : send({ from: address, to: signed.to, data: signed.data, value: signed.value, ...(signed.gas ? { gas: signed.gas } : {}) }, signed.chainId);
      sent
        .then((h) => setStage({ s: "track", address, tx: signed, done, hash: h, status: null }))
        .catch((e) => {
          const m = said(e);
          // The request reached the phone. Unless the user said no, the swap may be sent: do not offer it again.
          const safe = refused(m) || /connection to your wallet ended/.test(m);
          setStage(safe ? { s: "error", message: m } : { s: "error", message: MAYBE_SENT, sent: { address, chainId: chainOf(signed) } });
        });
    })();
  };

  const retry = () => { void end(); setStage({ s: "starting" }); setTries((n) => n + 1); };

  const steps = (tx: SignTx, at: "reset" | "approve" | "swap" | "track", done: Done, hash?: string) => {
    if (tx.kind === "solana") {
      return (
        <ol className="sign-steps">
          <li className={hash ? "done" : at === "swap" ? "on" : ""}>
            <b>Sign the swap</b>
            <span>It sends {amount(amountIn, fromSymbol)} {fromSymbol} to a NEAR Intents deposit address. We checked that this address pays your address. You get about {sig6(tx.amountOut)} {toSymbol}.</span>
            {hash && <TxLink chainId={SOLANA_LIFI_ID} hash={hash} />}
          </li>
        </ol>
      );
    }
    const reset = !!tx.approval?.resetFirst;
    let n = 0;
    const num = () => (tx.approval ? `${++n}. ` : "");
    return (
      <ol className="sign-steps">
        {reset && (
          <li className={done.reset ? "done" : at === "reset" ? "on" : ""}>
            <b>{num()}Set the old approval to 0</b>
            <span>{fromSymbol} needs this before a new approval. Your wallet may show 0. That is correct.</span>
            {done.reset && <TxLink chainId={tx.chainId} hash={done.reset} />}
          </li>
        )}
        {tx.approval && (
          <li className={done.approve ? "done" : at === "approve" ? "on" : ""}>
            <b>{num()}Approve {amount(amountIn, fromSymbol)} {fromSymbol}</b>
            <span>Exactly this amount, never more.</span>
            {done.approve && <TxLink chainId={tx.chainId} hash={done.approve} />}
          </li>
        )}
        <li className={hash ? "done" : at === "swap" ? "on" : ""}>
          <b>{num()}Sign the swap</b>
          <span>It sends {amount(amountIn, fromSymbol)} {fromSymbol} to the LI.FI contract. You get about {sig6(tx.amountOut)} {toSymbol}.</span>
          {hash && <TxLink chainId={tx.chainId} hash={hash} />}
        </li>
      </ol>
    );
  };

  let body: React.ReactNode = null;
  let foot: React.ReactNode = null;
  switch (stage.s) {
    case "starting":
      body = <p className="sheet-p"><LoaderCircle className="spin" size={18} aria-hidden="true" /> Making a QR code.</p>;
      break;
    case "pair":
      body = (
        <>
          <p className="sheet-p">Scan with your phone wallet. You sign on your phone. This page never sees your keys.</p>
          <div className="qr sign-qr" role="img" aria-label="QR code to connect your phone wallet"><Qr text={stage.uri} /></div>
          <p className="qr-l">{sol ? "Use a Solana wallet app that supports WalletConnect." : "Use a wallet app that supports WalletConnect."} Open its scanner, then scan this code.</p>
          <div className="group stack">
            <div className="row save-row">
              <span className="main"><span className="t"><span className="name">On this phone?</span></span><span className="s"><span className="sub">Open the wallet app, or copy the code into it.</span></span></span>
              <Copy text={stage.uri} label="Copy code" />
            </div>
          </div>
        </>
      );
      foot = <a className="primary press" href={stage.uri}><Smartphone size={18} aria-hidden="true" /> Open in wallet app</a>;
      break;
    case "fetching":
      body = (
        <>
          <Wallet address={stage.address} />
          <p className="sheet-p"><LoaderCircle className="spin" size={18} aria-hidden="true" /> Getting the transaction. We check it before your wallet sees it.</p>
        </>
      );
      break;
    case "approve":
      body = <><Wallet address={stage.address} /><Payout payout={payout} toSymbol={toSymbol} />{steps(stage.tx, stage.reset ? "reset" : "approve", stage.done)}<p className="sheet-p">Look at your phone after you tap. Check the amount there.</p></>;
      foot = <button type="button" className="primary press" disabled={stage.sending} onClick={approve}>{stage.sending ? <><LoaderCircle className="spin" size={20} aria-hidden="true" /> Waiting for your phone</> : stage.reset ? "Set to 0 on your phone" : "Approve on your phone"}</button>;
      break;
    case "wait":
      body = <><Wallet address={stage.address} /><Payout payout={payout} toSymbol={toSymbol} />{steps(stage.tx, stage.next, stage.done)}<p className="sheet-p">The approval must be in a block first. Wait {stage.left} s.</p></>;
      foot = <button type="button" className="primary press" disabled>Wait {stage.left} s</button>;
      break;
    case "swap":
      body = (
        <>
          <Wallet address={stage.address} />
          <Payout payout={payout} toSymbol={toSymbol} />
          {steps(stage.tx, "swap", stage.done)}
          <p className="sheet-p">{stage.tx.kind === "solana"
            ? "Sign within one minute. After that, the page gets a new transaction first. Check the amount on your phone."
            : "If your wallet says the swap will fail, wait a little and try again. The approval may not be in a block yet."}</p>
        </>
      );
      foot = <button type="button" className="primary press" disabled={stage.sending} onClick={swap}>{stage.sending ? <><LoaderCircle className="spin" size={20} aria-hidden="true" /> Waiting for your phone</> : "Sign the swap on your phone"}</button>;
      break;
    case "track": {
      const st = stage.status;
      body = (
        <>
          <Wallet address={stage.address} />
          <Payout payout={payout} toSymbol={toSymbol} />
          {steps(stage.tx, "track", stage.done, stage.hash)}
          <div className="group">
            <div className="row kv"><span className="k">Status</span><span className="v">{statusLine(st, toSymbol)}</span></div>
            {st?.amountOut && <div className="row kv"><span className="k">{st.status === "refunded" ? "Sent back" : "You got"}</span><span className="v num">{sig6(st.amountOut)} {st.amountSymbol ?? toSymbol}</span></div>}
          </div>
          {st?.trackUrl && <p className="sheet-p"><a href={st.trackUrl} target="_blank" rel="noreferrer noopener">Follow it on LI.FI <ExternalLink size={14} aria-hidden="true" /></a></p>}
          <p className="sheet-p">This page does not keep this swap. Keep the transaction link if you want to follow it later.</p>
        </>
      );
      foot = <button type="button" className="primary press" onClick={onClose}>{st && ENDED.includes(st.status) ? "Done" : "Close"}</button>;
      break;
    }
    case "error": {
      const look = stage.sent ? explorerAddr(stage.sent.chainId, stage.sent.address) : null;
      body = (
        <>
          <p className="err-box" role="alert"><TriangleAlert size={18} aria-hidden="true" /> {stage.message}</p>
          {look && <p className="sheet-p"><a href={look} target="_blank" rel="noreferrer noopener">See your wallet on the explorer <ExternalLink size={14} aria-hidden="true" /></a></p>}
        </>
      );
      // The swap may be sent: no "Start again", so it is not sent twice.
      foot = stage.sent
        ? <button type="button" className="primary press" onClick={onClose}>Close</button>
        : <button type="button" className="primary press" onClick={retry}><RefreshCw size={18} aria-hidden="true" /> Start again</button>;
      break;
    }
  }

  return <Sheet title="Sign on your phone" onClose={onClose} foot={foot}>{body}</Sheet>;
}

function statusLine(s: SignStatusView | null, toSymbol: string): string {
  if (!s) return "Sent. Waiting for LI.FI to see it.";
  switch (s.status) {
    case "confirming": return "Sent. Waiting for LI.FI to see it.";
    case "exchanging": return "Moving. This can take some minutes.";
    case "done": return "Done";
    case "refunded": return "Sent back to your wallet";
    case "failed": return "Failed. Look in your wallet, then ask LI.FI.";
    case "action_required": return `Done, but with a different token. Look at your ${toSymbol} address.`;
    default: return s.providerStatus;
  }
}

function Wallet({ address }: { address: string }) {
  return (
    <div className="group">
      <div className="row kv"><span className="k">Your wallet</span><span className="v mono flex"><Check size={16} aria-hidden="true" /> {shortAddr(address)}</span></div>
    </div>
  );
}

function Payout({ payout, toSymbol }: { payout: string; toSymbol: string }) {
  return (
    <div className="group">
      <div className="row kv"><span className="k">{toSymbol} goes to</span><span className="v mono">{shortAddr(payout)}</span></div>
    </div>
  );
}

function TxLink({ chainId, hash }: { chainId: number; hash: string }) {
  const url = explorerTx(chainId, hash);
  return url
    ? <a className="mono" href={url} target="_blank" rel="noreferrer noopener">{shortAddr(hash)} <ExternalLink size={12} aria-hidden="true" /></a>
    : <span className="mono">{shortAddr(hash)}</span>;
}
