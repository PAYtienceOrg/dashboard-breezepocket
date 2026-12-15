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

## Pro view: CoinGecko market data (built December 2026)

Every asset page has a **Simple | Pro** switch at the right of its header, and the app remembers the choice.

**Simple** is the page as it was, with no extra data.

**Pro** adds one line under the yield: how often this commitment would have been exercised over the past year. For example: *"Past year: selling SOL 11.9% above the price, 10 days out, was exercised 12% of the time (41 of 355 windows)."* It also puts four cards next to the order form (below it on a phone). They follow the price and date you pick:

| Card | What it shows | Why it matters |
| --- | --- | --- |
| **Price** | A 3-month or 1-year daily chart. Your price is a dashed line out to the expiry, with the range the quote's implied volatility expects by then (1 s.d.). | Shows how often the price has actually reached your level. |
| **Backtest** | The same commitment (same distance from the price, same length) replayed from every day of the past year. Shows how often it was exercised, how often the premium covered the cost, the average result against just holding, and the worst window. | Shows the risk next to the reward, before you sign. |
| **Yield check** | The implied vol in your quote next to realized vol over 7, 30 and 90 days, with a verdict: rich, fair or cheap. Pre-IPO tokens are flagged: they have no options market and are quoted at a flat vol. | Tells you whether the premium pays fairly for how much the asset really moves. |
| **Liquidity on Solana** | The asset's Solana DEX pools that traded in the last 24 hours: price against CoinGecko's, liquidity, volume. Also a rough fill estimate for selling the size of your commitment, and CoinGecko's price against the market maker's reference price. | If Buy Low is exercised you receive the asset, so this shows whether you could actually sell it on chain. For example, SOL has $30M in active SOL/USDC pools. TSLAon's only USDC pool ($765) and all six of SPACEX's had no trades in 24 hours, and the card says so. |

Every card links to CoinGecko ("Data by CoinGecko").

### How the numbers are worked out

They are in `src/lib/coingecko.ts`:

- **Realized vol:** the standard deviation of daily log returns, annualized by √365 because CoinGecko's closes are calendar-daily.
- **Backtest, Sell High:** a window is exercised when the price ends above your price. The cost is the rise you give up, `(end − strike) / start`.
- **Backtest, Buy Low:** a window is exercised when the price ends below your price. The cost is `(strike − end) / strike`.
- **Backtest, both:** every window earns today's premium, after the protocol fee. Windows start every day, so they overlap. The card says both of these.
- **Fill estimate:** treats the deepest active pool as constant-product, which is a rough guide only.
- **Pools left out:**
  - Pools against anything other than USDC, USDT, PYUSD or SOL are dropped. Spam tokens pair with SOL and report billions in liquidity.
  - Pools with no trades in 24 hours are left out of the table and counted in a note. Their prices are stale.

### How the CoinGecko API is used

The browser never calls CoinGecko directly. `functions/api/cg/asset.ts` is a Cloudflare Pages Function at `GET /api/cg/asset?asset=…&underlying=…`. It holds the API key, makes these calls, and caches each asset's answer at the edge for 10 minutes. If CoinGecko refuses a request (rate limit or outage), it serves the last good answer, up to a day old.

| Endpoint | Used for |
| --- | --- |
| `/search` | Finding the CoinGecko coin for an asset by ticker (Ondo tokenized stocks, PreStocks tokens, …). Known ones are mapped in the function. |
| `/coins/{id}` | The current price, the 24h change, and the coin's Solana mint (`platforms.solana`) |
| `/coins/{id}/market_chart?days=365&interval=daily` | The year of daily prices behind the chart, the backtest and realized vol |
| `/onchain/networks/solana/tokens/{mint}/pools` | The token's Solana DEX pools: price, liquidity, 24h volume |

Bridged WBTC and WETH settle on BTC and ETH, so their history comes from `bitcoin` and `ethereum`, and their pools are the Wormhole tokens on Solana.

### How Solana is used

- PAYtience is a Solana program: every position is its own PDA, opened in one transaction signed by both the user and the market maker, and settled on chain.
- The Pro view analyses the exact commitment the user is about to sign on Solana.
- Its liquidity check reads the asset's **Solana** DEX pools (Orca, Raydium, Meteora, …) through CoinGecko's on-chain API.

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

### CoinGecko data (Pro view)

`/api/cg/asset` is a Pages Function (`functions/api/cg/asset.ts`). `npm run dev` runs it inside the Vite dev server, so the Pro view works on http://localhost:5173, where Privy login is allowed. Every other `/api` path still goes to the deployed site. `npx wrangler pages dev dist --port 8788` also runs it, but Privy refuses to log in there.

Without a key, the function uses CoinGecko's keyless public API and GeckoTerminal. Both rate-limit after a few requests a minute. Give it a key as a server-side secret. Never put it in a `VITE_` variable, because those ship to the browser.

```bash
# Local: put these two lines in .dev.vars (git-ignored; read by both `npm run dev` and wrangler)
COINGECKO_API_KEY=CG-…
COINGECKO_API_PLAN=demo        # or "pro" for Analyst/Lite/Pro keys (pro-api.coingecko.com)

# Production
npx wrangler pages secret put COINGECKO_API_KEY --project-name breezepocket-app
npx wrangler pages secret put COINGECKO_API_PLAN --project-name breezepocket-app
```

### Routes

| Path | What it shows |
| --- | --- |
| `/` | Earn: asset table with Sell High and Buy Low tabs |
| `/earn?asset=…&type=call\|put` | Strike picker, amount, upfront-yield preview and payoff summary; **Pro** adds the CoinGecko chart, backtest, yield check and liquidity |
| `/vaults`, `/vault/:id` | Thesis Vaults (preview) |
| `/dashboard` | Income, chart and positions, with **Settle** once a price is posted. `?as=<pubkey>` views any wallet read-only. |
| `/points`, `/leaderboard` | Points, referrals and leaderboard (preview) |

Key files: `src/pages/EarnDetail.tsx` (quote and open flow), `src/lib/program.ts` (on-chain client), `src/lib/mm.ts` (backend and desk client), `src/idl/` (Anchor IDL).

### Deploy

Hosted on Cloudflare Pages at https://app.paytience.app (also https://breezepocket-app.pages.dev).

```bash
npm run deploy
```

`public/_redirects` sends every path to `index.html` for client-side routing. `public/_headers` sets long-lived caching for hashed assets.

### Placeholder data

The Vaults, Points and Leaderboard pages use static preview data in `src/data/` and the page files.
