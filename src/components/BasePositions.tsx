/**
 * The visitor's positions on Base, with a Settle button once they have expired. Settling is
 * permissionless: if the Sepolia test feed has no price since expiry, the NAV poster copies
 * Coinbase's current NAV in first.
 */
import { useCallback, useEffect, useState } from 'react'
import { fmtNum, fmtPrice, iconFor } from '../data/markets'
import { PAYTIENCE_ABI, DEPLOYMENT, baseTxUrl, basePositions, decimalsOf, deployed, requestNavPost, sepoliaClient, testFeed, type BasePosition } from '../lib/base'
import { useBaseWallet } from '../hooks/useBaseWallet'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const when = (ts: number) => {
  const d = new Date(ts * 1000)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`
}

export default function BasePositions({ symbol, refreshKey = 0 }: { symbol?: string; refreshKey?: number }) {
  const { address, walletClient } = useBaseWallet()
  const [list, setList] = useState<BasePosition[]>([])
  const [now, setNow] = useState(Math.floor(Date.now() / 1000))
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null)

  const load = useCallback(async () => {
    if (!address || !deployed()) return
    try {
      const all = await basePositions(address)
      setList(symbol ? all.filter((p) => p.symbol === symbol) : all)
    } catch {
      /* keep the last list */
    }
  }, [address, symbol])

  useEffect(() => {
    load()
    const id = setInterval(() => { setNow(Math.floor(Date.now() / 1000)); load() }, 10_000)
    return () => clearInterval(id)
  }, [load, refreshKey])

  const settle = async (p: BasePosition) => {
    const key = p.id.toString()
    setBusy(key)
    setMsg(null)
    try {
      const feed = await testFeed(p.symbol)
      if (!feed || feed.updatedAt < p.expiry) {
        setMsg({ ok: true, text: `Posting Coinbase's ${p.symbol} NAV to the test feed…` })
        await requestNavPost(p.symbol)
      }
      const wc = await walletClient()
      const hash = await wc.writeContract({ address: DEPLOYMENT.paytience, abi: PAYTIENCE_ABI, functionName: 'settle', args: [p.id] })
      await sepoliaClient.waitForTransactionReceipt({ hash })
      setMsg({ ok: true, text: `Position #${key} settled.`, hash })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message.split('\n')[0] : String(e) })
    } finally {
      setBusy(null)
    }
  }

  if (!address || !list.length) return null
  return (
    <div className="base-positions">
      <div className="payoff-bar"><span>Your positions on Base</span></div>
      <ul>
        {list.map((p) => {
          const sell = p.product === 0
          const qty = Number(p.amount) / 10 ** decimalsOf(p.symbol)
          const strike = Number(p.strike) / 1e6
          const open = p.state === 1
          const expired = now >= p.expiry
          const outcome = !open
            ? p.exercised
              ? sell ? `Sold ${fmtNum(qty, 4)} ${p.symbol} for ${fmtNum(Number(p.notional) / 1e6)} USDC` : `Bought ${fmtNum(qty, 4)} ${p.symbol} at ${fmtPrice(strike)}`
              : sell ? `Kept ${fmtNum(qty, 4)} ${p.symbol}` : `Got ${fmtNum(Number(p.notional) / 1e6)} USDC back`
            : expired ? 'Expired · ready to settle' : `Expires ${when(p.expiry)}`
          return (
            <li key={p.id.toString()}>
              <img src={iconFor(p.symbol)} alt="" />
              <div>
                <b>{sell ? 'Sell High' : 'Buy Low'} {fmtNum(qty, 4)} {p.symbol} at {fmtPrice(strike)}</b>
                <small>
                  +{fmtNum(Number(p.premium) / 1e6)} USDC paid upfront · {outcome}
                  {!open && p.settlePrice > 0n ? ` · settled at ${fmtPrice(Number(p.settlePrice) / 1e6)}` : ''}
                </small>
              </div>
              {open && expired && (
                <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => settle(p)}>
                  {busy === p.id.toString() ? 'Settling…' : 'Settle'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {msg && (
        <div className={`notice ${msg.ok ? 'ok' : 'warn'}`}>
          {msg.text} {msg.hash && <a href={baseTxUrl(msg.hash)} target="_blank" rel="noopener noreferrer">View on Basescan</a>}
        </div>
      )}
    </div>
  )
}
