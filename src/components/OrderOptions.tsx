/**
 * The two optional sections under the Earn order form, each behind its own tick box:
 * a private order (a one-time wallet, see lib/privacy.ts) and funding the order from another
 * chain through NEAR Intents (lib/intents.ts).
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from '@solana/spl-token'
import Dropdown from './Dropdown'
import { shortAddr } from './WalletButton'
import { fmtNum } from '../data/markets'
import { explorerAddr, explorerTx } from '../lib/config'
import { useWallet } from '../lib/wallet'
import { useConnection } from '../lib/connection'
import { useBalances } from '../hooks/useBalances'
import { ata, fetchConfig } from '../lib/program'
import type { DeskClient, Product } from '../lib/mm'
import {
  SOLANA_SOL, SOLANA_USDC, dryQuote, fetchRoutes, fmtSeconds, intentsAccountOf, quoteCost, slippageFor, toBase,
  type DryQuote, type QuoteRequest, type Route,
} from '../lib/intents'

/**
 * Logged out, quotes are priced to this address (the PAYtience program's own id), so anyone can
 * see live routes. A dry quote moves nothing, so it only has to be a valid Solana address.
 */
const SAMPLE_WALLET = new PublicKey('BeytdpJYSGP1oFRxEiBLkSRGuW6HW3Pk9dqSZCuSteQ9')

const ICONS: Record<string, string> = { USDC: '/icons/usdc.svg', USDT: '/icons/usdt.svg', BTC: '/icons/wbtc.svg', ETH: '/icons/weth.svg', SOL: '/icons/sol.svg' }

/**
 * A live dry quote for `req`, refetched half a second after the inputs settle. A quote is only
 * returned for the request it answered, so changing the asset never shows the old numbers under
 * the new label.
 */
function useDryQuote(req: QuoteRequest | null) {
  const [state, setState] = useState<{ for: string | null; quote: DryQuote | null; error: string | null; loading: boolean }>({ for: null, quote: null, error: null, loading: false })
  const key = req ? JSON.stringify(req) : null
  useEffect(() => {
    if (!key) return
    const ctl = new AbortController()
    const id = setTimeout(() => {
      setState((s) => ({ ...s, loading: true }))
      dryQuote(JSON.parse(key) as QuoteRequest, ctl.signal)
        .then((quote) => setState({ for: key, quote, error: null, loading: false }))
        .catch((e) => { if (!ctl.signal.aborted) setState({ for: key, quote: null, error: e instanceof Error ? e.message : String(e), loading: false }) })
    }, 500)
    return () => { clearTimeout(id); ctl.abort() }
  }, [key])
  if (!key) return { quote: null, error: null, loading: false }
  return state.for === key ? { quote: state.quote, error: state.error, loading: state.loading } : { quote: null, error: null, loading: true }
}

type Shared = {
  connected: boolean
  login: () => void
  client: DeskClient | null
  /** Called after a stand-in deposit, so the order form can re-read balances. */
  onFunded: () => void
}

/** The Solana asset an order locks: USDC for Buy Low, SOL for Sell High on SOL. Other listed assets aren't on NEAR Intents. */
const orderLeg = (product: Product, isSol: boolean) =>
  product === 'buy_sol' ? { symbol: 'USDC', assetId: SOLANA_USDC, decimals: 6 } : isSol ? { symbol: 'SOL', assetId: SOLANA_SOL, decimals: 9 } : null

type OrderSize = { product: Product; isSol: boolean; qty: number }

export function PrivateOrder({ connected, login, client, onFunded, address, unlocked, index, creating, onCreate, onFresh, product, isSol, qty }: Shared & OrderSize & {
  /** The private wallet's address, remembered across refreshes; null until one is created. */
  address: string | null
  /** Its key is in memory. After a refresh it is locked until the next order is signed. */
  unlocked: boolean
  index: number
  creating: boolean
  onCreate: () => void
  onFresh: () => void
}) {
  const [picked, setPicked] = useState<'wallet' | 'chain'>('wallet')
  // Sell High locks the asset itself, so it can only come from your own wallet; only Buy Low (USDC) can be funded from another chain.
  const chainAllowed = product === 'buy_sol'
  const source = chainAllowed ? picked : 'wallet'
  const recipient = useMemo(() => { try { return address ? new PublicKey(address) : null } catch { return null } }, [address])

  return (
    <div className="ed-option-body">
      <p className="funds-note">
        This order is placed from a one-time wallet with no on-chain link to your main wallet. On mainnet the wallet is funded through
        NEAR Confidential Intents (<code>confidentiality: "basic"</code>), so nobody can match the deposit to where the money came from, and
        settled funds leave the same way. The order's price and size stay public on Solana; who placed it doesn't.
      </p>
      {!connected ? (
        <button type="button" className="btn" onClick={login}>Log in to create a private wallet</button>
      ) : !address || !recipient ? (
        <div className="funds-actions">
          <button type="button" className="btn btn-primary" disabled={creating} onClick={onCreate}>
            {creating ? 'Waiting for your signature…' : `Create private wallet #${index}`}
          </button>
          <small className="funds-muted">You sign one message. Nothing is sent and nothing is stored.</small>
        </div>
      ) : (
        <>
          <dl className="funds-quote">
            <div><dt>Private wallet #{index}</dt><dd><a href={explorerAddr(address)} target="_blank" rel="noopener noreferrer">{shortAddr(address)}</a></dd></div>
            <div><dt>Its positions</dt><dd><Link to={`/dashboard?as=${address}`}>View on Dashboard</Link></dd></div>
            <div><dt>Key</dt><dd>{unlocked ? 'Unlocked for this visit' : <>Locked <small>you sign once when you place an order</small></>}</dd></div>
          </dl>
          <div className="funds-actions">
            <button type="button" className="link-btn" onClick={onFresh}>Use a fresh wallet</button>
          </div>

          <div className="ed-fund-head">
            <span className="funds-label">{chainAllowed ? 'Fund it from' : 'Fund it from your wallet'}</span>
            {chainAllowed && (
              <div className="ed-seg" role="tablist" aria-label="Fund the private wallet from">
                <button type="button" role="tab" aria-selected={source === 'wallet'} className={source === 'wallet' ? 'is-active' : ''} onClick={() => setPicked('wallet')}>Your wallet</button>
                <button type="button" role="tab" aria-selected={source === 'chain'} className={source === 'chain' ? 'is-active' : ''} onClick={() => setPicked('chain')}>Another chain</button>
              </div>
            )}
          </div>
          {source === 'wallet' ? (
            <FromWallet product={product} isSol={isSol} qty={qty} recipient={recipient} onFunded={onFunded} />
          ) : (
            <CrossChainFund connected={connected} login={login} client={client} onFunded={onFunded} product={product} isSol={isSol} qty={qty} recipient={recipient} isPrivate embedded />
          )}
        </>
      )}
    </div>
  )
}

/**
 * Moves the order's asset from the visitor's main wallet into the private wallet. On mainnet this is
 * a NEAR Intents swap from Solana to Solana sent with `confidentiality: "basic"`, which breaks the
 * link; the live quote shows what that costs. Devnet has no Confidential Intents, so the button
 * makes a plain transfer, and the link between the two wallets is visible on the explorer.
 */
function FromWallet({ product, isSol, qty, recipient, onFunded }: OrderSize & { recipient: PublicKey; onFunded: () => void }) {
  const { publicKey, sendTransaction } = useWallet()
  const { connection } = useConnection()
  const main = useBalances()
  const leg = useMemo(() => orderLeg(product, isSol), [product, isSol])
  const [amount, setAmount] = useState('')
  const [msg, setMsg] = useState<{ text: string; ok: boolean; sig?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // Starts at the order size; editing it here takes over until the order size changes.
  const [sizeSeen, setSizeSeen] = useState<number | null>(null)
  if (qty !== sizeSeen) { setSizeSeen(qty); setAmount(qty > 0 ? String(qty) : '') }

  const base = leg ? toBase(amount, leg.decimals) : null
  const held = leg?.symbol === 'USDC' ? main.usdc : leg?.symbol === 'SOL' ? main.sol : null
  const req = useMemo<QuoteRequest | null>(() => {
    if (!leg || !base || !publicKey) return null
    return { swapType: 'EXACT_OUTPUT', slippageTolerance: slippageFor(leg.symbol, leg.symbol), originAsset: leg.assetId, destinationAsset: leg.assetId, amount: base, recipient: recipient.toBase58(), refundTo: publicKey.toBase58(), refundType: 'ORIGIN_CHAIN' }
  }, [leg, base, publicKey, recipient])
  const { quote } = useDryQuote(req)

  if (!leg) return <p className="funds-note">Funding from your wallet covers USDC (Buy Low) and SOL (Sell High on SOL).</p>

  const send = async () => {
    if (!publicKey || !base) return
    setBusy(true)
    setMsg({ text: `Sending ${amount} ${leg.symbol} to your private wallet…`, ok: false })
    try {
      const tx = new Transaction()
      if (leg.symbol === 'USDC') {
        const { usdcMint } = await fetchConfig(connection)
        const to = ata(usdcMint, recipient)
        tx.add(
          createAssociatedTokenAccountIdempotentInstruction(publicKey, to, recipient, usdcMint),
          createTransferInstruction(ata(usdcMint, publicKey), to, publicKey, BigInt(base)),
        )
      } else {
        tx.add(SystemProgram.transfer({ fromPubkey: publicKey, toPubkey: recipient, lamports: BigInt(base) }))
      }
      tx.feePayer = publicKey
      const bh = await connection.getLatestBlockhash('confirmed')
      tx.recentBlockhash = bh.blockhash
      const sig = await sendTransaction(tx, connection)
      const conf = await connection.confirmTransaction({ signature: sig, ...bh }, 'confirmed')
      if (conf.value.err) throw new Error(`Transfer failed on chain: ${JSON.stringify(conf.value.err)}`)
      setMsg({ text: `Sent ${amount} ${leg.symbol} to your private wallet.`, ok: true, sig })
      main.refresh()
      setTimeout(onFunded, 1500)
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      setMsg({ text: /insufficient|0x1\b|no record of a prior credit/i.test(text) ? `Your wallet doesn't have enough ${leg.symbol}, or enough SOL for the network fee. ${text}` : text, ok: false })
    } finally {
      setBusy(false)
    }
  }
  const short = held !== null && base !== null && Number(amount) > held
  // Your wallet pays the network fee, and the first USDC send also opens the private wallet's USDC account (~0.002 SOL).
  const feeSol = leg.symbol === 'USDC' ? 0.0025 : 0.00001
  const solAfter = main.sol === null ? null : main.sol - (leg.symbol === 'SOL' ? Number(amount) || 0 : 0)
  const noFeeSol = !short && solAfter !== null && solAfter < feeSol

  return (
    <div className="ed-fund-body">
      <div className="funds-field">
        <label htmlFor="fund-from-wallet">Amount</label>
        <div className="ed-fund-amount">
          <input id="fund-from-wallet" inputMode="decimal" autoComplete="off" value={amount} disabled={busy} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
          <span>{leg.symbol}</span>
        </div>
      </div>
      <dl className="funds-quote">
        <div><dt>In your wallet</dt><dd>{held !== null ? `${fmtNum(held, leg.decimals > 6 ? 4 : 2)} ${leg.symbol}` : '—'} <small>{publicKey ? shortAddr(publicKey.toBase58()) : ''}</small></dd></div>
        <div className="funds-quote-main"><dt>Arrives in private wallet</dt><dd>{base ? `${amount} ${leg.symbol}` : '—'}</dd></div>
        {quote && <div><dt>On mainnet via NEAR Intents</dt><dd>≈ ${fmtNum(quoteCost(quote).usd)} cost <small>{fmtSeconds(quote.timeEstimate)}, unlinkable</small></dd></div>}
      </dl>
      <div className="funds-actions">
        <button type="button" className="btn btn-primary" disabled={busy || !base || !publicKey || short || noFeeSol} onClick={send}>
          {busy ? 'Sending…' : short ? `Not enough ${leg.symbol} in your wallet` : noFeeSol ? 'Needs devnet SOL for the fee' : `Send ${amount || 0} ${leg.symbol} to private wallet`}
        </button>
      </div>
      {noFeeSol && (
        <div className="notice warn">
          Your wallet pays the network fee{leg.symbol === 'USDC' ? ', and the first send opens the private wallet\'s USDC account' : ''}: about {feeSol} SOL.
          Get devnet SOL for {publicKey ? shortAddr(publicKey.toBase58()) : 'your wallet'} at <a href="https://faucet.solana.com" target="_blank" rel="noopener noreferrer">faucet.solana.com</a>,
          or fund the private wallet from <b>Another chain</b> instead.
        </div>
      )}
      {msg && (
        <div className={`notice ${msg.ok ? 'ok' : 'warn'}`}>
          {msg.text} {msg.sig && <a href={explorerTx(msg.sig)} target="_blank" rel="noopener noreferrer">View transfer</a>}
        </div>
      )}
      <p className="funds-note">
        On mainnet this goes through NEAR Confidential Intents (USDC or SOL on Solana in, the same out, <code>confidentiality: "basic"</code>), so
        nobody can tell the money came from your wallet. Devnet has no Confidential Intents, so here it's a plain transfer: it works for the
        demo, but the link between your two wallets shows on the explorer.
      </p>
    </div>
  )
}

export function CrossChainFund({ connected, login, client, onFunded, product, isSol, qty, recipient, isPrivate, embedded = false }: Shared & {
  product: Product
  isSol: boolean
  /** The order size in the form, which is what has to arrive on Solana. */
  qty: number
  recipient: PublicKey | null
  isPrivate: boolean
  /** Shown inside the private section rather than as its own box. */
  embedded?: boolean
}) {
  const [routes, setRoutes] = useState<Route[]>([])
  const [routesErr, setRoutesErr] = useState<string | null>(null)
  const [routeId, setRouteId] = useState('')
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { fetchRoutes().then(setRoutes).catch((e) => setRoutesErr(e instanceof Error ? e.message : String(e))) }, [])

  // Buy Low locks USDC and Sell High on SOL locks SOL. Other listed assets aren't on NEAR Intents.
  const leg = useMemo(() => orderLeg(product, isSol), [product, isSol])
  const box = embedded ? 'ed-fund-body' : 'ed-option-body'
  const route = routes.find((r) => r.assetId === routeId) ?? routes[0] ?? null
  const target = recipient ?? (connected ? null : SAMPLE_WALLET)
  const req = useMemo<QuoteRequest | null>(() => {
    const amount = leg ? toBase(String(qty), leg.decimals) : null
    if (!leg || !route || !amount || !target) return null
    // Ask for exactly the order size to arrive. Refunds go to the NEAR Intents account this Solana key controls.
    return { swapType: 'EXACT_OUTPUT', slippageTolerance: slippageFor(route.symbol, leg.symbol), originAsset: route.assetId, destinationAsset: leg.assetId, amount, recipient: target.toBase58(), refundTo: intentsAccountOf(target), refundType: 'INTENTS' }
  }, [leg, route, qty, target])
  const { quote, error, loading } = useDryQuote(req)

  const deposit = async () => {
    if (!client || !recipient) return
    setBusy(true)
    setMsg({ text: 'Minting test funds on devnet…', ok: false })
    try {
      const r = await client.faucet(recipient.toBase58())
      setMsg({ text: `Done: ${fmtNum(r.usdc_amount, 0)} test USDC${r.sol_airdrop_signature ? ' and devnet SOL' : ''} arrived in your ${isPrivate ? 'private ' : ''}wallet.`, ok: true })
      setTimeout(onFunded, 2500)
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), ok: false })
    } finally {
      setBusy(false)
    }
  }

  if (!leg) return <div className={box}><p className="funds-note">Funding from another chain covers USDC (Buy Low) and SOL (Sell High on SOL). This asset isn't on NEAR Intents.</p></div>
  const fee = quote?.withdrawFee ? Number(quote.withdrawFee) / 10 ** leg.decimals : null
  const cost = quote ? quoteCost(quote) : null
  const buffer = cost && route && cost.buffer > 0n ? Number(cost.buffer) / 10 ** route.decimals : null

  return (
    <div className={box}>
      <div className="funds-field">
        <span className="funds-label">Pay with</span>
        {route ? (
          <Dropdown label="Asset to send" options={routes.map((r) => ({ id: r.assetId, label: r.label, icon: ICONS[r.symbol] }))} value={route.assetId} onChange={setRouteId} />
        ) : <span className="funds-muted">{routesErr ? `Couldn't reach NEAR Intents: ${routesErr}` : 'Loading NEAR Intents routes…'}</span>}
      </div>
      {error ? (
        <div className="notice warn">NEAR Intents: {error}</div>
      ) : !target ? (
        <div className="funds-quote is-empty">{connected ? 'Create your private wallet above first; the money goes there.' : 'Log in to see what to send for this order.'}</div>
      ) : !quote ? (
        <div className="funds-quote is-empty">{qty > 0 ? 'Asking NEAR Intents solvers…' : 'Enter an amount above to see what to send.'}</div>
      ) : (
        <dl className={`funds-quote ${loading ? 'is-stale' : ''}`} aria-live="polite">
          <div className="funds-quote-main"><dt>You send on {route?.chain}</dt><dd>{quote.amountInFormatted} {route?.symbol} <small>${fmtNum(parseFloat(quote.amountInUsd))}</small></dd></div>
          <div><dt>Arrives on Solana</dt><dd>{quote.amountOutFormatted} {leg.symbol} <small>{!connected ? 'in your wallet, once you log in' : isPrivate ? 'in your private wallet' : 'in your wallet'}</small></dd></div>
          {cost && <div><dt>Cost</dt><dd>≈ ${fmtNum(cost.usd)} <small>{cost.pct.toFixed(2)}%{fee !== null ? `, incl. ${fmtNum(fee, leg.decimals > 6 ? 6 : 2)} ${leg.symbol} Solana delivery fee` : ''}</small></dd></div>}
          {buffer !== null && <div><dt>Price buffer</dt><dd>{fmtNum(buffer, route!.decimals > 6 ? 6 : 2)} {route!.symbol} <small>in the amount sent, refunded if unused</small></dd></div>}
          <div><dt>Arrives in</dt><dd>{fmtSeconds(quote.timeEstimate)}</dd></div>
        </dl>
      )}
      <div className="funds-actions">
        {connected ? (
          <button type="button" className="btn btn-primary" disabled={busy || !client || !recipient} onClick={deposit}>
            {busy ? 'Depositing…' : 'Deposit (devnet stand-in)'}
          </button>
        ) : (
          <button type="button" className="btn" onClick={login}>Log in to deposit</button>
        )}
      </div>
      {msg && <div className={`notice ${msg.ok ? 'ok' : ''}`}>{msg.text}</div>}
      <p className="funds-note">
        Prices, fees and times are live from NEAR Intents on mainnet: the route a mainnet user would really take, delivering to Solana mainnet.
        Only the deposit is stood in: PAYtience runs on Solana devnet, where NEAR Intents doesn't exist, so the button mints test USDC and devnet SOL
        from the faucet instead. On mainnet the same quote with <code>dry: false</code> returns the one-time {route?.chain ?? ''} address
        to send to. If the swap can't complete, the money is refunded to the NEAR Intents account your Solana key controls.
      </p>
    </div>
  )
}
