import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicKey } from '@solana/web3.js'
import PageTitle from '../components/PageTitle'
import Panel from '../components/Panel'
import Dropdown from '../components/Dropdown'
import { useWallet } from '../lib/wallet'
import { useDesk } from '../components/DeskProvider'
import { useBalances } from '../hooks/useBalances'
import { shortAddr } from '../components/WalletButton'
import { fmtNum } from '../data/markets'
import type { FaucetInfo } from '../lib/mm'
import {
  SOLANA_SOL, SOLANA_USDC, dryQuote, fetchRoutes, fmtSeconds, intentsAccountOf, toBase,
  type DryQuote, type QuoteRequest, type Route,
} from '../lib/intents'

/**
 * Until someone logs in, deposit quotes are priced to this address (the PAYtience program's
 * own id). A dry quote moves nothing, so it only has to be a valid Solana address.
 */
const SAMPLE_WALLET = new PublicKey('BeytdpJYSGP1oFRxEiBLkSRGuW6HW3Pk9dqSZCuSteQ9')

const SOLANA_LEGS = {
  USDC: { assetId: SOLANA_USDC, decimals: 6, use: 'for Buy Low' },
  SOL: { assetId: SOLANA_SOL, decimals: 9, use: 'for Sell High' },
} as const
type Leg = keyof typeof SOLANA_LEGS

const ICONS: Record<string, string> = { USDC: '/icons/usdc.svg', BTC: '/icons/wbtc.svg', ETH: '/icons/weth.svg', SOL: '/icons/sol.svg' }
const defaultAmount = (symbol: string) => (symbol === 'BTC' ? '0.001' : symbol === 'ETH' ? '0.03' : symbol === 'SOL' ? '1' : '100')
const routeOptions = (routes: Route[]) => routes.map((r) => ({ id: r.assetId, label: r.label, icon: ICONS[r.symbol] }))

/** A live dry quote for `req`, refetched half a second after the inputs settle. */
function useDryQuote(req: QuoteRequest | null) {
  const [state, setState] = useState<{ quote: DryQuote | null; error: string | null; loading: boolean }>({ quote: null, error: null, loading: false })
  const key = req ? JSON.stringify(req) : null
  useEffect(() => {
    if (!key) { setState({ quote: null, error: null, loading: false }); return }
    const ctl = new AbortController()
    setState((s) => ({ ...s, loading: true, error: null }))
    const id = setTimeout(() => {
      dryQuote(JSON.parse(key) as QuoteRequest, ctl.signal)
        .then((quote) => setState({ quote, error: null, loading: false }))
        .catch((e) => { if (!ctl.signal.aborted) setState({ quote: null, error: e instanceof Error ? e.message : String(e), loading: false }) })
    }, 500)
    return () => { clearTimeout(id); ctl.abort() }
  }, [key])
  return state
}

function QuoteView({ quote, error, loading, inSymbol, outSymbol, outDecimals, outChain }: {
  quote: DryQuote | null; error: string | null; loading: boolean; inSymbol: string; outSymbol: string; outDecimals: number; outChain: string
}) {
  if (error) return <div className="notice warn">NEAR Intents: {error}</div>
  if (!quote) return <div className="funds-quote is-empty">{loading ? 'Asking NEAR Intents solvers…' : 'Enter an amount to see a live quote.'}</div>
  const fee = quote.withdrawFee ? Number(quote.withdrawFee) / 10 ** outDecimals : null
  return (
    <dl className={`funds-quote ${loading ? 'is-stale' : ''}`} aria-live="polite">
      <div><dt>You send</dt><dd>{quote.amountInFormatted} {inSymbol} <small>${fmtNum(parseFloat(quote.amountInUsd))}</small></dd></div>
      <div className="funds-quote-main"><dt>You receive on {outChain}</dt><dd>{quote.amountOutFormatted} {outSymbol} <small>${fmtNum(parseFloat(quote.amountOutUsd))}</small></dd></div>
      <div><dt>At least</dt><dd>{fmtNum(Number(quote.minAmountOut) / 10 ** outDecimals, outDecimals > 6 ? 6 : 2)} {outSymbol} <small>1% slippage limit</small></dd></div>
      {fee !== null && <div><dt>Delivery fee</dt><dd>{fmtNum(fee, outDecimals > 6 ? 6 : 2)} {outSymbol}</dd></div>}
      <div><dt>Arrives in</dt><dd>{fmtSeconds(quote.timeEstimate)}</dd></div>
    </dl>
  )
}

function AmountField({ id, value, onChange, symbol }: { id: string; value: string; onChange: (v: string) => void; symbol: string }) {
  return (
    <div className="funds-field">
      <label htmlFor={id}>Amount</label>
      <div className="funds-amount">
        <input id={id} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))} />
        <span>{symbol}</span>
      </div>
    </div>
  )
}

function DepositPanel({ routes }: { routes: Route[] }) {
  const { publicKey, connected, login } = useWallet()
  const { client } = useDesk()
  const balances = useBalances()
  const [routeId, setRouteId] = useState('')
  const [leg, setLeg] = useState<Leg>('USDC')
  const [amount, setAmount] = useState('100')
  const [faucet, setFaucet] = useState<FaucetInfo | null>(null)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const route = routes.find((r) => r.assetId === routeId) ?? routes[0] ?? null
  const to = SOLANA_LEGS[leg]
  const wallet = publicKey ?? SAMPLE_WALLET

  useEffect(() => { client?.faucetInfo().then(setFaucet) }, [client])

  const req = useMemo<QuoteRequest | null>(() => {
    const base = route ? toBase(amount, route.decimals) : null
    if (!route || !base) return null
    // Refunds go to the NEAR Intents account this Solana key controls, so no other-chain address is needed.
    return { originAsset: route.assetId, destinationAsset: to.assetId, amount: base, recipient: wallet.toBase58(), refundTo: intentsAccountOf(wallet), refundType: 'INTENTS' }
  }, [route, amount, to.assetId, wallet])
  const q = useDryQuote(req)

  const deposit = async () => {
    if (!publicKey || !client) return
    setBusy(true)
    setMsg({ text: 'Minting test funds on devnet…', ok: false })
    try {
      const r = await client.faucet(publicKey.toBase58())
      setMsg({ text: `Done: ${fmtNum(r.usdc_amount, 0)} test USDC${r.sol_airdrop_signature ? ' and devnet SOL' : ''} are in your wallet.`, ok: true })
      setTimeout(balances.refresh, 2500)
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), ok: false })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="Deposit from any chain">
      <div className="funds-form">
        <div className="funds-field">
          <span className="funds-label">From</span>
          {route ? (
            <Dropdown label="Asset to send" options={routeOptions(routes)} value={route.assetId} onChange={(id) => { setRouteId(id); const r = routes.find((x) => x.assetId === id); if (r) setAmount(defaultAmount(r.symbol)) }} />
          ) : <span className="funds-muted">Loading NEAR Intents routes…</span>}
        </div>
        <AmountField id="deposit-amount" value={amount} onChange={setAmount} symbol={route?.symbol ?? ''} />
        <div className="funds-field">
          <span className="funds-label">Receive on Solana</span>
          <Dropdown label="Asset to receive" options={(Object.keys(SOLANA_LEGS) as Leg[]).map((l) => ({ id: l, label: `${l} ${SOLANA_LEGS[l].use}`, icon: ICONS[l] }))} value={leg} onChange={(id) => setLeg(id as Leg)} />
        </div>
        <div className="funds-field">
          <span className="funds-label">To wallet</span>
          <span className="funds-muted">{publicKey ? `${shortAddr(publicKey.toBase58())} · your PAYtience wallet` : 'Your PAYtience wallet, once you log in'}</span>
        </div>

        <QuoteView {...q} inSymbol={route?.symbol ?? ''} outSymbol={leg} outDecimals={to.decimals} outChain="Solana" />

        <div className="funds-actions">
          {connected ? (
            <button type="button" className="btn btn-primary" disabled={busy || !client || !faucet?.enabled} onClick={deposit}>
              {busy ? 'Depositing…' : 'Deposit (devnet stand-in)'}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={login}>Log in to deposit</button>
          )}
          {connected && balances.usdc !== null && <small className="funds-muted">Balance: {fmtNum(balances.usdc)} USDC · {fmtNum(balances.sol ?? 0, 4)} SOL</small>}
        </div>
        {msg && <div className={`notice ${msg.ok ? 'ok' : ''}`}>{msg.text} {msg.ok && <Link to="/">Place an order</Link>}</div>}
        <p className="funds-note">
          The quote is live from NEAR Intents mainnet. PAYtience runs on Solana devnet, where NEAR Intents doesn't exist, so the button
          mints {faucet?.amount_usdc ? fmtNum(faucet.amount_usdc, 0) : ''} test USDC and devnet SOL from the faucet instead. On mainnet it asks for this same quote
          with <code>dry: false</code> and shows the one-time {route?.chain ?? ''} address to send to. If the swap can't complete, the money is refunded
          to the NEAR Intents account your Solana key controls.
        </p>
      </div>
    </Panel>
  )
}

function WithdrawPanel({ routes }: { routes: Route[] }) {
  const { publicKey } = useWallet()
  const balances = useBalances()
  const [routeId, setRouteId] = useState('')
  const [leg, setLeg] = useState<Leg>('USDC')
  const [amount, setAmount] = useState('100')
  const [address, setAddress] = useState('')
  const route = routes.find((r) => r.assetId === routeId) ?? routes[0] ?? null
  const from = SOLANA_LEGS[leg]
  const wallet = publicKey ?? SAMPLE_WALLET
  const dest = address.trim()

  const req = useMemo<QuoteRequest | null>(() => {
    const base = toBase(amount, from.decimals)
    if (!route || !base || !dest) return null
    return { originAsset: from.assetId, destinationAsset: route.assetId, amount: base, recipient: dest, refundTo: wallet.toBase58(), refundType: 'ORIGIN_CHAIN' }
  }, [route, amount, from, dest, wallet])
  const q = useDryQuote(req)
  const held = leg === 'USDC' ? balances.usdc : balances.sol

  return (
    <Panel title="Withdraw to any chain">
      <div className="funds-form">
        <div className="funds-field">
          <span className="funds-label">Send from Solana</span>
          <Dropdown label="Asset to send" options={(Object.keys(SOLANA_LEGS) as Leg[]).map((l) => ({ id: l, label: l, icon: ICONS[l] }))} value={leg} onChange={(id) => { setLeg(id as Leg); setAmount(defaultAmount(id)) }} />
        </div>
        <AmountField id="withdraw-amount" value={amount} onChange={setAmount} symbol={leg} />
        <div className="funds-field">
          <span className="funds-label">Receive</span>
          {route ? (
            <Dropdown label="Asset to receive" options={routeOptions(routes)} value={route.assetId} onChange={setRouteId} />
          ) : <span className="funds-muted">Loading NEAR Intents routes…</span>}
        </div>
        <div className="funds-field">
          <label htmlFor="withdraw-to">To address on {route?.chain ?? 'that chain'}</label>
          <input id="withdraw-to" className="funds-input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder={route?.blockchain === 'btc' ? 'bc1…' : route?.blockchain === 'tron' ? 'T…' : '0x…'} spellCheck={false} autoComplete="off" />
        </div>

        {dest ? (
          <QuoteView {...q} inSymbol={leg} outSymbol={route?.symbol ?? ''} outDecimals={route?.decimals ?? 6} outChain={route?.chain ?? ''} />
        ) : (
          <div className="funds-quote is-empty">Paste the address that should receive the money to see a live quote.</div>
        )}

        <div className="funds-actions">
          <button type="button" className="btn btn-primary" disabled title="Devnet money can't leave Solana">Withdraw (mainnet only)</button>
          {held !== null && publicKey && <small className="funds-muted">Balance: {fmtNum(held, leg === 'USDC' ? 2 : 4)} {leg}</small>}
        </div>
        <p className="funds-note">
          After an order settles, the USDC or SOL is in your Solana wallet. On mainnet you'd sign one Solana transfer to the deposit address
          NEAR Intents returns, and the {route?.label ?? 'money'} arrives in {q.quote ? fmtSeconds(q.quote.timeEstimate) : 'minutes'}. Your PAYtience
          balance here is devnet test money, so the button stays off.
        </p>
      </div>
    </Panel>
  )
}

export default function Funds() {
  const [routes, setRoutes] = useState<Route[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { fetchRoutes().then(setRoutes).catch((e) => setErr(e instanceof Error ? e.message : String(e))) }, [])

  return (
    <section className="page">
      <PageTitle>Move funds</PageTitle>
      <p className="funds-intro">
        Fund PAYtience from Base, Arbitrum, Ethereum, Tron or Bitcoin, and take your money back out to any of them. Routes and prices come
        live from <a href="https://docs.near-intents.org" target="_blank" rel="noopener noreferrer">NEAR Intents</a>, where solvers compete to fill each swap.
        Orders still settle on Solana.
      </p>
      {err && <div className="notice warn">Couldn't reach NEAR Intents: {err}</div>}
      <div className="grid-2">
        <DepositPanel routes={routes} />
        <WithdrawPanel routes={routes} />
      </div>
    </section>
  )
}
