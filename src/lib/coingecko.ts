/**
 * CoinGecko data for the asset page, through the site's own /api/cg proxy (functions/api/cg),
 * which holds the API key and caches each asset for 10 minutes. Plus the arithmetic the Pro
 * view does with it: realized volatility and a backtest of one commitment over the past year.
 */
import { useEffect, useState } from 'react'
import type { OptionType } from '../data/markets'

export type CgPool = { name: string; dex: string; address: string; price_usd: number; reserve_usd: number; volume_24h: number; url: string }
export type CgAsset = {
  asset: string
  coin: { id: string; name: string; symbol: string; url: string } | null
  price_usd?: number | null
  change_24h?: number | null
  /** [ms, usd] daily closes at 00:00 UTC for the past year, one day apart. */
  prices?: [number, number][]
  /** The price now, mid-day: the chart's last point, kept out of the daily series. */
  now?: [number, number] | null
  solana_mint?: string | null
  pools?: CgPool[] | null
  pools_error?: string | null
  plan?: 'pro' | 'demo' | 'public'
  as_of?: number
  /** True when CoinGecko refused and this is the last good answer, up to a day old. */
  stale?: boolean
  error?: string
}

const memo = new Map<string, Promise<CgAsset>>()

function fetchAsset(asset: string, underlying: string | null): Promise<CgAsset> {
  const key = `${asset}|${underlying ?? ''}`
  let p = memo.get(key)
  if (!p) {
    const qs = new URLSearchParams({ asset, ...(underlying && underlying !== asset ? { underlying } : {}) })
    p = fetch(`/api/cg/asset?${qs}`)
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as CgAsset
        if (!r.ok && !j.error) j.error = `CoinGecko data unavailable (${r.status})`
        return { ...j, asset }
      })
      .catch((e) => ({ asset, coin: null, error: e instanceof Error ? e.message : String(e) }))
    memo.set(key, p)
    // A failed answer is not kept, so the next visit asks again.
    p.then((r) => { if (r.error && !r.coin) setTimeout(() => memo.delete(key), 30_000) })
  }
  return p
}

/** The asset's CoinGecko data; null while loading. */
export function useCoinGecko(asset: string, underlying: string | null): CgAsset | null {
  const [data, setData] = useState<CgAsset | null>(null)
  useEffect(() => {
    let live = true
    setData(null)
    fetchAsset(asset, underlying).then((d) => { if (live) setData(d) })
    return () => { live = false }
  }, [asset, underlying])
  return data
}

/* ---------------------------------------------------------------------------------------- */

/** Annualized volatility of daily log returns over the last `days` days (calendar days, so ×√365). */
export function realizedVol(prices: [number, number][], days: number): number | null {
  const p = prices.slice(-(days + 1)).map((x) => x[1]).filter((x) => x > 0)
  if (p.length < Math.min(days, 6) + 1) return null
  const r = p.slice(1).map((x, i) => Math.log(x / p[i]))
  const mean = r.reduce((a, b) => a + b, 0) / r.length
  const varc = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1)
  return Math.sqrt(varc * 365)
}

export type Backtest = {
  /** Rolling windows tested: one starting on every day of the history. */
  windows: number
  exercised: number
  /** Premium per commitment as a share of what is locked: today's rate, applied to every window. */
  premium: number
  /** Average cost when exercised: upside given up (Sell High) or the drop below your price (Buy Low), as a share. */
  avgCost: number
  /** Average premium minus cost, per commitment, against just holding. */
  avgNet: number
  /** The worst single window: premium minus cost. */
  worstNet: number
  worstStart: number
  /** Windows where the premium covered the cost (net ≥ 0). */
  covered: number
  firstStart: number
}

/**
 * Replay one commitment over the past year: the same distance from the price (strike / spot
 * today) and the same length, started on every day of the history.
 *
 * Sell High (a covered call): exercised when the price ends above your price; the cost is the
 * rise you give up, (end − strike) / start. Buy Low (a cash-secured put): exercised when it ends
 * below; the cost is buying at your price what then sells for less, (strike − end) / strike.
 * Either way you keep the premium. Results are against holding the asset (Sell High) or USDC
 * (Buy Low).
 */
export function backtest(prices: [number, number][], opts: { type: OptionType; moneyness: number; days: number; premium: number }): Backtest | null {
  const { type, moneyness, days, premium } = opts
  const p = prices.map((x) => x[1])
  const n = p.length - days
  if (days < 1 || n < 10 || !(moneyness > 0)) return null
  let exercised = 0, costSum = 0, netSum = 0, covered = 0
  let worstNet = Infinity, worstStart = 0
  for (let i = 0; i < n; i++) {
    const s0 = p[i], sT = p[i + days], k = s0 * moneyness
    const cost = type === 'call' ? Math.max(sT - k, 0) / s0 : Math.max(k - sT, 0) / k
    if (cost > 0) { exercised++; costSum += cost }
    const net = premium - cost
    netSum += net
    if (net >= 0) covered++
    if (net < worstNet) { worstNet = net; worstStart = prices[i][0] }
  }
  return {
    windows: n, exercised, premium,
    avgCost: exercised ? costSum / exercised : 0,
    avgNet: netSum / n, worstNet, worstStart, covered, firstStart: prices[0][0],
  }
}

/**
 * Rough average price shortfall for selling `usd` of the token into a pool holding `reserveUsd`
 * in total (half on each side), as a constant-product pool would fill it. Concentrated-liquidity
 * pools can fill better near the price and much worse past it, so this is an estimate only.
 */
export const priceImpact = (usd: number, reserveUsd: number) => (reserveUsd > 0 ? usd / (reserveUsd / 2 + usd) : 1)
