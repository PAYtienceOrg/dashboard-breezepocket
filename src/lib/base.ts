/**
 * PAYtience on Base: Coinbase tokenized stocks (TSLAc, NVDAc, …) traded through the
 * PaytienceBase contract (base/src/PaytienceBase.sol) on Base Sepolia.
 *
 * Sepolia has no tokenized stocks, so the contract trades test copies with Chainlink-shaped NAV
 * feeds. The prices the app shows are Coinbase's real NAVs, read from their Chainlink feeds on
 * Base mainnet. The quote signer, faucet and NAV poster are Pages Functions (functions/api/base).
 */
import { createPublicClient, fallback, http, type Address, type Hex } from 'viem'
import { base, baseSepolia } from 'viem/chains'
import deployment from '../data/base-sepolia.json'

export const BASE_CHAIN = baseSepolia
export const BASE_EXPLORER = 'https://sepolia.basescan.org'
export const baseTxUrl = (hash: string) => `${BASE_EXPLORER}/tx/${hash}`
export const baseAddrUrl = (addr: string) => `${BASE_EXPLORER}/address/${addr}`

export type BaseStock = {
  /** Coinbase's ticker for a stock (its symbol with a lowercase c), or the crypto asset's. */
  symbol: string
  kind: 'stock' | 'crypto'
  /** The icon file's symbol (iconFor). */
  icon: string
  /** The token's decimals on Base: 18 for WETH, 8 for cbBTC and the tokenized stocks. */
  decimals: number
  name: string
  /** The asset the market maker prices this stock as (its options chain is the same). */
  deskAsset: string
  /** False when the desk has no options board for it: yields come from the model ladder. */
  deskBoard?: boolean
  /** The token on Base mainnet and its Chainlink price feed (a NAV feed for the stocks). */
  mainnetToken: Address
  mainnetFeed: Address
  /** A typical implied vol, for the model ladder used while the desk has no board (US market closed). */
  vol: number
}

/**
 * Base assets the desk prices options for: crypto (cbBTC, ETH as WETH) and Coinbase tokenized
 * stocks with a Chainlink NAV feed.
 */
export const BASE_STOCKS: BaseStock[] = [
  { symbol: 'cbBTC', kind: 'crypto', icon: 'WBTC', decimals: 8, vol: 0.5, name: 'Coinbase Wrapped BTC', deskAsset: 'WBTC', mainnetToken: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', mainnetFeed: '0x07DA0E54543a844a80ABE69c8A12F22B3aA59f9D' },
  { symbol: 'ETH', kind: 'crypto', icon: 'WETH', decimals: 18, vol: 0.65, name: 'Ether', deskAsset: 'WETH', mainnetToken: '0x4200000000000000000000000000000000000006', mainnetFeed: '0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70' },
  { symbol: 'TSLAc', kind: 'stock', icon: 'TSLAon', decimals: 8, vol: 0.55, name: 'Tesla', deskAsset: 'TSLAon', mainnetToken: '0xb2000000000000000000001e800a7f5189430cD0', mainnetFeed: '0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4' },
  { symbol: 'NVDAc', kind: 'stock', icon: 'NVDAon', decimals: 8, vol: 0.45, name: 'NVIDIA', deskAsset: 'NVDAon', mainnetToken: '0xb20000000000000000000078ee7ce2fE4908108C', mainnetFeed: '0x04689a41629776563E6822F76f2e57D148d28513' },
  { symbol: 'AAPLc', kind: 'stock', icon: 'AAPLon', decimals: 8, vol: 0.25, name: 'Apple', deskAsset: 'AAPLon', mainnetToken: '0xb200000000000000000000C2e324d24d7eEcd1fb', mainnetFeed: '0x787f13dEa48Db0897CbCDD985de77809D837F988' },
  { symbol: 'MSFTc', kind: 'stock', icon: 'MSFTon', decimals: 8, vol: 0.24, name: 'Microsoft', deskAsset: 'MSFTon', mainnetToken: '0xB200000000000000000000Ab99cFa739E253872B', mainnetFeed: '0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c' },
  { symbol: 'AMZNc', kind: 'stock', icon: 'AMZNon', decimals: 8, vol: 0.32, name: 'Amazon', deskAsset: 'AMZNon', mainnetToken: '0xb200000000000000000000d9192b6B456483C2E8', mainnetFeed: '0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295' },
  { symbol: 'GOOGLc', kind: 'stock', icon: 'GOOGLon', decimals: 8, vol: 0.3, name: 'Alphabet', deskAsset: 'GOOGLon', mainnetToken: '0xb2000000000000000000002D0BA3164cc74f58B7', mainnetFeed: '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2' },
  { symbol: 'METAc', kind: 'stock', icon: 'METAon', decimals: 8, vol: 0.36, name: 'Meta Platforms', deskAsset: 'METAon', mainnetToken: '0xb2000000000000000000008bC8786B856E61707C', mainnetFeed: '0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D' },
  { symbol: 'SPCXc', kind: 'stock', icon: 'SPACEX', decimals: 8, vol: 0.6, name: 'SpaceX', deskAsset: 'SPCXc', deskBoard: false, mainnetToken: '0xb2000000000000000000007b9fcbd005511aCBd5', mainnetFeed: '0x6A634B235903C4ad6376892180d6fF8612e3Fa68' },
  { symbol: 'SNDKc', kind: 'stock', icon: 'SNDK', decimals: 8, vol: 0.7, name: 'Sandisk', deskAsset: 'SNDKc', deskBoard: false, mainnetToken: '0xb200000000000000000000397293Cb8cda9a10c5', mainnetFeed: '0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA' },
  { symbol: 'MSTRc', kind: 'stock', icon: 'MSTRon', decimals: 8, vol: 0.75, name: 'Strategy', deskAsset: 'MSTRon', mainnetToken: '0xb2000000000000000000004884b426556b92883d', mainnetFeed: '0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a' },
]
export const baseStockOf = (symbol: string) => BASE_STOCKS.find((s) => s.symbol === symbol) ?? null
export const isBaseStock = (symbol: string) => baseStockOf(symbol) !== null

type Deployment = { chainId: number; paytience: Address; usdc: Address; operator: Address; stocks: Record<string, { token: Address; feed: Address; decimals?: number }> }
const parseStocks = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as Deployment['stocks']
export const DEPLOYMENT: Deployment = { ...(deployment as unknown as Deployment), stocks: parseStocks((deployment as { stocks: unknown }).stocks) }
export const USDC_DECIMALS = 6
export const deployed = () => DEPLOYMENT.paytience !== '0x0000000000000000000000000000000000000000'
export const testTokenOf = (symbol: string) => DEPLOYMENT.stocks[symbol] ?? null
export const decimalsOf = (symbol: string) => baseStockOf(symbol)?.decimals ?? 8

// Public RPCs answer bursts with 429: each client falls back to a second public endpoint.
export const sepoliaClient = createPublicClient({ chain: baseSepolia, transport: fallback([http('https://sepolia.base.org', { retryCount: 1 }), http('https://base-sepolia-rpc.publicnode.com', { retryCount: 1 }), http('https://base-sepolia.drpc.org', { retryCount: 1 })]) })
export const mainnetClient = createPublicClient({ chain: base, transport: fallback([http('https://mainnet.base.org', { retryCount: 1 }), http('https://base-rpc.publicnode.com', { retryCount: 1 })]) })

export const FEED_ABI = [
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  {
    type: 'function', name: 'latestRoundData', stateMutability: 'view', inputs: [],
    outputs: [{ name: 'roundId', type: 'uint80' }, { name: 'answer', type: 'int256' }, { name: 'startedAt', type: 'uint256' }, { name: 'updatedAt', type: 'uint256' }, { name: 'answeredInRound', type: 'uint80' }],
  },
] as const

export const ERC20_ABI = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ type: 'address' }, { type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
] as const

const QUOTE_COMPONENTS = [
  { name: 'user', type: 'address' }, { name: 'maker', type: 'address' }, { name: 'asset', type: 'address' }, { name: 'product', type: 'uint8' },
  { name: 'amount', type: 'uint256' }, { name: 'strike', type: 'uint256' }, { name: 'premium', type: 'uint256' },
  { name: 'expiry', type: 'uint64' }, { name: 'validUntil', type: 'uint64' }, { name: 'nonce', type: 'uint256' },
] as const
const POSITION_COMPONENTS = [
  { name: 'user', type: 'address' }, { name: 'maker', type: 'address' }, { name: 'asset', type: 'address' }, { name: 'product', type: 'uint8' },
  { name: 'state', type: 'uint8' }, { name: 'exercised', type: 'bool' }, { name: 'expiry', type: 'uint64' }, { name: 'openedAt', type: 'uint64' },
  { name: 'amount', type: 'uint256' }, { name: 'strike', type: 'uint256' }, { name: 'premium', type: 'uint256' },
  { name: 'notional', type: 'uint256' }, { name: 'settlePrice', type: 'uint256' },
] as const
export const PAYTIENCE_ABI = [
  { type: 'function', name: 'open', stateMutability: 'nonpayable', inputs: [{ name: 'q', type: 'tuple', components: QUOTE_COMPONENTS }, { name: 'makerSig', type: 'bytes' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'settle', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }], outputs: [] },
  {
    type: 'function', name: 'positionsOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: 'ids', type: 'uint256[]' }, { name: 'list', type: 'tuple[]', components: POSITION_COMPONENTS }],
  },
  { type: 'event', name: 'Opened', inputs: [
    { name: 'id', type: 'uint256', indexed: true }, { name: 'user', type: 'address', indexed: true }, { name: 'maker', type: 'address', indexed: true },
    { name: 'asset', type: 'address', indexed: false }, { name: 'product', type: 'uint8', indexed: false }, { name: 'amount', type: 'uint256', indexed: false },
    { name: 'strike', type: 'uint256', indexed: false }, { name: 'premium', type: 'uint256', indexed: false }, { name: 'expiry', type: 'uint64', indexed: false },
  ] },
] as const

/** A stock's live NAV, read from Coinbase's Chainlink feed on Base mainnet. */
export async function mainnetNav(stock: BaseStock): Promise<{ price: number; updatedAt: number } | null> {
  try {
    const [, answer, , updatedAt] = await mainnetClient.readContract({ address: stock.mainnetFeed, abi: FEED_ABI, functionName: 'latestRoundData' })
    if (answer <= 0n) return null
    return { price: Number(answer) / 1e8, updatedAt: Number(updatedAt) }
  } catch {
    return null
  }
}

/** The Sepolia test feed's last update (when the NAV poster last copied Coinbase's NAV in). */
export async function testFeed(symbol: string): Promise<{ price: number; updatedAt: number } | null> {
  const t = testTokenOf(symbol)
  if (!t) return null
  const [, answer, , updatedAt] = await sepoliaClient.readContract({ address: t.feed, abi: FEED_ABI, functionName: 'latestRoundData' })
  return { price: Number(answer) / 1e8, updatedAt: Number(updatedAt) }
}

export async function baseBalances(user: Address, symbol: string) {
  const t = testTokenOf(symbol)
  const [eth, usdc, stock] = await Promise.all([
    sepoliaClient.getBalance({ address: user }),
    sepoliaClient.readContract({ address: DEPLOYMENT.usdc, abi: ERC20_ABI, functionName: 'balanceOf', args: [user] }),
    t ? sepoliaClient.readContract({ address: t.token, abi: ERC20_ABI, functionName: 'balanceOf', args: [user] }) : Promise.resolve(0n),
  ])
  return { eth, usdc, stock }
}

export type BasePosition = {
  id: bigint
  symbol: string
  user: Address
  product: 0 | 1
  state: number
  exercised: boolean
  expiry: number
  openedAt: number
  amount: bigint
  strike: bigint
  premium: bigint
  notional: bigint
  settlePrice: bigint
}

export async function basePositions(user: Address): Promise<BasePosition[]> {
  if (!deployed()) return []
  const bySymbol = new Map(Object.entries(DEPLOYMENT.stocks).map(([s, t]) => [t.token.toLowerCase(), s]))
  const [ids, list] = await sepoliaClient.readContract({ address: DEPLOYMENT.paytience, abi: PAYTIENCE_ABI, functionName: 'positionsOf', args: [user] })
  return list
    .map((p, i) => ({
      id: ids[i],
      symbol: bySymbol.get(p.asset.toLowerCase()) ?? '?',
      user: p.user,
      product: p.product as 0 | 1,
      state: p.state,
      exercised: p.exercised,
      expiry: Number(p.expiry),
      openedAt: Number(p.openedAt),
      amount: p.amount,
      strike: p.strike,
      premium: p.premium,
      notional: p.notional,
      settlePrice: p.settlePrice,
    }))
    .filter((p) => p.user.toLowerCase() === user.toLowerCase())
    .reverse()
}

// ------------------------------------------------------------ server functions

export type SignedQuote = {
  quote: { user: Address; maker: Address; asset: Address; product: number; amount: string; strike: string; premium: string; expiry: number; validUntil: number; nonce: string }
  signature: Hex
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({ error: r.statusText }))
  if (!r.ok) throw new Error(j?.error ?? r.statusText)
  return j as T
}

export const requestBaseQuote = (req: { user: Address; symbol: string; product: 0 | 1; amount: string; strike: string; expiry: number; yieldPct: number }) =>
  call<SignedQuote>('/api/base/quote', req)
export const requestBaseFaucet = (user: Address, symbol: string) =>
  call<{ hashes: Hex[]; eth: boolean; usdc: number; stock: number }>('/api/base/faucet', { user, symbol })
/** Asks the NAV poster to copy Coinbase's current NAV into the Sepolia feed. */
export const requestNavPost = (symbol: string) => call<{ hash: Hex; price: number }>('/api/base/nav', { symbol })

// ------------------------------------------------------------ pricing fallback

const erf = (x: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return x >= 0 ? y : -y
}
const N = (x: number) => 0.5 * (1 + erf(x / Math.SQRT2))

/**
 * A model option price (Black-Scholes, no rates) as a share of what the position locks: spot for
 * Sell High, the strike for Buy Low. Used only when the desk has no live board for the stock.
 */
export function modelYieldPct(product: 0 | 1, spot: number, strike: number, years: number, vol = 0.5) {
  if (years <= 0 || spot <= 0 || strike <= 0) return 0
  const sd = vol * Math.sqrt(years)
  const d1 = (Math.log(spot / strike) + 0.5 * sd * sd) / sd
  const d2 = d1 - sd
  const call = spot * N(d1) - strike * N(d2)
  const put = strike * N(-d2) - spot * N(-d1)
  return product === 0 ? (call / spot) * 100 : (put / strike) * 100
}

/** Out of the money only, like the desk's board: above spot to sell, below it to buy. */
export const MODEL_MONEYNESS = { 0: [1.02, 1.05, 1.08, 1.12, 1.15], 1: [0.98, 0.95, 0.92, 0.88, 0.85] } as const
/** A model strike ladder for one expiry, when the desk has no board (US markets closed). */
export function modelCells(product: 0 | 1, spot: number, days: number, vol = 0.5) {
  return MODEL_MONEYNESS[product]
    .map((m) => {
      const strike = Math.round(spot * m * 100) / 100
      const yieldPct = modelYieldPct(product, spot, strike, days / 365, vol)
      return { strike, yieldPct, apr: (yieldPct * 365) / days, source: `model · ${Math.round(vol * 100)}% vol (US market closed)` }
    })
    .filter((c) => c.yieldPct > 0.01)
}
