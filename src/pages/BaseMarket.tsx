/**
 * A Coinbase tokenized stock (TSLAc, …) on Base: the same order screen as every Solana market,
 * with Base underneath. Strikes and yields come from the desk's board for the same stock; the
 * market maker's quote is signed by /api/base/quote and opened on PaytienceBase in one
 * transaction that pays the yield upfront.
 */
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { maxUint256, parseUnits } from 'viem'
import PageTitle from '../components/PageTitle'
import Panel from '../components/Panel'
import Dropdown from '../components/Dropdown'
import BasePositions from '../components/BasePositions'
import { useDesk } from '../components/DeskProvider'
import { useBaseWallet } from '../hooks/useBaseWallet'
import { CHAINS, BASE, iconFor, marketHref, marketOf, fmtPrice, fmtNum, type OptionType } from '../data/markets'
import {
  DEPLOYMENT, ERC20_ABI, PAYTIENCE_ABI, baseBalances, baseStockOf, baseTxUrl, deployed, mainnetNav, modelCells,
  requestBaseFaucet, requestBaseQuote, sepoliaClient, testTokenOf,
} from '../lib/base'
import type { Board } from '../lib/mm'
import { HeaderChips, SpotPrice, useStrategyTabs } from './EarnDetail'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ordinal = (n: number) => n + (['th', 'st', 'nd', 'rd'][((n % 100) - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th')
const expiryLong = (ts: number) => { const d = new Date(ts * 1000); return `${MONTHS[d.getUTCMonth()]} ${ordinal(d.getUTCDate())}, ${d.getUTCFullYear()}` }
const tone = (apr: number) => (apr > 33 ? 'red' : apr > 20 ? 'amber' : 'green')
/** The next Friday US market closes (20:00 UTC), at least two days out: stable ids for a model ladder. */
const fridayCloses = (nowMs: number, count: number) => {
  const out: number[] = []
  const d = new Date(nowMs)
  d.setUTCHours(20, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7))
  while (out.length < count) {
    if (d.getTime() - nowMs > 2 * 86_400_000) out.push(d.getTime() / 1000)
    d.setUTCDate(d.getUTCDate() + 7)
  }
  return out
}

type Cell = { strike: number; yieldPct: number; apr: number; source: string }
type Row = { id: string; expiryTs: number; label: string; days: number; cells: Cell[] }
type Step = 'idle' | 'quoting' | 'approving' | 'opening' | 'done' | 'error'

export default function BaseMarket({ asset, type, expiryParam }: { asset: string; type: OptionType; expiryParam: string | null }) {
  const stock = baseStockOf(asset)!
  const navigate = useNavigate()
  const tabs = useStrategyTabs(asset, type)
  const product: 0 | 1 = type === 'call' ? 0 : 1
  const { client } = useDesk()
  const { ready, authenticated, login, address, walletClient } = useBaseWallet()

  const [spot, setSpot] = useState<number | null>(null)
  const [board, setBoard] = useState<Board | null>(null)
  const [bal, setBal] = useState<{ eth: bigint; usdc: bigint; stock: bigint } | null>(null)
  const [strike, setStrike] = useState<number | null>(null)
  const [amount, setAmount] = useState('')
  const [step, setStep] = useState<Step>('idle')
  const [msg, setMsg] = useState<string | null>(null)
  const [hash, setHash] = useState<string | null>(null)
  const [premiumPaid, setPremiumPaid] = useState<number | null>(null)
  const [faucetMsg, setFaucetMsg] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [now, setNow] = useState(Date.now())

  // Coinbase's NAV from its Chainlink feed on Base mainnet.
  useEffect(() => {
    let cancelled = false
    const load = () => mainnetNav(stock).then((n) => { if (!cancelled && n) setSpot(n.price) })
    load()
    const id = setInterval(load, 30_000)
    return () => { cancelled = true; clearInterval(id) }
  }, [stock])

  // The desk's board for the same stock: the strikes and yields Base quotes are struck at.
  useEffect(() => {
    if (!client || stock.deskBoard === false) return
    let cancelled = false
    const load = () => client.board({ asset: stock.deskAsset, product: product === 0 ? 'sell_sol' : 'buy_sol', maxDays: 90 })
      .then((b) => { if (!cancelled) setBoard(b) })
      .catch(() => { if (!cancelled) setBoard(null) })
    load()
    const id = setInterval(load, 60_000)
    return () => { cancelled = true; clearInterval(id) }
  }, [client, stock, product])

  useEffect(() => {
    if (!address || !deployed()) return
    let cancelled = false
    const load = () => baseBalances(address, asset).then((b) => { if (!cancelled) setBal(b) }).catch(() => {})
    load()
    const id = setInterval(load, 10_000)
    return () => { cancelled = true; clearInterval(id) }
  }, [address, asset, refresh])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])

  // Expiries: the desk's, or a model ladder around the NAV when it has none for this stock.
  const rows: Row[] = useMemo(() => {
    const desk: Row[] = (board?.expiries ?? []).map((r) => ({
      id: String(r.expiry_ts),
      expiryTs: r.expiry_ts,
      label: expiryLong(r.expiry_ts),
      days: r.days,
      cells: [...r.quotes]
        .sort((a, b) => Math.abs(a.fixed_price - (board?.index_price ?? 0)) - Math.abs(b.fixed_price - (board?.index_price ?? 0)))
        .map((q) => ({ strike: q.fixed_price, yieldPct: q.yield_pct, apr: q.apr_pct, source: q.instrument ?? q.price_source })),
    }))
    const real: Row[] = desk.length ? desk : spot ? fridayCloses(now, 3).map((ts) => {
      const days = Math.max(1, (ts * 1000 - now) / 86_400_000)
      return {
        id: String(ts), expiryTs: ts, label: expiryLong(ts), days,
        cells: modelCells(product, spot, days, stock.vol),
      }
    }) : []
    return real
  }, [board, spot, product, now, stock])

  const row = rows.find((r) => r.id === expiryParam) ?? rows[0] ?? null
  const cell = row?.cells.find((c) => c.strike === strike) ?? null
  useEffect(() => { setStrike(null) }, [type, row?.id, asset])
  useEffect(() => { setAmount(product === 0 ? (asset === 'cbBTC' ? '0.01' : asset === 'ETH' ? '0.5' : '1') : '500'); setStep('idle'); setMsg(null) }, [product, asset])

  const qty = parseFloat(amount) || 0
  const collateral = product === 0 ? asset : 'USDC'
  const balance = bal ? (product === 0 ? Number(bal.stock) / 10 ** stock.decimals : Number(bal.usdc) / 1e6) : null
  const insufficient = balance !== null && qty > balance
  // Sell High's yield is a share of the stock's value now; Buy Low's a share of the USDC locked.
  const premium = cell && spot ? (product === 0 ? qty * spot : qty) * (cell.yieldPct / 100) : null
  const busy = step === 'quoting' || step === 'approving' || step === 'opening'

  const claimFaucet = async () => {
    if (!address) return login()
    setFaucetMsg('Minting test tokens on Base Sepolia…')
    try {
      const r = await requestBaseFaucet(address, asset)
      setFaucetMsg(`Minted ${fmtNum(r.usdc, 0)} test USDC and ${fmtNum(r.stock, 4)} test ${asset}${r.eth ? ', plus Sepolia ETH for gas' : ''}.`)
      setRefresh((n) => n + 1)
    } catch (e) {
      setFaucetMsg(e instanceof Error ? e.message : String(e))
    }
  }

  const submit = async () => {
    if (!authenticated) return login()
    if (!address || !row || !cell) return
    setMsg(null)
    setHash(null)
    try {
      const t = testTokenOf(asset)
      if (!t) throw new Error(`${asset} is not deployed on Base Sepolia yet.`)
      const strikeUnits = parseUnits(cell.strike.toFixed(6), 6)
      const amountUnits = product === 0
        ? parseUnits(qty.toFixed(8), stock.decimals)
        : (parseUnits(qty.toFixed(6), 6) * 10n ** BigInt(stock.decimals)) / strikeUnits
      const expiry = row.expiryTs
      setStep('quoting')
      const { quote, signature } = await requestBaseQuote({ user: address, symbol: asset, product, amount: amountUnits.toString(), strike: strikeUnits.toString(), expiry, yieldPct: cell.yieldPct })

      const wc = await walletClient()
      const spend = product === 0 ? t.token : DEPLOYMENT.usdc
      const need = product === 0 ? BigInt(quote.amount) : (BigInt(quote.amount) * BigInt(quote.strike)) / 10n ** BigInt(stock.decimals)
      const allowance = await sepoliaClient.readContract({ address: spend, abi: ERC20_ABI, functionName: 'allowance', args: [address, DEPLOYMENT.paytience] })
      if (allowance < need) {
        setStep('approving')
        const h = await wc.writeContract({ address: spend, abi: ERC20_ABI, functionName: 'approve', args: [DEPLOYMENT.paytience, maxUint256] })
        await sepoliaClient.waitForTransactionReceipt({ hash: h })
      }
      setStep('opening')
      const h = await wc.writeContract({
        address: DEPLOYMENT.paytience,
        abi: PAYTIENCE_ABI,
        functionName: 'open',
        args: [{
          user: quote.user, maker: quote.maker, asset: quote.asset, product: quote.product,
          amount: BigInt(quote.amount), strike: BigInt(quote.strike), premium: BigInt(quote.premium),
          expiry: BigInt(quote.expiry), validUntil: BigInt(quote.validUntil), nonce: BigInt(quote.nonce),
        }, signature],
      })
      const receipt = await sepoliaClient.waitForTransactionReceipt({ hash: h })
      if (receipt.status !== 'success') throw new Error('The open transaction reverted.')
      setHash(h)
      setPremiumPaid(Number(quote.premium) / 1e6)
      setStep('done')
      setRefresh((n) => n + 1)
    } catch (e) {
      const m = e instanceof Error ? e.message.split('\n')[0] : String(e)
      setMsg(/rejected/i.test(m) ? 'Signature request was rejected in the wallet.' : m)
      setStep('error')
    }
  }

  const days = row ? `${Math.max(1, Math.ceil((row.expiryTs * 1000 - now) / 86_400_000))} days` : ''

  return (
    <section className="page">
      <PageTitle>Get paid while you wait</PageTitle>
      <Panel label="Strategy" tabs={tabs}>
        <div className="ed-head">
          <HeaderChips asset={asset} type={type} />
          <SpotPrice asset={asset} spot={spot} />
          <div className="ed-head-group">
            <div className="chain" title={CHAINS[BASE].note}><img src={CHAINS[BASE].icon} alt="" /><span>Base</span></div>
          </div>
        </div>

        <div className="ed-body">
          <div className="notice">
            <b>{stock.name} ({asset}) on Base.</b>{' '}
            {stock.kind === 'stock'
              ? <>A Coinbase tokenized stock. Prices are Coinbase&apos;s NAV from its Chainlink feed on Base mainnet</>
              : <>Prices come from Chainlink&apos;s {asset === 'ETH' ? 'ETH' : 'cbBTC'} / USD feed on Base mainnet</>}
            {board ? `; strikes and yields come from live ${stock.kind === 'stock' ? stock.symbol.slice(0, -1) : asset === 'ETH' ? 'ETH' : 'BTC'} option marks on the desk` : spot ? '; the desk has no board for it right now, so yields are modelled' : ''}.
            This runs on Base Sepolia with test tokens.{stock.kind === 'stock' ? ' Not available to US persons.' : ''}
          </div>
          {!deployed() && <div className="notice warn">The Base contracts are not deployed yet.</div>}

          <div className="ed-prompt">
            <span>
              Choose the price you want to {type === 'call' ? 'sell' : 'buy'} {asset} on{' '}
              {row ? (
                <span className="ed-pick">
                  <Dropdown label="Date" value={row.id} options={rows.map((r) => ({ id: r.id, label: r.label }))}
                    onChange={(id) => navigate(marketHref(marketOf(asset, type), id))} />
                </span>
              ) : '…'}
              {row && <> <span className="nowrap">(in {days})</span></>}
            </span>
          </div>

          <ul className="strikes">
            {(row?.cells ?? []).map((c) => (
              <li key={c.strike} className={`strike ${strike === c.strike ? 'is-selected' : ''}`} data-tone={tone(c.apr)}>
                <button type="button" className="strike-btn" aria-pressed={strike === c.strike} disabled={busy} onClick={() => setStrike(c.strike)} title={c.source}>
                  <strong>{fmtPrice(c.strike)}</strong>
                  <span className="strike-apr">APR {c.apr.toFixed(2)}%</span>
                </button>
              </li>
            ))}
            {!row && <li className="strikes-empty">Loading strikes…</li>}
          </ul>

          <div className="amount">
            <div className="amount-left">
              <button type="button" className="amount-max" disabled={busy} onClick={() => balance !== null && setAmount(String(product === 0 ? Math.floor(balance * 1e6) / 1e6 : Math.floor(balance * 100) / 100))}>MAX</button>
              <input id="quantity" name="quantity" inputMode="decimal" autoComplete="off" placeholder="amount to deposit" value={amount} disabled={busy}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
            </div>
            <div className="amount-right">
              <div>
                <label htmlFor="quantity">{collateral}</label>
                <small>{balance !== null ? fmtNum(balance, product === 0 ? 4 : 2) : '—'}</small>
              </div>
              <div className="coin">
                <img src={iconFor(collateral)} alt="" />
                <img src={CHAINS[BASE].icon} alt="" />
              </div>
            </div>
          </div>
          <div className="amount-foot">
            <small className="warn" style={{ opacity: insufficient ? 1 : 0 }}>INSUFFICIENT BALANCE</small>
            {deployed() && (
              <button type="button" className="faucet-btn" onClick={claimFaucet} title={`Mints test USDC and about $1,000 of test ${asset} on Base Sepolia, plus ETH for gas`}>
                <small>GET TEST {asset} + USDC</small>
              </button>
            )}
          </div>
          {faucetMsg && <div className="notice">{faucetMsg}</div>}

          <div className="payoff">
            <div className="payoff-bar"><span>Now</span></div>
            <div className="payoff-now">
              <div className="payoff-apr">
                <span><span className="big">{cell ? `${cell.apr.toFixed(2)}%` : '--'}</span> APR</span>
                <span>{premium !== null && qty > 0 ? `${fmtNum(premium)} USDC upfront (indicative)` : 'Select a price to see your premium'}</span>
                {cell && <small className="quote-meta">{cell.source}</small>}
              </div>
            </div>
            <div className="payoff-bar"><span>On {row?.label ?? '…'}</span></div>
            <div className="payoff-out">
              {product === 0 ? (
                <>
                  <div>
                    <small>If {asset} <b>BELOW</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor(asset)} alt="" />Get {fmtNum(qty, 4)} {asset} back</strong>
                  </div>
                  <div>
                    <small>If {asset} <b>AT OR ABOVE</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor('USDC')} alt="" />Receive {strike ? fmtNum(qty * strike) : '--'} USDC</strong>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <small>If {asset} <b>ABOVE</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor('USDC')} alt="" />Get {fmtNum(qty)} USDC back</strong>
                  </div>
                  <div>
                    <small>If {asset} <b>AT OR BELOW</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor(asset)} alt="" />Receive {strike ? fmtNum(qty / strike, 4) : '--'} {asset}</strong>
                  </div>
                </>
              )}
            </div>
          </div>

          {step === 'error' && msg && <div className="notice warn">{msg}</div>}
          {step === 'done' && hash && (
            <div className="notice ok">
              Position opened on Base and {premiumPaid !== null ? `${fmtNum(premiumPaid)} USDC` : 'the yield'} paid upfront.{' '}
              <a href={baseTxUrl(hash)} target="_blank" rel="noopener noreferrer">View on Basescan</a>
            </div>
          )}

          <div className="ed-cta">
            {step === 'done' ? (
              <Link className="btn btn-primary" to="/dashboard">View position in dashboard</Link>
            ) : (
              <button type="button" className="btn btn-primary"
                disabled={!ready || busy || !deployed() || strike === null || qty <= 0 || (authenticated && (insufficient || !address))}
                onClick={submit}>
                {!deployed() ? 'Not deployed yet'
                  : strike === null ? 'Select price'
                  : !authenticated ? 'Log in to continue'
                  : !address ? 'Setting up your Base wallet…'
                  : insufficient ? 'Insufficient balance'
                  : step === 'quoting' ? 'Getting signed quote…'
                  : step === 'approving' ? `Approving ${collateral}…`
                  : step === 'opening' ? 'Opening on Base…'
                  : 'Earn upfront premium now'}
              </button>
            )}
          </div>

          <BasePositions symbol={asset} refreshKey={refresh} />
        </div>
      </Panel>
    </section>
  )
}
