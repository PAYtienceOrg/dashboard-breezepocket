/**
 * GET /api/cg/asset?asset=TSLAon&underlying=TSLA: everything the asset page's Pro view needs
 * from CoinGecko for one asset, in one answer:
 *
 * - `prices`: a year of daily USD prices (CoinGecko /coins/{id}/market_chart), for the chart,
 *   the backtest and realized volatility.
 * - `price_usd`, `change_24h`: CoinGecko's aggregated market price now.
 * - `pools`: the asset's Solana DEX pools (CoinGecko on-chain /networks/solana/tokens/{address}/pools),
 *   for liquidity and the price each pool trades at.
 *
 * The CoinGecko key stays here, on the server. COINGECKO_API_KEY with COINGECKO_API_PLAN
 * 'pro' (Analyst, Lite, …) or 'demo' (the free Demo key); without a key it falls back to
 * CoinGecko's keyless public API and GeckoTerminal, which rate-limit hard. Answers are cached
 * at the edge for 10 minutes, so every visitor to an asset shares one set of calls.
 */
type Env = { COINGECKO_API_KEY?: string; COINGECKO_API_PLAN?: string }

/**
 * Every asset the backend lists, checked by hand against CoinGecko (December 2026: each one's
 * price within 4% of the market maker's, except NFLXon and PAXG, which the market maker quotes
 * in other units). A ticker search finds several coins for most of these, so they are not left
 * to it. Bridged BTC and ETH settle on the underlying's price, so their history is Bitcoin's and Ether's.
 */
const COIN_IDS: Record<string, string> = {
  SOL: 'solana',
  WBTC: 'bitcoin',
  WETH: 'ethereum',
  PAXG: 'pax-gold',
  SKR: 'seeker',
  TSLAon: 'tesla-ondo-tokenized-stock',
  NVDAon: 'nvidia-ondo-tokenized-stock',
  SPYon: 'spdr-s-p-500-etf-ondo-tokenized-etf',
  QQQon: 'invesco-qqq-etf-ondo-tokenized-etf',
  XAGon: 'ishares-silver-trust-ondo-tokenized-stock',
  AAPLon: 'apple-ondo-tokenized-stock',
  MSFTon: 'microsoft-ondo-tokenized-stock',
  AMZNon: 'amazon-ondo-tokenized-stock',
  GOOGLon: 'alphabet-class-a-ondo-tokenized-stock',
  METAon: 'meta-platforms-ondo-tokenized-stock',
  NFLXon: 'netflix-ondo-tokenized-stock',
  COINon: 'coinbase-ondo-tokenized-stock',
  MSTRon: 'microstrategy-ondo-tokenized-stock',
  ANTHROPIC: 'anthropic-prestocks-2',
  OPENAI: 'openai-prestocks-2',
  SPACEX: 'spacex-prestocks-2',
  ANDURIL: 'anduril-prestocks-2',
  NEURALINK: 'neuralink-prestocks',
  FIGUREAI: 'figure-ai-prestocks',
  KALSHI: 'kalshi-prestocks',
  POLYMARKET: 'polymarket-prestocks',
}
/** Solana mainnet mints for assets whose coin has none (SOL) or is not the Solana token itself. */
const SOLANA_MINTS: Record<string, string> = {
  SOL: 'So11111111111111111111111111111111111111112',
  WBTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
  WETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
}

type Api = { base: string; headers: Record<string, string>; plan: 'pro' | 'demo' | 'public' }

function apiFor(env: Env): Api {
  const key = env.COINGECKO_API_KEY?.trim()
  if (!key) return { base: 'https://api.coingecko.com/api/v3', headers: {}, plan: 'public' }
  if (env.COINGECKO_API_PLAN === 'pro') return { base: 'https://pro-api.coingecko.com/api/v3', headers: { 'x-cg-pro-api-key': key }, plan: 'pro' }
  return { base: 'https://api.coingecko.com/api/v3', headers: { 'x-cg-demo-api-key': key }, plan: 'demo' }
}

/** CoinGecko refuses requests that carry no User-Agent, which a Worker's fetch does not add. */
const BASE_HEADERS = { accept: 'application/json', 'user-agent': 'paytience-app/1.0 (+https://app.paytience.app)' }

async function get<T>(api: Api, path: string): Promise<T> {
  const r = await fetch(`${api.base}${path}`, { headers: { ...BASE_HEADERS, ...api.headers } })
  if (!r.ok) throw new Error(`CoinGecko ${r.status} on ${path.split('?')[0]}`)
  return (await r.json()) as T
}

/**
 * The asset's coin: a known id, else (for an asset listed after the map above) a search for its
 * ticker, then its underlying, taking the first exact symbol match. Add new assets to the map.
 */
async function resolveId(api: Api, asset: string, underlying: string | null): Promise<string | null> {
  if (COIN_IDS[asset]) return COIN_IDS[asset]
  for (const q of [asset, underlying].filter(Boolean) as string[]) {
    const s = await get<{ coins: { id: string; symbol: string }[] }>(api, `/search?query=${encodeURIComponent(q)}`)
    const hit = s.coins.find((c) => c.symbol.toUpperCase() === asset.toUpperCase())
    if (hit) return hit.id
  }
  return null
}

type Coin = {
  id: string
  name: string
  symbol: string
  platforms?: Record<string, string>
  market_data?: { current_price?: { usd?: number }; price_change_percentage_24h?: number | null }
}
type Pool = {
  attributes: {
    name: string
    address: string
    base_token_price_usd: string | null
    quote_token_price_usd: string | null
    reserve_in_usd: string | null
    volume_usd?: { h24?: string | null }
  }
  relationships: { dex: { data: { id: string } }; base_token: { data: { id: string } }; quote_token: { data: { id: string } } }
}

/**
 * Pools count only against a currency whose price nobody can inflate: USDC, USDT, PYUSD and SOL.
 * Spam tokens pair themselves with real ones and report billions in "liquidity".
 */
const QUOTE_MINTS = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCelutrNkpu', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  'So11111111111111111111111111111111111111112', // SOL
])

/** Solana pools holding the token, deepest first, with the price the token trades at in each. */
async function poolsFor(api: Api, mint: string) {
  const path = `/networks/solana/tokens/${mint}/pools?page=1`
  const r =
    api.plan === 'public'
      ? await fetch(`https://api.geckoterminal.com/api/v2${path}`, { headers: BASE_HEADERS })
      : await fetch(`${api.base}/onchain${path}`, { headers: { ...BASE_HEADERS, ...api.headers } })
  if (!r.ok) throw new Error(`CoinGecko on-chain ${r.status}`)
  const j = (await r.json()) as { data: Pool[] }
  return j.data
    .map((p) => {
      const a = p.attributes
      // The pool lists the token as base or quote; take the price of our token's side.
      const isBase = p.relationships.base_token.data.id === `solana_${mint}`
      const price = Number(isBase ? a.base_token_price_usd : a.quote_token_price_usd)
      const other = (isBase ? p.relationships.quote_token : p.relationships.base_token).data.id.replace(/^solana_/, '')
      return {
        trusted: QUOTE_MINTS.has(other) && other !== mint,
        name: a.name,
        dex: p.relationships.dex.data.id,
        address: a.address,
        price_usd: Number.isFinite(price) && price > 0 ? price : null,
        reserve_usd: a.reserve_in_usd ? Number(a.reserve_in_usd) : 0,
        volume_24h: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : 0,
        url: `https://www.geckoterminal.com/solana/pools/${a.address}`,
      }
    })
    .filter((p) => p.trusted && p.reserve_usd > 0 && p.price_usd !== null)
    .sort((a, b) => b.reserve_usd - a.reserve_usd)
    .slice(0, 12)
    .map(({ trusted: _, ...p }) => p)
}

const CACHE_VERSION = 4

/**
 * Cloudflare's edge cache, or, where there is none (the Vite dev server runs this file in Node),
 * an in-memory stand-in that keeps each answer for its max-age.
 */
type MiniCache = { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void> }
const memory = new Map<string, { expires: number; body: string; status: number; headers: [string, string][] }>()
const memoryCache: MiniCache = {
  async match(r) {
    const e = memory.get(r.url)
    if (!e || e.expires < Date.now()) return undefined
    return new Response(e.body, { status: e.status, headers: e.headers })
  },
  async put(r, res) {
    const age = Number(res.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 0)
    memory.set(r.url, { expires: Date.now() + age * 1000, body: await res.text(), status: res.status, headers: [...res.headers] })
  },
}
const edgeCache = (): MiniCache =>
  typeof caches !== 'undefined' && (caches as unknown as { default?: MiniCache }).default ? (caches as unknown as { default: MiniCache }).default : memoryCache

const json = (body: unknown, status: number, maxAge: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
  })

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url)
  const asset = url.searchParams.get('asset')?.trim() ?? ''
  const underlying = url.searchParams.get('underlying')?.trim() || null
  if (!/^[A-Za-z0-9]{1,16}$/.test(asset) || (underlying && !/^[A-Za-z0-9]{1,16}$/.test(underlying))) {
    return json({ error: 'Bad asset' }, 400, 0)
  }

  const cache = edgeCache()
  // Bump CACHE_VERSION when the answer's shape or filtering changes, so old answers are not served.
  const cacheKey = new Request(`https://cg-cache.paytience.app/v${CACHE_VERSION}/asset/${asset}/${underlying ?? ''}`)
  const hit = await cache.match(cacheKey)
  if (hit) return hit
  // The last good answer, kept for a day, is served when CoinGecko refuses (rate limits, outages).
  const staleKey = new Request(`${cacheKey.url}/stale`)

  const api = apiFor(env)
  try {
    const id = await resolveId(api, asset, underlying)
    if (!id) return json({ asset, coin: null, error: `CoinGecko does not list ${asset}` }, 200, 3600)
    const [coin, chart] = await Promise.all([
      get<Coin>(api, `/coins/${id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`),
      get<{ prices: [number, number][] }>(api, `/coins/${id}/market_chart?vs_currency=usd&days=365&interval=daily`),
    ])
    const mint = SOLANA_MINTS[asset] ?? coin.platforms?.solana ?? null
    let pools = null
    let poolsError: string | null = null
    if (mint) {
      try {
        pools = await poolsFor(api, mint)
      } catch (e) {
        poolsError = e instanceof Error ? e.message : String(e)
      }
    }
    const body = {
      asset,
      coin: { id: coin.id, name: coin.name, symbol: coin.symbol.toUpperCase(), url: `https://www.coingecko.com/en/coins/${coin.id}` },
      price_usd: coin.market_data?.current_price?.usd ?? null,
      change_24h: coin.market_data?.price_change_percentage_24h ?? null,
      // Daily closes at 00:00 UTC, one day apart, for the backtest and realized vol; CoinGecko's
      // last point is the price now, mid-day, and is kept apart for the chart's end.
      prices: chart.prices.length > 1 && chart.prices[chart.prices.length - 1][0] % 86_400_000 !== 0 ? chart.prices.slice(0, -1) : chart.prices,
      now: chart.prices.length > 1 && chart.prices[chart.prices.length - 1][0] % 86_400_000 !== 0 ? chart.prices[chart.prices.length - 1] : null,
      solana_mint: mint,
      pools,
      pools_error: poolsError,
      plan: api.plan,
      as_of: Date.now(),
    }
    const res = json(body, 200, 600)
    waitUntil(Promise.all([cache.put(cacheKey, res.clone()), cache.put(staleKey, json(body, 200, 86_400))]))
    return res
  } catch (e) {
    const stale = await cache.match(staleKey)
    if (stale) return json({ ...((await stale.json()) as object), stale: true }, 200, 60)
    return json({ asset, error: e instanceof Error ? e.message : String(e) }, 502, 0)
  }
}
