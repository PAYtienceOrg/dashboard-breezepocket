/**
 * POST /api/base/faucet: test tokens for a Base Sepolia wallet. Mints 10,000 test USDC and about
 * $1,000 of the chosen test stock, and sends a little Sepolia ETH for gas when the wallet is low.
 */
import { parseEther } from 'viem'
import { DEPLOY, MINT_ABI, asAddress, blockedRegion, clients, decimalsOf, json, navOf, type Env } from './_shared'

const USDC = 10_000
const STOCK_USD = 1_000
const GAS_DRIP = parseEther('0.0005')
const GAS_LOW = parseEther('0.0002')

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const blocked = blockedRegion(request)
  if (blocked) return json({ error: blocked }, 403)
  try {
    const b = (await request.json()) as { user?: string; symbol?: string }
    const user = asAddress(b.user)
    const stock = b.symbol ? DEPLOY.stocks[b.symbol] : undefined
    if (!user || !stock) return json({ error: 'Bad request' }, 400)
    const { account, pub, wallet, mainnet } = clients(env)
    const spot = await navOf(b.symbol!, mainnet).catch(() => 100)
    const dec = decimalsOf(b.symbol!)
    // Whole token units first, then scaled up in BigInt so 18 decimals keep their precision.
    const stockUnits = (BigInt(Math.floor((STOCK_USD / spot) * 1e8)) * 10n ** BigInt(dec)) / 10n ** 8n

    let nonce = await pub.getTransactionCount({ address: account.address, blockTag: 'pending' })
    const hashes = [
      await wallet.writeContract({ address: DEPLOY.usdc, abi: MINT_ABI, functionName: 'mint', args: [user, BigInt(USDC) * 10n ** 6n], nonce: nonce++ }),
      await wallet.writeContract({ address: stock.token, abi: MINT_ABI, functionName: 'mint', args: [user, stockUnits], nonce: nonce++ }),
    ]
    const eth = (await pub.getBalance({ address: user })) < GAS_LOW
    if (eth) hashes.push(await wallet.sendTransaction({ to: user, value: GAS_DRIP, nonce: nonce++ }))
    await Promise.all(hashes.map((hash) => pub.waitForTransactionReceipt({ hash, timeout: 30_000 }).catch(() => null)))
    return json({ hashes, eth, usdc: USDC, stock: Number(stockUnits) / 10 ** dec })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
}
