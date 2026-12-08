/**
 * NEAR Intents, through its public 1Click Swap API: live cross-chain quotes for moving money
 * into a PAYtience wallet on Solana from another chain, and back out again.
 *
 * Every quote here is a "dry" quote: real routes, prices, fees and timings from the NEAR
 * Intents solvers, with no deposit address and no funds moved. PAYtience runs on Solana
 * devnet and NEAR Intents only exists on mainnet, so the deposit itself is stood in for by
 * the devnet faucet (see components/OrderOptions.tsx). On mainnet the same request with `dry: false`
 * returns the one-time deposit address to send to.
 *
 * Docs: https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/making-a-request
 */
import type { PublicKey } from '@solana/web3.js'

const ONECLICK = 'https://1click.chaindefuser.com/v0'

/** USDC and SOL on Solana, the two legs PAYtience orders lock. */
export const SOLANA_USDC = 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near'
export const SOLANA_SOL = 'nep141:sol.omft.near'

export type IntentsToken = { assetId: string; symbol: string; blockchain: string; decimals: number; price?: number }

/** The other-chain assets offered, by 1Click's own blockchain and symbol names. */
const OFFERED: { blockchain: string; symbol: string; chain: string }[] = [
  { blockchain: 'base', symbol: 'USDC', chain: 'Base' },
  { blockchain: 'arb', symbol: 'USDC', chain: 'Arbitrum' },
  { blockchain: 'eth', symbol: 'USDC', chain: 'Ethereum' },
  { blockchain: 'eth', symbol: 'USDT', chain: 'Ethereum' },
  { blockchain: 'tron', symbol: 'USDT', chain: 'Tron' },
  { blockchain: 'btc', symbol: 'BTC', chain: 'Bitcoin' },
  { blockchain: 'eth', symbol: 'ETH', chain: 'Ethereum' },
  { blockchain: 'base', symbol: 'ETH', chain: 'Base' },
]

export type Route = IntentsToken & { chain: string; label: string }

let tokensOnce: Promise<IntentsToken[]> | null = null
const fetchTokens = () => {
  tokensOnce ??= fetch(`${ONECLICK}/tokens`, { signal: AbortSignal.timeout(10_000) })
    .then((r) => { if (!r.ok) throw new Error(`NEAR Intents tokens: HTTP ${r.status}`); return r.json() as Promise<IntentsToken[]> })
    .catch((e) => { tokensOnce = null; throw e })
  return tokensOnce
}

/** The offered routes with their current asset ids and decimals, read live from 1Click. */
export async function fetchRoutes(): Promise<Route[]> {
  const tokens = await fetchTokens()
  return OFFERED.flatMap((o) => {
    const t = tokens.find((x) => x.blockchain === o.blockchain && x.symbol === o.symbol)
    return t ? [{ ...t, chain: o.chain, label: `${o.symbol} on ${o.chain}` }] : []
  })
}

/**
 * The NEAR Intents account a Solana wallet controls: its public key as 64 lowercase hex
 * characters. Refunds of a deposit go here, so a visitor never has to type an address on
 * another chain, and they can claim them with the same Solana key.
 */
export const intentsAccountOf = (pk: PublicKey) => Array.from(pk.toBytes(), (b) => b.toString(16).padStart(2, '0')).join('')

export type DryQuote = {
  amountIn: string
  amountInFormatted: string
  amountInUsd: string
  /** EXACT_OUTPUT: what is actually needed. `amountIn` adds the slippage buffer on top, and any unused part is refunded. */
  minAmountIn: string
  amountOut: string
  amountOutFormatted: string
  amountOutUsd: string
  minAmountOut: string
  /** Seconds, NEAR Intents' own estimate from deposit to delivery. */
  timeEstimate: number
  /** Taken from the output for delivery on the destination chain, in its base units. */
  withdrawFee?: string
}

export type QuoteRequest = {
  /** EXACT_INPUT (default): `amount` is what is sent. EXACT_OUTPUT: `amount` is what must arrive. */
  swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT'
  /** Basis points of price buffer; see `slippageFor`. Defaults to 100 (1%). */
  slippageTolerance?: number
  originAsset: string
  destinationAsset: string
  /** Base units of `originAsset`, or of `destinationAsset` for EXACT_OUTPUT. */
  amount: string
  recipient: string
  refundTo: string
  refundType: 'ORIGIN_CHAIN' | 'INTENTS'
}

/** A live quote with no deposit address: what the swap would deliver right now. */
export async function dryQuote(req: QuoteRequest, signal?: AbortSignal): Promise<DryQuote> {
  const r = await fetch(`${ONECLICK}/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      dry: true,
      swapType: 'EXACT_INPUT',
      slippageTolerance: 100,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      deadline: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      ...req,
    }),
  })
  const body = await r.json().catch(() => null)
  if (!r.ok || !body?.quote) throw new Error(body?.message ?? `NEAR Intents quote: HTTP ${r.status}`)
  return body.quote as DryQuote
}

/** Decimal text to base units, without going through a float. */
export function toBase(text: string, decimals: number): string | null {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text.trim())
  if (!m || (!m[1] && !m[2])) return null
  const frac = (m[2] ?? '').slice(0, decimals).padEnd(decimals, '0')
  const n = BigInt((m[1] || '0') + frac)
  return n > 0n ? n.toString() : null
}

export const fmtSeconds = (s: number) => (s < 90 ? `about ${Math.max(1, Math.round(s))} s` : `about ${Math.round(s / 60)} min`)

const DOLLARS = new Set(['USDC', 'USDT'])
/**
 * The price buffer to ask for, in basis points: 0.1% between dollar stablecoins or for the same asset
 * on two chains, 0.5% when the price can move (BTC, ETH, SOL). On an EXACT_OUTPUT quote the buffer is
 * added to what is sent and refunded if unused, so a wide one only makes the quote look expensive.
 */
export const slippageFor = (from: string, to: string) => (from === to || (DOLLARS.has(from) && DOLLARS.has(to)) ? 10 : 50)

/**
 * What a quote really costs, in USD: the minimum that has to be sent, less what arrives. The buffer
 * (`amountIn` over `minAmountIn`, in the sent asset's base units) is not a cost; unused, it comes back.
 */
export function quoteCost(q: DryQuote) {
  const sentUsd = parseFloat(q.amountInUsd) * (Number(q.minAmountIn) / Number(q.amountIn))
  const usd = Math.max(0, sentUsd - parseFloat(q.amountOutUsd))
  return { usd, pct: sentUsd > 0 ? (usd / sentUsd) * 100 : 0, buffer: BigInt(q.amountIn) - BigInt(q.minAmountIn) }
}
