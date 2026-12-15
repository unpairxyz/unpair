# Unpair

Unpair compares swap routes to and from Monero (XMR) and Zcash (ZEC) across many exchanges. For each route it shows the price, the time, and who holds your coins.

You send from your own wallet. The page never asks for a private key, a seed phrase or a password. There is no account.

Live page: https://unpair.xyz

## What is in this repository

This repository has the code of the page and the parts it uses:

- `apps/web`: the page. Vite and React. Pick a pair and an amount, compare the routes, make the order, and track it.
- `packages/core`: the route model. Assets, the facts about each company, the quote model, who sees what, the market reference price, the fee rule, the scores and the ranking. It makes no network calls.
- `packages/providers`: one adapter for each company. It turns each company's API into quotes, orders and status in the core model. It also has the address checks and the reference price sources.

The server (the Unpair API) is not in this repository. The page calls it at `/v1` on the same host. The server asks the companies for prices, makes the orders and keeps the API keys.

## Companies

Houdini Swap, ChangeNOW, eigenwallet, Exolix, Godex, Trocador, Nanswap, WizardSwap, 1Click (NEAR Intents), Beluga, Relay and LI.FI have adapters here. The live page asks only the companies that are switched on; https://unpair.xyz/how lists them. Not every company has every pair.

The facts behind each score are in `packages/core/src/facts.ts`, one block for each company. Each block has its sources and the date we read them. A block older than 30 days is marked old.

## Fee

Unpair adds 0% until 2027-06-30. After that, at most 0.3%. The rule is `FEE_POLICY` in `packages/core/src/fee.ts`. What a company pays us is shown on each route and is never used to rank the routes.

## Build and test

You need Node.js 22 and pnpm 10 (`corepack enable` gives the pnpm version in `package.json`).

```
pnpm install --frozen-lockfile
pnpm --filter @unpair/core build
pnpm --filter @unpair/providers build
pnpm -r typecheck
pnpm -r test
pnpm --filter @unpair/web build
```

The page is in `apps/web/dist`. The tests do not need the server or the network.

To run the page on your computer, it needs an Unpair API. Set its address at build time with `VITE_API_URL`. With no value, the page calls `/v1` on its own host.

## How to check the page

- **Your payout address.** Before you send, the page shows the address that the company will pay. The page compares the payout address in the order, as our server gets it from the company, with the address you typed. If they are not the same, the page shows no deposit address and tells you to get a new price. Compare the address on the screen with the address in your wallet.
- **No keys.** Search the code: the page has no field for a private key or a seed phrase. You send the coins from your own wallet to the deposit address of the company.
- **Your orders stay in your browser.** The link of an order is in the address after `#`, so it does not go to a server log. Open orders keep their link in the browser's local storage until they end. The order data is sealed, so only the server can open it. The server keeps no copy of an order.
- **Deposit QR codes** hold a payment link with the deposit address, the network, and the amount when it is exact (`apps/web/src/pay.ts`). Scan the code, then check the address in your wallet.
- **Where each number comes from.** Each quote names the company endpoint that gave the price and the time it was read. The market price is the median of several exchanges. The page shows each source and its time.
- **Build it yourself.** Build the page from this code and compare the files in `apps/web/dist` with the files that https://unpair.xyz serves. The release build sets `VITE_ACCEPT_IMPORT=on`: `VITE_ACCEPT_IMPORT=on pnpm --filter @unpair/web exec vite build`. The files are the same only when this code is the code of the release that runs.

Cloudflare runs in front of the site. It sees your IP address and each request. No company gets your IP address, browser or time zone from our server. Each company gets our server's IP, not yours. Houdini's API asks for these details, so our server sends its own values. Our server sees your IP but keeps no log of it. "Sign on your phone" uses the WalletConnect relay (`wss://relay.walletconnect.org`).

## Report a security problem

Read [SECURITY.md](SECURITY.md).

## License

Copyright (C) 2026 unpairxyz

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, version 3 of the License only (AGPL-3.0-only).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.

The fonts in `apps/web/src/fonts` have their own license (SIL Open Font License), next to each font.

The company logos in `apps/web/src/providers` and the coin logos in `apps/web/src/coins` belong to their owners. We use them only to name each company and coin. They are not under the AGPL.

## Contact

- Email: hi@unpair.xyz
- X: https://x.com/Unpairxyz
- Web: https://unpair.xyz
