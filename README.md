# PAYtience

**Get paid while you wait.**

PAYtience lets anyone on Solana earn yield **upfront** by committing to *sell an asset higher* or *buy it lower* than today's price. You pick a target price and a date, sign once, and the yield lands in your wallet in the same transaction. When the date comes, you either keep your asset or swap it at the price you chose. In both cases you keep the yield.

It works for SOL, bridged BTC and ETH, tokenized US stocks (TSLA, NVDA, SPY, …) and pre-IPO tokens (SpaceX, Anthropic, OpenAI, …).

**Live app (Solana devnet):** https://app.paytience.app

| Repo | What it is |
| --- | --- |
| [dashboard-breezepocket](https://github.com/BreezePocket/dashboard-breezepocket) (this repo) | The PAYtience web app |
| [core](https://github.com/BreezePocket/core) | Anchor program: atomic lock, upfront yield, permissionless settlement |
| [backend-paytience](https://github.com/BreezePocket/backend-paytience) | PAYtience backend: the app's API. Auctions each quote across every connected market maker and routes co-signing to the winner |
| [MM-system-breezepocket](https://github.com/BreezePocket/MM-system-breezepocket) | Market-maker desk: prices off real option markets and co-signs trades |

## NEAR Intents: fund from any chain (built at NEAR HACKATHON)

PAYtience settles on Solana, but most people's money sits somewhere else: USDC on Base or Arbitrum, USDT on Tron, BTC. The **Move funds** page (`/funds`) connects PAYtience to [NEAR Intents](https://docs.near-intents.org) so users can bring money in from those chains and take it back out, without installing another wallet. This was written for NEAR HACKATHON (Nov 2026).

**What is live:**

- **Deposit from any chain.** Pick USDC on Base, Arbitrum or Ethereum, USDT on Ethereum or Tron, BTC, or ETH. The page asks the NEAR Intents [1Click Swap API](https://docs.near-intents.org/integration/distribution-channels/1click-api/about-1click-api) for a live quote that delivers USDC (for Buy Low) or SOL (for Sell High) to the user's PAYtience wallet on Solana. It shows what arrives, the minimum after slippage, the delivery fee and NEAR Intents' own time estimate. Refunds are set to the NEAR Intents account the user's Solana key controls (NEAR Intents derives an implicit account from an ed25519 key: the public key as 64 hex characters), so nobody has to type an address on another chain.
- **Withdraw to any chain.** The reverse quote: USDC or SOL from the Solana wallet to an address on any of those chains.
- The other-chain routes, asset ids and decimals are read live from `GET /v0/tokens` (the two Solana legs, USDC and SOL, are fixed ids in the code), and quotes come from `POST /v0/quote`, straight from the browser. No API key is needed for dry quotes.

**What is stood in on devnet:** NEAR Intents runs on mainnet only, and PAYtience is on Solana devnet with a test USDC mint. So every quote is a *dry* quote (`dry: true`: real routes and prices, no deposit address, no funds moved). **Deposit (devnet stand-in)** mints test USDC and devnet SOL from the PAYtience faucet instead of moving real money, and **Withdraw** is disabled. On mainnet the same request with `dry: false` returns the one-time deposit address to send to; nothing else in the order flow changes, because the user then places Sell High or Buy Low orders from the funded Solana wallet as before.

**Try it:** run `npm install && npm run dev` and open http://localhost:5173/funds. Live quotes need no login and no backend: change the asset and amount, and paste an address on another chain into the withdraw panel to quote a withdrawal. The deposit stand-in calls the PAYtience backend's faucet, so it needs `VITE_API_URL` pointing at a running PAYtience backend; log in, press **Deposit (devnet stand-in)**, then place an order from the Earn page. The Earn order form also links here (**From another chain**).

**Code:** `src/lib/intents.ts` (1Click client: routes, dry quotes, the Intents account of a Solana key, decimal-safe amounts) and `src/pages/Funds.tsx` (the page).

**Next:** a backend proxy holding a 1Click partner key (stablecoin routes drop to 0.01%), live deposits with `dry: false` once the program is on mainnet, and private orders: a fresh Solana wallet per order funded through a Confidential Intents swap (`confidentiality: "basic"`), so the order can't be traced back to the user's main wallet.

---

## The problem

Covered calls and cash-secured puts are the most popular income strategies in traditional finance. Most people still never use them, for three reasons:

- **The jargon.** Strikes, greeks and option chains scare off most retail users.
- **The venues.** Options live on centralized exchanges with KYC, margin accounts and custody risk.
- **The payout.** On-chain option vaults usually pay out at the end of an epoch, pool everyone's funds together and set prices in ways users can't see.

## The solution

PAYtience keeps what the strategy does and drops the complexity around it:

| You say | Under the hood | You get |
| --- | --- | --- |
| **Sell High:** "I'd sell my SOL at $250 by Friday" | Covered call | Yield paid in USDC, now |
| **Buy Low:** "I'd buy SOL at $180 by Friday" | Cash-secured put | Yield paid in USDC, now |

- **Upfront yield.** You're paid when you sign, not at the end of an epoch.
- **Priced by real markets.** Every yield comes from live option marks (Deribit or US equity options), and each quote shows its source, instrument and implied vol.
- **Non-custodial and isolated.** Each position is its own on-chain account holding both sides of the trade. There's no pooled vault.
- **Trustless settlement.** Once the price is posted, anyone can settle. Nobody has to trust us to pay out.
- **Gasless for users.** The market maker pays the transaction fee and the account rent.

---

## How it works

```mermaid
flowchart LR
    subgraph Markets
      D[Deribit<br/>SOL / BTC / ETH options]
      A[Alpaca<br/>US equity options]
      P[PreStocks<br/>pre-IPO token prices]
    end
    D --> MM
    A --> MM
    P --> MM
    MM[Market-maker desk<br/>vol surface · quoting · risk caps]
    U[PAYtience app] -- 1. request quote --> MM
    MM -- 2. binding quote, 30s --> U
    U -- 3. user signs open_position --> MM
    MM -- 4. verify byte-for-byte, co-sign --> U
    U -- 5. broadcast --> S[(Solana program<br/>per-position PDA)]
    O[Price poster] -- delivery price --> S
    X[Anyone] -- settle after dispute window --> S
```

### 1. Pricing: every commitment is a listed option

The desk prices each commitment as the option it actually is:

- **SOL, BTC, ETH.** Live marks from Deribit's USDC option chains. If the strike and expiry you ask for aren't listed, the desk builds a volatility surface: it interpolates in log-moneyness across strikes and in total variance (`iv²·T`) across expiries, then reprices with Black-76 against that expiry's forward.
- **Tokenized US stocks.** Alpaca option quotes. The free feed has no implied vol, so the desk **inverts Black-76** from each mid-price, and takes the forward from put-call parity (`F = K + C − P`).
- **Pre-IPO tokens.** No option market exists, so these use a clearly labeled synthetic chain.

**Yield = fair option value × (1 − protocol fee).** Every quote returns its `price_source`, `instrument`, `implied_vol`, `index_price` and `fee_pct`, so users can see exactly where the number came from.

### 2. Opening a position: a co-signer that trusts nothing

The desk's signature moves the desk's funds, so it treats every transaction as hostile until proven otherwise. Before co-signing it checks that:

- the decoded price, expiry, amount, yield and nonce **match the quote byte for byte**, and the quote is unused and unexpired
- every account equals the address the program will derive, so no funds can be redirected
- the transaction contains only `open_position` plus compute-budget instructions, with the desk as fee payer
- the user's signature is valid, spot hasn't moved past a threshold, and exposure caps still hold

Then both sides of the trade lock **atomically** in one transaction, and the user's yield is paid in that same transaction.

### 3. Settlement: permissionless and on chain

- At expiry a price poster records the official delivery price: Deribit's 08:00 UTC price for crypto, 20:00 UTC for US equities.
- After a **30-minute dispute window**, anyone can call `settle`. The program pays out both sides by the fixed rules below and closes the accounts.
- A **3-of-5 governance multisig** can list new SPL assets, override a bad price, or emergency-cancel a position and return both sides of the trade.

| | Sell High | Buy Low |
| --- | --- | --- |
| User locks | the asset | USDC |
| Market maker locks | asset amount × target price in USDC | USDC ÷ target price in the asset |
| Price never reaches target | user gets the asset back | user gets USDC back |
| Price reaches target | user receives the USDC | user receives the asset |
| Upfront yield | **kept in every outcome** | **kept in every outcome** |

---

## Technical highlights

- **Anchor program** with per-position PDAs, dual-signed atomic open, permissionless settle, governance-listed SPL assets, and emergency cancel. Covered by **51 LiteSVM tests**: every instruction × every outcome and guard.
- **Real-market pricing engine:** a Deribit surface built by log-moneyness and total-variance interpolation, Black-76 vol inversion for US equities, and forwards from put-call parity.
- **Risk controls:** caps per position, per expiry and in total, calculated from on-chain exposure plus recently signed quotes, with staleness guards on every price feed.
- **24 assets listed on devnet.** The desk quotes all of them live.
- **Frontend:** Vite, React and TypeScript, with [Privy](https://privy.io) for login and wallets: Google, a phone number, or your own Solana wallet (Phantom, Solflare, Backpack). Positions are read directly from chain with the Anchor IDL.

## Status

| | |
| --- | --- |
| SOL Sell High / Buy Low | **Live end to end on devnet:** quote → sign → co-sign → settle |
| WBTC, WETH, tokenized stocks, pre-IPO tokens | Listed on chain and quoted live by the desk. Frontend trading is being rolled out. |
| Settlement price posting | Manual scripts today; an automated oracle job is next |

**Honest caveats:** this is devnet with a test USDC mint. The Alpaca feed is indicative, not consolidated OPRA. Pre-IPO pricing comes from a synthetic chain.

## Roadmap

1. Mainnet launch with SOL, then tokenized stocks and bridged BTC/ETH
2. Automated settlement oracle (a Deribit delivery-price poster)
3. Open RFQ, so multiple market makers compete on every quote
4. Thesis Vaults: strategy vaults such as PAXG, TSLA and HYNIX that run automatically

---

## Try it

1. Open https://app.paytience.app and log in with Google or a phone number. A wallet is made for your account, and the mobile app gives you the same one. You can also log in with your own Solana wallet, set to **devnet**.
2. Click **Get test USDC + SOL** on the Earn page.
3. Choose **Sell High** or **Buy Low** on SOL, pick an expiry and a target price, enter an amount and sign.
4. Your yield arrives immediately. The position appears on **Dashboard**, where it can be settled after expiry.

## Deployment (devnet)

| | |
| --- | --- |
| Program | `BeytdpJYSGP1oFRxEiBLkSRGuW6HW3Pk9dqSZCuSteQ9` |
| GlobalConfig | `BejjQ3MwvvFwaP3FxyDjj7Cu4gBMrH5Txr5xuCR32THp` |
| Test USDC mint | `GxSfF7CfT3C2Sr7RYFwXoRHmhFeH4DpUVQCDNiktxEFD` |

---

## Developer guide

### Run the app

```bash
npm install
npm run dev          # http://localhost:5173
```

The RPC defaults to public devnet. Set `VITE_SOLANA_RPC` / `VITE_SOLANA_WS` in `.env` for a keyed endpoint.

### Login and wallets

Login goes through Privy (`src/components/WalletProvider.tsx`). The rest of the app reads one `publicKey` and one `signTransaction` from `useWallet()` in `src/lib/wallet.ts`, whichever way the visitor logged in:

- **Google or SMS:** Privy makes a Solana wallet for the account on first login. It signs without a second prompt, because the app's own confirm step already shows the whole deal. The account menu can export its key.
- **Your own wallet:** Phantom, Solflare, Backpack or any wallet the browser detects, connected through Privy's login window.

The Privy App ID is public and ships with the site; set `VITE_PRIVY_APP_ID` to use another app. The app **secret** is for servers only and must never be put in this repo or its `.env`. In the Privy dashboard, the app needs Google, SMS and Solana wallets turned on as login methods, and the site's addresses (`https://app.paytience.app`, `http://localhost:5173`) under allowed domains.

### Run the backend and a desk

The app talks to the PAYtience backend (production: https://api.paytience.app). Each market-maker desk connects outbound to the backend over WebSockets. The backend sends every quote request to all connected desks, returns the best quote, merges their yield boards, and routes co-signing to the desk that won.

```
PAYtience app ──REST──▶ backend (:8080) ◀──WebSocket── market-maker desks
```

```bash
cd ../backend-paytience
cargo run --release                              # REST + WebSockets on :8080 (needs USDC_MINT; desks register and an admin approves them)
cd ../MM-system-breezepocket
AGGREGATOR_URL=ws://127.0.0.1:8080 npm start     # desk dials the backend; its own REST stays on :8787
```

The app finds its API in this order: `?mm=<url>` (remembered in localStorage, and forgotten once it has failed connects spread over at least two minutes, three strikes at most one a minute, and another candidate answers instead), then `VITE_API_URL` from the build (`VITE_MM_URL` is the legacy name), then a local backend on `http://localhost:8080`, then a local desk on `http://localhost:8787`. The backend's REST API is a superset of a desk's, so `?mm=` can still point at a single desk.

Endpoints the app uses: `GET /health`, `GET /expiries`, `GET /board`, `POST /rfq`, `POST /sign`, `GET`/`POST /faucet`.

### Routes

| Path | What it shows |
| --- | --- |
| `/` | Earn: asset table with Sell High and Buy Low tabs |
| `/earn?asset=…&type=call\|put` | Strike picker, amount, upfront-yield preview and payoff summary |
| `/vaults`, `/vault/:id` | Thesis Vaults (preview) |
| `/dashboard` | Income, chart and positions, with **Settle** once a price is posted. `?as=<pubkey>` views any wallet read-only. |
| `/points`, `/leaderboard` | Points, referrals and leaderboard (preview) |
| `/funds` | Move funds: live NEAR Intents quotes to deposit from and withdraw to other chains |

Key files: `src/pages/EarnDetail.tsx` (quote and open flow), `src/lib/program.ts` (on-chain client), `src/lib/mm.ts` (backend and desk client), `src/idl/` (Anchor IDL).

### Deploy

Hosted on Cloudflare Pages at https://app.paytience.app (also https://breezepocket-app.pages.dev).

```bash
npm run deploy
```

`public/_redirects` sends every path to `index.html` for client-side routing. `public/_headers` sets long-lived caching for hashed assets.

### Placeholder data

The Vaults, Points and Leaderboard pages use static preview data in `src/data/` and the page files.
