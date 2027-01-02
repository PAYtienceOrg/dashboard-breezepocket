import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { PublicKey, Transaction } from '@solana/web3.js'
import { Buffer } from 'buffer'
import PageTitle from '../components/PageTitle'
import Panel, { type PanelTabs } from '../components/Panel'
import Dropdown from '../components/Dropdown'
import { BackIcon } from '../components/Icons'
import { useDesk } from '../components/DeskProvider'
import { useWallet } from '../lib/wallet'
import { useConnection } from '../lib/connection'
import { useBalances } from '../hooks/useBalances'
import { CHAINS, LAUNCH, SOLANA, iconFor, assetName, marketOf, marketHref, stateOf, fmtPrice, fmtNum, type OptionType } from '../data/markets'
import {
  collateralOf, productForType, productLabel, randomNonce,
  type Board, type BoardCell, type DeskExpiry, type FaucetInfo, type Product, type Quote,
} from '../lib/mm'
import { buildOpenPositionTx, openedPositionPda, usdcToBase, priceToBase, baseToUsdc, fromUnits } from '../lib/program'
import { explorerAddr, explorerTx } from '../lib/config'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ordinal = (n: number) => n + (['th', 'st', 'nd', 'rd'][((n % 100) - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th')
const expiryShort = (ts: number) => { const d = new Date(ts * 1000); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}` }
const expiryLong = (ts: number) => { const d = new Date(ts * 1000); return `${MONTHS[d.getUTCMonth()]} ${ordinal(d.getUTCDate())}, ${d.getUTCFullYear()}` }
// Quote source as shown to users: the desk's internal `_synthetic` tag is dropped.
const sourceLabel = (src: string) => src.replace(/_synthetic$/, '')
const tone = (apr: number) => (apr > 33 ? 'red' : apr > 20 ? 'amber' : 'green')
const TYPES: { id: OptionType; label: string }[] = [
  { id: 'put', label: 'Buy Low' },
  { id: 'call', label: 'Sell High' },
]

/** The terminal's strategy tabs for one asset. */
function useStrategyTabs(asset: string, type: OptionType): PanelTabs {
  const navigate = useNavigate()
  return {
    items: TYPES,
    active: type,
    onChange: (t) => navigate(marketHref(marketOf(asset, t as OptionType))),
  }
}

type Flow =
  | { step: 'idle' }
  | { step: 'quoting' }
  | { step: 'quoted'; quote: Quote; nonce: bigint; fixedPrice: bigint; amount: bigint; expiryTs: number; product: Product }
  | { step: 'declined'; reason: string }
  | { step: 'signing' }
  | { step: 'cosigning' }
  | { step: 'broadcasting' }
  | { step: 'confirming'; signature: string }
  | { step: 'done'; signature: string; position: string }
  | { step: 'error'; message: string }

const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  if (/User rejected|rejected the request/i.test(m)) return 'Signature request was rejected in the wallet.'
  if (/insufficient/i.test(m)) return `Insufficient balance: ${m}`
  return m
}

export default function EarnDetail() {
  const [params] = useSearchParams()
  const asset = params.get('asset') || 'SOL'
  const type = (params.get('type') === 'put' ? 'put' : 'call') as OptionType
  const expiryParam = Number(params.get('expiry')) || null
  const desk = useDesk().health?.assets?.find((a) => a.asset === asset)
  // An asset this app doesn't offer has no page: show the ones it does, as for any unknown address.
  if (stateOf(asset) === 'none') return <Navigate to="/" replace />
  if (asset === 'SOL') return <LiveMarket asset="SOL" mint={null} decimals={9} type={type} expiryParam={expiryParam} />
  // Any other asset of the launch list trades once governance has listed its SPL mint on chain: the desk then reports that mint.
  if (desk?.mint && stateOf(asset, desk) === 'open') {
    return <LiveMarket key={asset} asset={asset} mint={desk.mint} decimals={desk.decimals ?? 9} type={type} expiryParam={expiryParam} />
  }
  return <NotOpen asset={asset} type={type} />
}

/** A default sell size, rounded to two significant figures. */
const niceAmount = (x: number) => Number(x.toPrecision(2))
/** The +/- step for an amount: one power of ten below its leading digit. */
const stepFor = (x: number) => 10 ** Math.floor(Math.log10(x))

/* ---------------------------------------------------------------------------------------- */

/** The asset's live price, labelled, in the middle of the header row. */
function SpotPrice({ asset, spot }: { asset: string; spot: number | null }) {
  return (
    <div className="ed-spot">
      <small><i className="live-dot" /><span>{asset}&nbsp;</span>price now</small>
      <b>{spot ? fmtPrice(spot) : '—'}</b>
    </div>
  )
}

function HeaderChips({ asset, type }: { asset: string; type: OptionType }) {
  const navigate = useNavigate()
  const { health } = useDesk()
  // What can be opened now, plus the one on screen.
  const open = LAUNCH.filter((a) => a === asset || stateOf(a, health?.assets?.find((d) => d.asset === a)) === 'open')
  const assets = open.includes(asset) ? open : [asset, ...open]
  return (
    <div className="ed-head-group">
      <Dropdown
        label="Asset"
        value={asset}
        options={assets.map((a) => ({ id: a, label: a, icon: iconFor(a) }))}
        onChange={(a) => navigate(marketHref(marketOf(a, type)))}
      />
    </div>
  )
}

/** The page of an asset no order can be opened in now: it is coming soon, or no market maker trades it. */
function NotOpen({ asset, type }: { asset: string; type: OptionType }) {
  const tabs = useStrategyTabs(asset, type)
  const { health, status } = useDesk()
  const name = assetName(asset)
  const [title, text] =
    stateOf(asset) === 'soon' ? [`${name} is coming soon`, `You can't open an order in ${asset} yet.`]
    : health?.assets?.length ? [`${name} is not open yet`, `No market maker trades ${asset} at the moment. It opens here as soon as one does.`]
    : status === 'connecting' ? ['Loading…', `Getting live prices for ${asset}.`]
    : ['No live prices right now', 'Market makers are offline. Try again in a moment.']
  return (
    <section className="page">
      <PageTitle>Get paid while you wait</PageTitle>
      <Panel label="Strategy" tabs={tabs}>
        <div className="ed-head">
          <HeaderChips asset={asset} type={type} />
        </div>
        <div className="ed-body">
          <div className="soon-panel">
            <img src={iconFor(asset)} alt="" />
            <h2>{title}</h2>
            <p>{text}</p>
            <div className="soon-links">
              <Link className="btn-earn" to="/"><span className="ic"><BackIcon /></span>Back to all assets</Link>
            </div>
          </div>
        </div>
      </Panel>
    </section>
  )
}

/* ---------------------------------------------------------------------------------------- */

/**
 * A tradable market: SOL (`mint` null, lamports on the position) or an SPL asset
 * governance listed on chain (`mint`, opened with open_asset_position). The desk
 * quotes, the user signs, the desk co-signs, and the position settles on chain.
 */
function LiveMarket({ asset, mint, decimals, type, expiryParam }: { asset: string; mint: string | null; decimals: number; type: OptionType; expiryParam: number | null }) {
  const navigate = useNavigate()
  const tabs = useStrategyTabs(asset, type)
  const product = productForType(type)
  const isSol = mint === null
  const collateral = isSol ? collateralOf(product) : product === 'sell_sol' ? asset : 'USDC'
  const assetMint = useMemo(() => (mint ? new PublicKey(mint) : null), [mint])
  const { client, health, status } = useDesk()
  const desk = health?.assets?.find((a) => a.asset === asset) ?? null
  const { connection } = useConnection()
  const { publicKey, connected, signTransaction, login, wallet } = useWallet()
  const balances = useBalances(undefined, assetMint)

  const [expiries, setExpiries] = useState<DeskExpiry[]>([])
  const [board, setBoard] = useState<Board | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [amount, setAmount] = useState(product === 'sell_sol' ? (isSol ? '1' : '') : '100')
  const [strike, setStrike] = useState<number | null>(null)
  const [flow, setFlow] = useState<Flow>({ step: 'idle' })
  const [now, setNow] = useState(Date.now())
  const [faucet, setFaucet] = useState<FaucetInfo | null>(null)
  const [faucetMsg, setFaucetMsg] = useState<string | null>(null)
  const lastQuote = useRef<Extract<Flow, { step: 'quoted' }> | null>(null)

  const expiryTs = expiryParam && expiries.some((e) => e.expiry_ts === expiryParam) ? expiryParam : expiries[0]?.expiry_ts ?? null
  const spot = (isSol ? health?.price.spot : desk?.spot) ?? board?.index_price ?? null
  const qty = Math.max(0, parseFloat(amount) || 0)
  const amountBase = product === 'sell_sol' ? fromUnits(qty, decimals) : usdcToBase(qty)
  // Sell size: 1 SOL, or about $100 of any other asset once its price is known.
  const sellDefault = isSol ? 1 : spot ? niceAmount(100 / spot) : null
  const step = product === 'sell_sol' ? (isSol ? 0.1 : sellDefault ? stepFor(sellDefault) : 0.1) : 10
  const sellDigits = isSol ? 4 : 6

  // Live expiries and yield board from the desk, refreshed every 30s.
  useEffect(() => {
    if (!client) return
    let cancelled = false
    const load = async () => {
      try {
        const [ex, bd] = await Promise.all([
          client.expiries(isSol ? undefined : asset),
          client.board({ asset: isSol ? undefined : asset, product, maxDays: 90 }),
        ])
        if (cancelled) return
        setExpiries(ex)
        setBoard(bd)
        setLoadErr(null)
      } catch (e) {
        if (!cancelled) setLoadErr(e instanceof Error ? e.message : String(e))
      }
    }
    load()
    const id = setInterval(load, 30_000)
    return () => { cancelled = true; clearInterval(id) }
  }, [client, product, asset, isSol])

  useEffect(() => { client?.faucetInfo().then(setFaucet) }, [client])
  // Reset the size when the product changes, and once the asset's price first lands.
  const hasDefault = sellDefault !== null
  useEffect(() => {
    setAmount(product === 'sell_sol' ? (sellDefault !== null ? String(sellDefault) : '') : '100')
  }, [product, hasDefault])
  useEffect(() => { setStrike(null); setFlow({ step: 'idle' }); lastQuote.current = null }, [product, expiryTs])
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const cells: BoardCell[] = useMemo(() => {
    const row = board?.expiries.find((r) => r.expiry_ts === expiryTs)
    // Nearest to spot first. Sorting by APR gives the same order on clean data but
    // scrambles the prices when a wing quote is noisy.
    const idx = board?.index_price ?? 0
    return row ? [...row.quotes].sort((a, b) => Math.abs(a.fixed_price - idx) - Math.abs(b.fixed_price - idx)) : []
  }, [board, expiryTs])
  const cell = cells.find((c) => c.fixed_price === strike) ?? null

  // Binding quote for the connected wallet, re-requested when inputs change or the quote expires.
  const busy = ['signing', 'cosigning', 'broadcasting', 'confirming', 'done'].includes(flow.step)
  const requestQuote = useCallback(async () => {
    if (!client || !publicKey || !expiryTs || strike === null || qty <= 0) return
    const nonce = randomNonce()
    const fixedPrice = priceToBase(strike)
    setFlow((f) => (f.step === 'quoted' ? f : { step: 'quoting' }))
    try {
      const res = await client.rfq({ asset, product, fixedPrice, expiryTs, amount: amountBase, userPubkey: publicKey.toBase58(), nonce })
      if (res.type === 'rfq_decline') { lastQuote.current = null; setFlow({ step: 'declined', reason: res.reason }); return }
      const q: Extract<Flow, { step: 'quoted' }> = { step: 'quoted', quote: res, nonce, fixedPrice, amount: amountBase, expiryTs, product }
      lastQuote.current = q
      setFlow(q)
    } catch (e) {
      setFlow({ step: 'error', message: `Quote failed: ${friendly(e)}` })
    }
  }, [client, publicKey, expiryTs, strike, qty, product, amountBase, asset])

  useEffect(() => {
    if (busy) return
    if (!connected || strike === null || qty <= 0) { if (!busy) setFlow({ step: 'idle' }); return }
    const id = setTimeout(requestQuote, 450)
    return () => clearTimeout(id)
  }, [connected, strike, qty, requestQuote, busy])

  useEffect(() => {
    if (flow.step === 'quoted' && now > flow.quote.valid_until && document.visibilityState === 'visible') requestQuote()
  }, [now, flow, requestQuote])

  const quote = flow.step === 'quoted' ? flow.quote : null
  // The upfront yield is paid in USDC for both strategies. Indicatively, a Sell yield_pct
  // is a share of the locked asset's value at spot; a Buy yield_pct a share of the USDC locked.
  const yieldUsdc = quote
    ? baseToUsdc(BigInt(quote.yield_amount))
    : cell ? (cell.yield_pct / 100) * (product === 'sell_sol' ? (spot !== null ? qty * spot : NaN) : qty) : null
  const apr = quote?.apr_pct ?? cell?.apr_pct ?? null
  const balance = product === 'sell_sol' ? (isSol ? balances.sol : balances.asset) : balances.usdc
  const insufficient = connected && balance !== null && qty > balance
  const capUsed = health && expiryTs ? (health.exposure.perExpiry[String(expiryTs)]?.onChainUsd ?? 0) + (health.exposure.perExpiry[String(expiryTs)]?.reservedUsd ?? 0) : 0
  // The backend reports a zero cap when no market maker is online.
  const capPct = health && health.exposure.capPerExpiryUsd > 0 ? Math.min(100, (capUsed / health.exposure.capPerExpiryUsd) * 100) : 0

  const submit = async () => {
    if (!connected || !publicKey) { login(); return }
    if (!client || !health) return
    if (flow.step !== 'quoted') return
    const q = flow
    try {
      setFlow({ step: 'signing' })
      const mm = new PublicKey(q.quote.mm_pubkey)
      const tx = await buildOpenPositionTx(connection, {
        user: publicKey, mm, usdcMint: new PublicKey(health.usdc_mint), assetMint, product: q.product,
        fixedPrice: q.fixedPrice, expiryTs: q.expiryTs, amount: q.amount, yieldAmount: BigInt(q.quote.yield_amount), nonce: q.nonce,
      })
      const signed = await signTransaction(tx)
      const userSigned = Buffer.from(signed.serialize({ requireAllSignatures: false, verifySignatures: false })).toString('base64')
      setFlow({ step: 'cosigning' })
      const res = await client.sign(userSigned)
      if (res.type === 'sign_rejection') throw new Error(`Market maker declined to co-sign: ${res.reason}`)
      const full = Transaction.from(Buffer.from(res.tx_base64, 'base64'))
      let signature = res.signature
      if (!signature) {
        setFlow({ step: 'broadcasting' })
        signature = await connection.sendRawTransaction(full.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' })
      }
      setFlow({ step: 'confirming', signature })
      const bh = await connection.getLatestBlockhash('confirmed')
      const conf = await connection.confirmTransaction({ signature, ...bh }, 'confirmed')
      if (conf.value.err) throw new Error(`Transaction failed on chain: ${JSON.stringify(conf.value.err)}`)
      const position = openedPositionPda({ user: publicKey, mm, assetMint, fixedPrice: q.fixedPrice, expiryTs: q.expiryTs, nonce: q.nonce }).toBase58()
      setFlow({ step: 'done', signature, position })
      balances.refresh()
    } catch (e) {
      setFlow({ step: 'error', message: friendly(e) })
    }
  }

  // Selling a listed asset needs its test token; everything else needs test USDC.
  const faucetToken = product === 'sell_sol' && !isSol ? asset : 'USDC'
  const claimFaucet = async () => {
    if (!client || !publicKey) { login(); return }
    setFaucetMsg(`Minting test ${faucetToken}…`)
    try {
      const r = await client.faucet(publicKey.toBase58(), faucetToken === 'USDC' ? undefined : faucetToken)
      setFaucetMsg(`Minted ${r.amount ?? r.usdc_amount} test ${r.asset ?? 'USDC'}${r.sol_airdrop_signature ? ' and requested a SOL airdrop' : ''}.`)
      setTimeout(balances.refresh, 2500)
    } catch (e) {
      setFaucetMsg(friendly(e))
    }
  }

  const reset = () => { setFlow({ step: 'idle' }); lastQuote.current = null; setStrike(null) }
  const label = expiryTs ? expiryShort(expiryTs) : '…'
  const under = asset

  return (
    <section className="page">
      <PageTitle>Get paid while you wait</PageTitle>
      <Panel label="Strategy" tabs={tabs}>
        <div className="ed-head">
          <HeaderChips asset={asset} type={type} />
          <SpotPrice asset={asset} spot={spot} />
          <div className="ed-head-group">
            <div className="gauge has-tip" data-tip={`${capPct.toFixed(0)}% filled`}>
              <small>{capPct.toFixed(0)}% of cap</small>
              <div className="gauge-bar"><i style={{ width: `${capPct}%` }} /></div>
            </div>
          </div>
        </div>

        <div className="ed-body">
          {status === 'offline' && (
            <div className="notice warn">
              Market makers unreachable. Try again in a moment, or point this page at another server with <code>?mm=https://…</code>.
            </div>
          )}
          {loadErr && status === 'online' && <div className="notice warn">Market maker error: {loadErr}</div>}

          <div className="ed-prompt">
            <span>
              Choose the price you want to {type === 'call' ? 'sell' : 'buy'} {asset} on{' '}
              {expiryTs ? (
                <span className="ed-pick">
                  <Dropdown
                    label="Date"
                    value={String(expiryTs)}
                    options={expiries.map((e) => ({ id: String(e.expiry_ts), label: expiryLong(e.expiry_ts) }))}
                    onChange={(id) => navigate(marketHref(marketOf(asset, type), id))}
                  />
                </span>
              ) : '…'}
              {expiryTs && <> <span className="nowrap">(in {Math.max(1, Math.ceil((expiryTs * 1000 - now) / 86_400_000))} days)</span></>}
            </span>
          </div>

          <ul className="strikes">
            {cells.map((c) => (
              <li key={c.fixed_price} className={`strike ${strike === c.fixed_price ? 'is-selected' : ''}`} data-tone={tone(c.apr_pct)}>
                <button type="button" className="strike-btn" aria-pressed={strike === c.fixed_price} disabled={busy} onClick={() => setStrike(c.fixed_price)} title={c.instrument ?? sourceLabel(c.price_source)}>
                  <strong>{fmtPrice(c.fixed_price)}</strong>
                  <span className="strike-apr">APR {c.apr_pct.toFixed(2)}%</span>
                </button>
              </li>
            ))}
            {!cells.length && status === 'online' && <li className="strikes-empty">Loading live strikes…</li>}
          </ul>

          <div className="amount">
            <div className="amount-left">
              <button type="button" className="amount-max" disabled={busy} onClick={() => balance !== null && setAmount(String(Math.max(0, product === 'sell_sol' ? (isSol ? Math.floor((balance - 0.01) * 1e4) / 1e4 : Math.floor(balance * 1e6) / 1e6) : Math.floor(balance * 100) / 100)))}>MAX</button>
              <div className="amount-steps">
                <button type="button" onClick={() => setAmount((a) => String(+((parseFloat(a) || 0) + step).toFixed(sellDigits)))} aria-label="Increase">+</button>
                <button type="button" onClick={() => setAmount((a) => String(Math.max(0, +((parseFloat(a) || 0) - step).toFixed(sellDigits))))} aria-label="Decrease">-</button>
              </div>
              <input id="quantity" name="quantity" inputMode="decimal" autoComplete="off" placeholder="amount to deposit" value={amount} disabled={busy}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
            </div>
            <div className="amount-right">
              <div>
                <label htmlFor="quantity">{collateral}</label>
                <small>{connected && balance !== null ? fmtNum(balance, product === 'sell_sol' ? sellDigits : 2) : '—'}</small>
              </div>
              <div className="coin">
                <img src={iconFor(collateral)} alt="" />
                <img src={CHAINS[SOLANA].icon} alt="" />
              </div>
            </div>
          </div>
          <div className="amount-foot">
            <small className="warn" style={{ opacity: insufficient ? 1 : 0 }}>INSUFFICIENT BALANCE</small>
            {faucet?.enabled && (
              <button
                type="button"
                className="faucet-btn"
                onClick={claimFaucet}
                title={faucetToken === 'USDC' ? `Mints ${faucet.amount_usdc} test USDC and requests devnet SOL for your wallet` : `Mints about $${faucet.asset_usd ?? 1000} of test ${faucetToken} and requests devnet SOL for your wallet`}
              >
                <small>GET TEST {faucetToken.toUpperCase()} + SOL</small>
              </button>
            )}
          </div>
          {faucetMsg && <div className="notice">{faucetMsg}</div>}

          <div className="payoff">
            <div className="payoff-bar"><span>Now</span></div>
            <div className="payoff-now">
              <div className="payoff-apr">
                <span><span className="big">{apr !== null ? `${apr.toFixed(2)}%` : '--'}</span> APR</span>
                <span>
                  {yieldUsdc !== null && Number.isFinite(yieldUsdc) && qty > 0
                    ? `${fmtNum(yieldUsdc)} USDC upfront${quote ? '' : ' (indicative)'}`
                    : 'Select a price to see your premium'}
                </span>
              </div>
            </div>
            <div className="payoff-bar"><span>On {label}</span></div>
            <div className="payoff-out">
              {product === 'sell_sol' ? (
                <>
                  <div>
                    <small>If {under} <b>BELOW</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor(asset)} alt="" />Get {fmtNum(qty, sellDigits)} {asset} back</strong>
                  </div>
                  <div>
                    <small>If {under} <b>ABOVE</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor('USDC')} alt="" />Receive {strike ? fmtNum(qty * strike) : '--'} USDC</strong>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <small>If {under} <b>ABOVE</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor('USDC')} alt="" />Get {fmtNum(qty)} USDC back</strong>
                  </div>
                  <div>
                    <small>If {under} <b>BELOW</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor(asset)} alt="" />Receive {strike ? fmtNum(qty / strike, sellDigits) : '--'} {asset}</strong>
                  </div>
                </>
              )}
            </div>
          </div>

          <FlowStatus flow={flow} onReset={reset} />

          <div className="ed-cta">
            {flow.step === 'done' ? (
              <Link className="btn btn-primary" to="/dashboard">View position in dashboard</Link>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || status !== 'online' || strike === null || qty <= 0 || (connected && (flow.step !== 'quoted' || insufficient))}
                onClick={submit}
              >
                {status !== 'online' ? 'Market makers offline'
                  : strike === null ? 'Select price'
                  : !connected ? 'Log in to continue'
                  : insufficient ? 'Insufficient balance'
                  : flow.step === 'quoting' ? 'Getting quote…'
                  : flow.step === 'declined' ? 'Quote declined'
                  : flow.step === 'signing' ? (wallet?.embedded ? 'Signing…' : 'Approve in your wallet…')
                  : flow.step === 'cosigning' ? 'Market maker co-signing…'
                  : flow.step === 'broadcasting' ? 'Broadcasting…'
                  : flow.step === 'confirming' ? 'Confirming on devnet…'
                  : 'Earn upfront premium now'}
              </button>
            )}
          </div>
        </div>
      </Panel>
    </section>
  )
}

function FlowStatus({ flow, onReset }: { flow: Flow; onReset: () => void }) {
  if (flow.step === 'declined') return <div className="notice warn">No quote: {flow.reason}</div>
  if (flow.step === 'error') return <div className="notice warn">{flow.message} <button type="button" className="link-btn" onClick={onReset}>Try again</button></div>
  if (flow.step === 'confirming') return <div className="notice">Waiting for devnet confirmation · <a href={explorerTx(flow.signature)} target="_blank" rel="noopener noreferrer">view transaction</a></div>
  if (flow.step === 'done') {
    return (
      <div className="notice ok">
        Position opened and yield paid upfront. <a href={explorerTx(flow.signature)} target="_blank" rel="noopener noreferrer">Transaction</a> · <a href={explorerAddr(flow.position)} target="_blank" rel="noopener noreferrer">Position account</a>
        {' '}· <button type="button" className="link-btn" onClick={onReset}>Open another</button>
      </div>
    )
  }
  return null
}

export { productLabel }
