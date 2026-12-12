# Stocks Maxxing submission: PAYtience on Base

Deadline: **Dec 12, 2026, 11:59 PM UTC**. Track: **Programmable Stock Markets**.

## Loom script (2–3 minutes)

1. **Problem (15s).** Covered calls and cash-secured puts are the most popular income strategies
   in TradFi, but retail never uses them: jargon, KYC'd venues, and onchain vaults that pay at the end
   of an epoch.
2. **PAYtience (20s).** You say "I'd sell my TSLAc at $368 by Friday" or "I'd buy TSLAc at $333", and
   you're paid the yield *now*, in the same transaction. On expiry you either keep your stock or swap
   at the price you chose. You keep the yield either way.
3. **Earn table (20s).** One table, organised by asset: Tesla on Solana (TSLAon) sits right above Tesla
   on Base (TSLAc), and the Chain column says which. Coinbase tokenized stocks on Base: TSLAc, NVDAc,
   AAPLc, MSFTc, AMZNc, GOOGLc, METAc, MSTRc, SPCXc, SNDKc, plus Base crypto (cbBTC next to WBTC, ETH next to WETH).
   Filter by chain if you only want Base.
4. **Order (45s).** Open TSLAc → Sell High. The price shown is Coinbase's **NAV from its Chainlink feed on
   Base mainnet**. Pick a strike, the APR comes from live option marks. Get test tokens → Earn upfront
   premium → one Base transaction locks both sides and pays the yield upfront. Show it on Basescan.
5. **Settle (30s).** After expiry (Friday's close) anyone can settle. The contract reads the
   Chainlink-style NAV feed, which must be updated at or after expiry. Show the settle tx from the
   end-to-end test on Basescan:
   https://sepolia.basescan.org/tx/0xb5d71ae6a449822ea80d64a1dd68e7014036f42fa7ec298740ac4f615dd49d4e
6. **Why it's programmable (15s).** Each position is isolated (no pooled vault), the market maker's
   quote is an EIP-712 signature, and settlement is permissionless. On mainnet the same contract points at the
   real TSLAc token and Coinbase's Chainlink feed; nothing else changes. Not available to US persons.

## X post

> Stocks that pay you to wait. 📈
>
> PAYtience now runs on @base: commit to sell your TSLAc higher or buy it lower, and get the yield
> upfront in the same tx. Covered calls & cash-secured puts on Coinbase tokenized stocks, settled
> trustlessly on Chainlink NAV feeds.
>
> TSLAc · NVDAc · AAPLc · MSFTc · AMZNc · GOOGLc · METAc · MSTRc
>
> Demo 👇 @buildonbase #StocksMaxxing
> [Loom link] · app.paytience.app

## Form answers

- **Project:** PAYtience: upfront yield on tokenized stocks.
- **Track:** Programmable Stock Markets.
- **What it does:** Lets anyone earn yield upfront by committing to sell a Coinbase tokenized stock
  higher (covered call) or buy it lower (cash-secured put). The market maker signs an EIP-712 quote
  priced off live option marks; one Base transaction locks both sides in an isolated position and pays
  the yield to the user. After expiry anyone can settle against the stock's Chainlink NAV feed.
- **Built during the season:** The Base deployment: the PaytienceBase contract (EIP-712 quotes, upfront
  yield, isolated positions, permissionless Chainlink-NAV settlement, governance override for frozen
  feeds), support for 8 Coinbase tokenized stocks, Base in the app's Earn table, order screen and
  dashboard, Privy embedded Base wallets, the quote signer, faucet and NAV poster. PAYtience already
  ran on Solana devnet; Base is new.
- **Network:** Base Sepolia (testnet). Mainnet-ready: uses Coinbase's TSLAc token
  `0xb2000000000000000000001e800a7f5189430cD0` and Chainlink NAV feed
  `0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4` on mainnet.
- **Contract (Base Sepolia):** see `base/deployments/base-sepolia.json`.
- **Links:** app.paytience.app · X post · Loom.
- **Compliance:** Coinbase tokenized stocks are offered under Regulation S. The app refuses quotes to
  US visitors.
