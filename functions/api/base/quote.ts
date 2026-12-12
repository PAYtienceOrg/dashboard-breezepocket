/**
 * POST /api/base/quote: the market maker's signed EIP-712 quote for PaytienceBase.open.
 *
 * Demo signer: the yield comes from the desk's board for the same stock (sent by the app) and is
 * capped here; the operator key signs. Notional is capped, and US visitors are refused.
 */
import { DEPLOY, asAddress, blockedRegion, clients, decimalsOf, json, navOf, type Env } from './_shared'

const MAX_NOTIONAL_USDC = 50_000
const MAX_YIELD_PCT = 5
const QUOTE_TTL_S = 60

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const blocked = blockedRegion(request)
  if (blocked) return json({ error: blocked }, 403)
  try {
    const b = (await request.json()) as { user?: string; symbol?: string; product?: number; amount?: string; strike?: string; expiry?: number; yieldPct?: number }
    const user = asAddress(b.user)
    const stock = b.symbol ? DEPLOY.stocks[b.symbol] : undefined
    if (!user || !stock || (b.product !== 0 && b.product !== 1)) return json({ error: 'Bad request' }, 400)
    const amount = BigInt(b.amount ?? '0')
    const strike = BigInt(b.strike ?? '0')
    const expiry = Math.floor(Number(b.expiry))
    const now = Math.floor(Date.now() / 1000)
    const yieldPct = Number(b.yieldPct)
    if (amount <= 0n || strike <= 0n || !(expiry > now + 30) || expiry > now + 120 * 86_400) return json({ error: 'Bad size, strike or expiry' }, 400)
    if (!Number.isFinite(yieldPct) || yieldPct <= 0) return json({ error: 'No yield for this strike' }, 400)

    const { account, wallet, mainnet } = clients(env)
    const dec = decimalsOf(b.symbol!)
    const notional = (amount * strike) / 10n ** BigInt(dec) // USDC, 6 dp
    if (notional > BigInt(MAX_NOTIONAL_USDC) * 10n ** 6n) return json({ error: `Max $${MAX_NOTIONAL_USDC.toLocaleString()} per position on testnet` }, 400)
    const spot = await navOf(b.symbol!, mainnet)
    // Sell High's yield is a share of the stock's value now; Buy Low's a share of the USDC locked.
    const base = b.product === 0 ? (Number(amount) / 10 ** dec) * spot : Number(notional) / 1e6
    const pct = Math.min(yieldPct, MAX_YIELD_PCT)
    const premium = BigInt(Math.floor(base * (pct / 100) * 1e6))
    const nonce = BigInt('0x' + [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join(''))

    const quote = {
      user,
      maker: account.address,
      asset: stock.token,
      product: b.product,
      amount,
      strike,
      premium,
      expiry: BigInt(expiry),
      validUntil: BigInt(now + QUOTE_TTL_S),
      nonce,
    }
    const signature = await wallet.signTypedData({
      domain: { name: 'PAYtience', version: '1', chainId: 84532, verifyingContract: DEPLOY.paytience },
      types: {
        Quote: [
          { name: 'user', type: 'address' }, { name: 'maker', type: 'address' }, { name: 'asset', type: 'address' }, { name: 'product', type: 'uint8' },
          { name: 'amount', type: 'uint256' }, { name: 'strike', type: 'uint256' }, { name: 'premium', type: 'uint256' },
          { name: 'expiry', type: 'uint64' }, { name: 'validUntil', type: 'uint64' }, { name: 'nonce', type: 'uint256' },
        ],
      },
      primaryType: 'Quote',
      message: quote,
    })
    return json({
      quote: { ...quote, expiry: expiry, validUntil: now + QUOTE_TTL_S },
      signature,
      spot,
      yieldPct: pct,
    })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
}
