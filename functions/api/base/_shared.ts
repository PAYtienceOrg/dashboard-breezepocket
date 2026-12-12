/**
 * Shared by the Base Pages Functions: the test operator (market maker, faucet and NAV poster on
 * Base Sepolia), its clients, and the deployed addresses. OPERATOR_KEY is a Cloudflare secret.
 */
import { createPublicClient, createWalletClient, fallback, http, isAddress, type Address } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base, baseSepolia } from 'viem/chains'
import deployment from '../../../src/data/base-sepolia.json'

export type Env = { OPERATOR_KEY: string; BASE_SEPOLIA_RPC?: string }
type Listed = { token: Address; feed: Address; decimals?: number }
type Deployment = { paytience: Address; usdc: Address; stocks: Record<string, Listed> | string }
const d = deployment as unknown as Deployment
export const DEPLOY = { ...d, stocks: (typeof d.stocks === 'string' ? JSON.parse(d.stocks) : d.stocks) as Record<string, Listed> }
/** An asset's token decimals: 18 for WETH, 8 for cbBTC and the tokenized stocks. */
export const decimalsOf = (symbol: string) => DEPLOY.stocks[symbol]?.decimals ?? 8

/** Coinbase's Chainlink NAV feeds on Base mainnet, for the price a quote is struck against. */
export const MAINNET_FEEDS: Record<string, Address> = {
  TSLAc: '0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4',
  NVDAc: '0x04689a41629776563E6822F76f2e57D148d28513',
  AAPLc: '0x787f13dEa48Db0897CbCDD985de77809D837F988',
  MSFTc: '0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c',
  AMZNc: '0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295',
  GOOGLc: '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2',
  METAc: '0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D',
  MSTRc: '0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a',
  SPCXc: '0x6A634B235903C4ad6376892180d6fF8612e3Fa68',
  SNDKc: '0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA',
  cbBTC: '0x07DA0E54543a844a80ABE69c8A12F22B3aA59f9D',
  ETH: '0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70',
}
export const MAINNET_TOKENS: Record<string, string> = {
  TSLAc: '0xb2000000000000000000001e800a7f5189430cD0',
  NVDAc: '0xb20000000000000000000078ee7ce2fE4908108C',
  AAPLc: '0xb200000000000000000000C2e324d24d7eEcd1fb',
  MSFTc: '0xB200000000000000000000Ab99cFa739E253872B',
  AMZNc: '0xb200000000000000000000d9192b6B456483C2E8',
  GOOGLc: '0xb2000000000000000000002D0BA3164cc74f58B7',
  METAc: '0xb2000000000000000000008bC8786B856E61707C',
  MSTRc: '0xb2000000000000000000004884b426556b92883d',
  SPCXc: '0xb2000000000000000000007b9fcbd005511aCBd5',
  SNDKc: '0xb200000000000000000000397293Cb8cda9a10c5',
}

export const FEED_ABI = [
  {
    type: 'function', name: 'latestRoundData', stateMutability: 'view', inputs: [],
    outputs: [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }],
  },
  { type: 'function', name: 'setAnswer', stateMutability: 'nonpayable', inputs: [{ type: 'int256' }], outputs: [] },
] as const
export const MINT_ABI = [
  { type: 'function', name: 'mint', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [] },
] as const

export function clients(env: Env) {
  if (!env.OPERATOR_KEY) throw new Error('OPERATOR_KEY is not set')
  const key = (env.OPERATOR_KEY.startsWith('0x') ? env.OPERATOR_KEY : `0x${env.OPERATOR_KEY}`) as `0x${string}`
  const account = privateKeyToAccount(key)
  // The public Base Sepolia RPC answers bursts with 429: fall back to other public endpoints.
  const transport = fallback([
    http(env.BASE_SEPOLIA_RPC || 'https://sepolia.base.org', { retryCount: 1 }),
    http('https://base-sepolia-rpc.publicnode.com', { retryCount: 1 }),
    http('https://base-sepolia.drpc.org', { retryCount: 1 }),
  ])
  return {
    account,
    pub: createPublicClient({ chain: baseSepolia, transport }),
    wallet: createWalletClient({ account, chain: baseSepolia, transport }),
    mainnet: createPublicClient({ chain: base, transport: fallback([http('https://mainnet.base.org', { retryCount: 1 }), http('https://base-rpc.publicnode.com', { retryCount: 1 })]) }),
  }
}

/** Coinbase's NAV for a stock: the Chainlink feed on Base mainnet, else Coinbase's API. */
export async function navOf(symbol: string, mainnet: ReturnType<typeof clients>['mainnet']): Promise<number> {
  const feed = MAINNET_FEEDS[symbol]
  if (feed) {
    try {
      const [, answer] = await mainnet.readContract({ address: feed, abi: FEED_ABI, functionName: 'latestRoundData' })
      if (answer > 0n) return Number(answer) / 1e8
    } catch {
      /* fall through to the API */
    }
  }
  const token = MAINNET_TOKENS[symbol]?.toLowerCase()
  const r = await fetch('https://api.coinbase.com/v1/tokenized-stocks?page_size=500')
  const j = (await r.json()) as { tokens: { contract_address: string; nav_price?: number }[] }
  const nav = j.tokens.find((t) => t.contract_address.toLowerCase() === token)?.nav_price
  if (!nav || nav <= 0) throw new Error(`No NAV for ${symbol}`)
  return nav
}

/** Coinbase tokenized stocks are offered under Regulation S, outside the US only. */
export function blockedRegion(request: Request): string | null {
  const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? request.headers.get('cf-ipcountry')
  return country === 'US' ? 'Tokenized stocks are not available to persons in the United States.' : null
}

// Any origin may read the answers: Called It's web app calls these from its own domain. No cookies are
// involved, and the US block still applies, because it goes by the caller's own IP.
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
  })

export const asAddress = (v: unknown): Address | null => (typeof v === 'string' && isAddress(v) ? (v as Address) : null)
