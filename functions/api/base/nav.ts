/**
 * POST /api/base/nav: the NAV poster. Copies Coinbase's current NAV for a stock (its Chainlink feed
 * on Base mainnet) into the Base Sepolia test feed, so expired positions can settle. On mainnet the
 * contract reads Coinbase's Chainlink feeds directly and this step does not exist.
 */
import { DEPLOY, FEED_ABI, clients, json, navOf, type Env } from './_shared'

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const b = (await request.json()) as { symbol?: string }
    const stock = b.symbol ? DEPLOY.stocks[b.symbol] : undefined
    if (!stock) return json({ error: 'Unknown stock' }, 400)
    const { pub, wallet, mainnet } = clients(env)
    const price = await navOf(b.symbol!, mainnet)
    const hash = await wallet.writeContract({ address: stock.feed, abi: FEED_ABI, functionName: 'setAnswer', args: [BigInt(Math.round(price * 1e8))] })
    await pub.waitForTransactionReceipt({ hash, timeout: 30_000 })
    return json({ hash, price })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
}
