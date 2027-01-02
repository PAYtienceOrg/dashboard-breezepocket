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
| HYPE | Ready here. It appears under Crypto by itself once the desk quotes it (branch `hype` of MM-system-breezepocket) and governance has listed it on chain. |
| Settlement price posting | Manual scripts today; an automated oracle job is next |
| Sending coins out of the wallet | SOL, USDC and every listed asset, from the account menu. The sender pays the network fee, in SOL. |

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

### Sending coins

**Send** in the account menu (`/send`) moves SOL, USDC or a listed asset from the wallet to any Solana address. `src/pages/Send.tsx` is what people see, `src/lib/send.ts` decides and does it. The mobile app has the same `send.ts`, so a change belongs in both.

<table>
<tr>
<td align="center"><img src="docs/send/1-form.png" width="420" alt="Send in the account menu, and the form: a coin, an amount and a Solana address"><br>Fill in</td>
<td align="center"><img src="docs/send/2-check.png" width="420" alt="The summary with all costs, and a warning for an address that has never been used"><br>Check</td>
</tr>
</table>

The pictures show a test wallet, with mainnet's costs of 2 January 2027.

- It talks to the Solana node only. Whoever has been in the app before can get at their money even while the backend is down.
- It works with both token programs, and opens the receiver's account for a token if there is none.
- What a token's own rules say is read from the chain each time: the part it keeps of every transfer (PreStocks), one token that stands for several shares (xStocks, Ondo, PreStocks), paused, frozen.
- Before the summary the network tries the transfer out. What it would refuse is never offered.
- The sender needs some SOL: 0.000015 SOL for the network, and about 0.0008 SOL if the receiver's account has to be opened. A deal needs none, because the market maker pays for it. So somebody who logged in with Google or a phone number usually has to add a little SOL before their first transfer.
- After signing, it only says "arrived" or "not sent" once the chain has settled it. Until then it asks people not to send a second time.

`npm test` holds it against the official token library and against real token accounts, read from mainnet (`test/mainnet-accounts.json`).

### Access with a code

At launch the app opens with a code. Only the team gives out codes, on the [admin page](https://github.com/PAYtienceOrg/admin-paytience) (private); nobody gets one to pass on, and most work with one email only. Which codes exist, who was given which one and who used them is kept by the referral service ([referral-paytience](https://github.com/PAYtienceOrg/referral-paytience), private). This app only asks it, from its own server:

- `functions/api/access/[[step]].ts` is that server part. It holds the key, and keeps the visitor's pass in the cookie `paytience_pass`, which no script can read. The landing page sets the same cookie, so whoever got in there is in here too.
- `src/components/AccessGate.tsx` stands between the visitor and the pages. `Entry.tsx` is the entry screen: an email, which is kept also without a code, then the code.
- Someone who logs in with a wallet that is known, or that has an order on chain, needs no code. After getting in, the visitor's wallets are linked by a signature, without a window for a wallet made by Privy. Logging out also forgets the browser.

**The gate is off until both of these are set** in the Cloudflare project (Settings, Variables and Secrets, as secrets). They only count for deployments made after that:

| Secret | Value |
| --- | --- |
| `REFERRAL_API_URL` | Where the referral service runs |
| `REFERRAL_API_KEY` | Its `SITE_API_KEY` |

```bash
npx wrangler pages secret put REFERRAL_API_URL
npx wrangler pages secret put REFERRAL_API_KEY
npm run deploy
```

To open the app to everyone again, delete both and deploy. With only one of them set nobody gets in.

The gate keeps people out of these pages. The program on chain and the public API (`api.paytience.app`) do not know about codes.

To try it on your computer, run `npm run dev` in referral-paytience (codes `PAYTIENCE` and `ONEPLACE`, and `ONLYANN` for ann@example.com only), put `REFERRAL_API_URL=http://localhost:4000` and `REFERRAL_API_KEY=dev-site-key-not-for-production` in `.dev.vars`, then:

```bash
npm run build && npx wrangler pages dev          # http://localhost:8788
```

To change the entry screen and see it at once, leave that running, put `VITE_GATE=on` in `.env.local` and start `npm run dev` beside it. `npm test` checks the server part.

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
| `/send` | Send coins out of the wallet: fill in, check, done |
| `/points`, `/leaderboard` | Points and leaderboard (preview) |

Key files: `src/pages/EarnDetail.tsx` (quote and open flow), `src/lib/program.ts` (on-chain client), `src/lib/mm.ts` (backend and desk client), `src/idl/` (Anchor IDL), `src/components/AccessGate.tsx` (who may use the app).

### Deploy

Hosted on Cloudflare Pages at https://app.paytience.app (also https://breezepocket-app.pages.dev).

```bash
VITE_API_URL=https://api.paytience.app npm run deploy      # PowerShell: $env:VITE_API_URL = 'https://api.paytience.app'; npm run deploy
```

`VITE_API_URL` goes into the build (it can also stand in `.env`). Without it the site looks for a backend on the visitor's own computer, and everyone reads "Market-maker backend offline".

`public/_redirects` sends every path to `index.html` for client-side routing. `public/_headers` sets long-lived caching for hashed assets.

### Placeholder data

The Vaults, Points and Leaderboard pages use static preview data in `src/data/` and the page files.
