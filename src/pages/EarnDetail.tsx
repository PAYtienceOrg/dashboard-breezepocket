import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { PublicKey, Transaction, type Keypair } from '@solana/web3.js'
import { Buffer } from 'buffer'
import PageTitle from '../components/PageTitle'
import Panel, { type PanelTabs } from '../components/Panel'
import Dropdown from '../components/Dropdown'
import { BackIcon } from '../components/Icons'
import { useDesk } from '../components/DeskProvider'
import { useWallet } from '../lib/wallet'
import { useConnection } from '../lib/connection'
import { useBalances } from '../hooks/useBalances'
import { CrossChainFund, PrivateOrder } from '../components/OrderOptions'
import { derivePrivateWallet, loadPrivateState, savePrivateState, type PrivateState } from '../lib/privacy'
import { CHAINS, SOLANA, iconFor, assetName, marketOf, marketHref, fmtPrice, fmtNum, type OptionType } from '../data/markets'
import {
  collateralOf, priceSource, productForType, productLabel, randomNonce,
  type Board, type BoardCell, type DeskExpiry, type FaucetInfo, type Product, type Quote,
} from '../lib/mm'
import { ata, buildOpenPositionTx, openedPositionPda, usdcToBase, priceToBase, baseToUsdc, fromUnits } from '../lib/program'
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

/** A quote this close to lapsing is refreshed before anyone signs against it. */
const QUOTE_MARGIN_MS = 10_000

const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  if (/User rejected|rejected the request/i.test(m)) return 'Signature request was rejected in the wallet.'
  // Program error 0x1 inside open_position is a transfer that ran short: the market maker's side or yours.
  if (/custom program error: 0x1\b/.test(m)) return `A transfer in this order ran short of funds: either the market maker can't post its side at this size right now, or your wallet can't. Try a smaller amount. (${m.split('\n')[0]})`
  if (/insufficient/i.test(m)) return `Insufficient balance: ${m}`
  return m
}

export default function EarnDetail() {
  const [params] = useSearchParams()
  const asset = params.get('asset') || 'SOL'
  const type = (params.get('type') === 'put' ? 'put' : 'call') as OptionType
  const expiryParam = Number(params.get('expiry')) || null
  if (asset === 'SOL') return <LiveMarket asset="SOL" mint={null} decimals={9} type={type} expiryParam={expiryParam} />
  return <AssetMarket asset={asset} type={type} expiryParam={expiryParam} />
}

/**
 * Any other asset trades once governance has listed its SPL mint on chain (the desk
 * reports it as tradable with a mint); a priced but unlisted one is quote-only, and
 * QuoteOnlyMarket falls back to ComingSoon when the desk does not price it at all.
 */
function AssetMarket({ asset, type, expiryParam }: { asset: string; type: OptionType; expiryParam: number | null }) {
  const { health } = useDesk()
  const desk = health?.assets?.find((a) => a.asset === asset) ?? null
  if (desk?.tradable && desk.mint) {
    return <LiveMarket key={asset} asset={asset} mint={desk.mint} decimals={desk.decimals ?? 9} type={type} expiryParam={expiryParam} />
  }
  return <QuoteOnlyMarket asset={asset} type={type} expiryParam={expiryParam} />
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
  // Every asset the backend reports, plus the one on screen until it has answered (or if it does not price it).
  const quoted = health?.assets?.map((a) => a.asset) ?? []
  const assets = quoted.includes(asset) ? quoted : [asset, ...quoted]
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

function ComingSoon({ asset, type }: { asset: string; type: OptionType }) {
  const tabs = useStrategyTabs(asset, type)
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
            <h2>{assetName(asset)} is not live on devnet yet</h2>
            <p>
              The market maker does not price {asset} yet, so there is no {type === 'call' ? 'Sell High' : 'Buy Low'} market for it. Once it
              is priced and listed on chain it uses the same market maker, expiries and settlement flow as every other asset.
            </p>
            <div className="soon-links">
              <Link className="btn-earn" to="/"><span className="ic"><BackIcon /></span>Return back to dashboard</Link>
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
  const { publicKey, connected, signTransaction, signMessage, login, wallet } = useWallet()
  // Optional sections under the amount: a private order, and funding it from another chain.
  const [showCross, setShowCross] = useState(false)
  // The private wallet: its tick box, number and address are remembered per main wallet; its key
  // only lives in memory once unlocked by a signature.
  const [priv, setPriv] = useState<PrivateState>({ on: false, index: 1, address: null })
  const [privWallet, setPrivWallet] = useState<Keypair | null>(null)
  const [privCreating, setPrivCreating] = useState(false)
  const [privErr, setPrivErr] = useState<string | null>(null)
  const mainKey = publicKey?.toBase58() ?? null
  useEffect(() => { setPrivWallet(null); setPrivErr(null); setPriv(mainKey ? loadPrivateState(mainKey) : { on: false, index: 1, address: null }) }, [mainKey])
  const updatePriv = (next: PrivateState) => { setPriv(next); if (mainKey) savePrivateState(mainKey, next) }
  const showPrivate = priv.on
  const privKey = useMemo(() => { try { return priv.address ? new PublicKey(priv.address) : null } catch { return null } }, [priv.address])
  const usePrivate = showPrivate && privKey !== null
  /** The wallet that quotes, signs and owns this order: the private one when it is in use. */
  const owner = usePrivate ? privKey : publicKey
  const ownerKey = owner?.toBase58() ?? null
  const waitingPrivate = showPrivate && privKey === null
  const balances = useBalances(usePrivate ? privKey : undefined, assetMint)
  /** Signs once to derive private wallet `n`, remembers its address, and returns its key. */
  const unlockPrivate = async (n: number): Promise<Keypair> => {
    const kp = await derivePrivateWallet(signMessage, n)
    setPrivWallet(kp)
    updatePriv({ on: true, index: n, address: kp.publicKey.toBase58() })
    return kp
  }
  const createPrivate = async (n: number) => {
    setPrivCreating(true)
    setPrivErr(null)
    try {
      await unlockPrivate(n)
    } catch (e) {
      setPrivErr(e instanceof Error ? e.message : String(e))
    } finally {
      setPrivCreating(false)
    }
  }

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
  // A quote is bound to the wallet it was asked for, so switching wallets drops it.
  useEffect(() => { lastQuote.current = null; setFlow((f) => (f.step === 'quoted' || f.step === 'quoting' ? { step: 'idle' } : f)) }, [ownerKey])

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
  // After a failed order the error stays on screen; it clears when an input changes or on Try again.
  const [hold, setHold] = useState(false)
  useEffect(() => { setHold(false) }, [strike, qty, ownerKey, product, expiryTs])
  const requestQuote = useCallback(async () => {
    if (!client || !ownerKey || waitingPrivate || !expiryTs || strike === null || qty <= 0) return
    const nonce = randomNonce()
    const fixedPrice = priceToBase(strike)
    setFlow((f) => (f.step === 'quoted' ? f : { step: 'quoting' }))
    try {
      const res = await client.rfq({ asset, product, fixedPrice, expiryTs, amount: amountBase, userPubkey: ownerKey, nonce })
      if (res.type === 'rfq_decline') { lastQuote.current = null; setFlow({ step: 'declined', reason: res.reason }); return }
      const q: Extract<Flow, { step: 'quoted' }> = { step: 'quoted', quote: res, nonce, fixedPrice, amount: amountBase, expiryTs, product }
      lastQuote.current = q
      setFlow(q)
    } catch (e) {
      setFlow({ step: 'error', message: `Quote failed: ${friendly(e)}` })
    }
  }, [client, ownerKey, waitingPrivate, expiryTs, strike, qty, product, amountBase, asset])

  useEffect(() => {
    if (busy || hold) return
    if (!connected || waitingPrivate || strike === null || qty <= 0) { setFlow({ step: 'idle' }); return }
    const id = setTimeout(requestQuote, 450)
    return () => clearTimeout(id)
  }, [connected, waitingPrivate, strike, qty, requestQuote, busy, hold])

  // Whether the quoting market maker can post its side of this order right now. Without this check an
  // order it can't fill only fails at co-signing, with a bare "custom program error: 0x1".
  const [mmShort, setMmShort] = useState<string | null>(null)
  const quotedFor = flow.step === 'quoted' ? `${flow.quote.mm_pubkey}:${flow.amount}:${flow.fixedPrice}:${flow.product}:${flow.quote.yield_amount}` : null
  useEffect(() => {
    if (!quotedFor || !health || flow.step !== 'quoted') { setMmShort(null); return }
    const q = flow
    let cancelled = false
    const tokenBal = (mint: PublicKey, owner: PublicKey) =>
      connection.getTokenAccountBalance(ata(mint, owner), 'confirmed').then((t) => BigInt(t.value.amount)).catch(() => 0n)
    ;(async () => {
      const mm = new PublicKey(q.quote.mm_pubkey)
      const usdcMint = new PublicKey(health.usdc_mint)
      const unit = 10n ** BigInt(decimals)
      const rent = 6_000_000n // lamports: the position account, its vault, your USDC account and the fee
      const [lamports, usdc] = await Promise.all([connection.getBalance(mm, 'confirmed').then(BigInt), tokenBal(usdcMint, mm)])
      const yieldBase = BigInt(q.quote.yield_amount)
      let short: string | null = null
      if (q.product === 'buy_sol') {
        // The market maker delivers the asset if the price falls: amount / price of it.
        const need = (q.amount * unit) / q.fixedPrice
        const have = assetMint ? await tokenBal(assetMint, mm) : lamports - rent
        if (have < need) {
          const max = have > 0n ? (Number(have) / Number(unit)) * (Number(q.fixedPrice) / 1e6) : 0
          short = `The market maker can't take this size right now: it holds ${fmtNum(Math.max(0, Number(have)) / Number(unit), 4)} ${asset} and this order needs ${fmtNum(Number(need) / Number(unit), 4)}. Try ${fmtNum(Math.floor(max), 0)} USDC or less.`
        }
      } else {
        // The market maker pays amount × price in USDC if the price rises, plus the yield now.
        const need = (q.amount * q.fixedPrice) / unit + yieldBase
        if (usdc < need) short = `The market maker can't take this size right now: it holds ${fmtNum(Number(usdc) / 1e6, 2)} USDC and this order needs ${fmtNum(Number(need) / 1e6, 2)}. Try a smaller amount.`
        else if (lamports < rent) short = "The market maker can't take an order right now: it is out of devnet SOL for the account fees."
      }
      if (!short && usdc < yieldBase) short = "The market maker can't pay this order's yield right now: it is short of USDC."
      if (!cancelled) setMmShort(short)
    })().catch(() => { if (!cancelled) setMmShort(null) /* unknown: let the order through */ })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotedFor, health?.usdc_mint, assetMint, decimals, connection])

  useEffect(() => {
    // Refresh 10 s before a quote lapses, so the one on screen always has time left for signing.
    if (flow.step === 'quoted' && now > flow.quote.valid_until - QUOTE_MARGIN_MS && document.visibilityState === 'visible') requestQuote()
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
    if (!connected || !publicKey || !owner) { login(); return }
    if (!client || !health || waitingPrivate) return
    if (flow.step !== 'quoted') return
    let q = flow
    try {
      setFlow({ step: 'signing' })
      // A private order is signed by its one-time wallet. After a refresh its key is locked, so the main
      // wallet signs the unlock message first; the address must match the remembered one. Approving that
      // in the wallet can outlast the ~30 s quote, which the market maker then refuses as expired, so a
      // quote with little time left is replaced before the order is signed.
      let kp: Keypair | null = null
      if (usePrivate) {
        kp = privWallet && privWallet.publicKey.equals(owner) ? privWallet : null
        if (!kp) {
          kp = await derivePrivateWallet(signMessage, priv.index)
          if (!kp.publicKey.equals(owner)) throw new Error(`This main wallet unlocks a different private wallet #${priv.index}. Untick Private order and tick it again.`)
          setPrivWallet(kp)
        }
        if (Date.now() > q.quote.valid_until - QUOTE_MARGIN_MS) {
          const nonce = randomNonce()
          const res = await client.rfq({ asset, product: q.product, fixedPrice: q.fixedPrice, expiryTs: q.expiryTs, amount: q.amount, userPubkey: owner.toBase58(), nonce })
          if (res.type === 'rfq_decline') { lastQuote.current = null; setFlow({ step: 'declined', reason: res.reason }); return }
          q = { ...q, quote: res, nonce }
          lastQuote.current = q
        }
      }
      const mm = new PublicKey(q.quote.mm_pubkey)
      const tx = await buildOpenPositionTx(connection, {
        user: owner, mm, usdcMint: new PublicKey(health.usdc_mint), assetMint, product: q.product,
        fixedPrice: q.fixedPrice, expiryTs: q.expiryTs, amount: q.amount, yieldAmount: BigInt(q.quote.yield_amount), nonce: q.nonce,
      })
      let signed: Transaction
      if (kp) { tx.partialSign(kp); signed = tx } else signed = await signTransaction(tx)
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
      const position = openedPositionPda({ user: owner, mm, assetMint, fixedPrice: q.fixedPrice, expiryTs: q.expiryTs, nonce: q.nonce }).toBase58()
      setFlow({ step: 'done', signature, position })
      balances.refresh()
    } catch (e) {
      setHold(true)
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

  const reset = () => { setHold(false); setFlow({ step: 'idle' }); lastQuote.current = null; setStrike(null) }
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

          <div className="ed-options">
            <label className="ed-check">
              <input type="checkbox" checked={showPrivate} onChange={(e) => updatePriv({ ...priv, on: e.target.checked })} />
              <span><b>Private order</b><small>One-time wallet · NEAR Confidential Intents</small></span>
            </label>
            {showPrivate && (
              <>
                <PrivateOrder
                  connected={connected} login={login} client={client} onFunded={balances.refresh}
                  address={priv.address} unlocked={privWallet !== null && privWallet.publicKey.toBase58() === priv.address} index={priv.index} creating={privCreating}
                  onCreate={() => createPrivate(priv.index)} onFresh={() => createPrivate(priv.index + 1)}
                  product={product} isSol={isSol} qty={qty}
                />
                {privErr && <div className="notice warn">{privErr}</div>}
              </>
            )}
            {/* With Private order ticked, funding (from your wallet or another chain) lives in its section.
                Only Buy Low (USDC) can be funded from another chain; Sell High locks the asset itself. */}
            {!showPrivate && product === 'buy_sol' && (
              <>
                <label className="ed-check">
                  <input type="checkbox" checked={showCross} onChange={(e) => setShowCross(e.target.checked)} />
                  <span><b>Fund from another chain</b><small>Base, Arbitrum, Ethereum, Tron or Bitcoin · NEAR Intents</small></span>
                </label>
                {showCross && (
                  <CrossChainFund
                    connected={connected} login={login} client={client} onFunded={balances.refresh}
                    product={product} isSol={isSol} qty={qty} recipient={owner} isPrivate={false}
                  />
                )}
              </>
            )}
          </div>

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
          {mmShort && flow.step === 'quoted' && <div className="notice warn">{mmShort}</div>}

          <div className="ed-cta">
            {flow.step === 'done' ? (
              <Link className="btn btn-primary" to={usePrivate ? `/dashboard?as=${ownerKey}` : '/dashboard'}>View position in dashboard</Link>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || status !== 'online' || strike === null || qty <= 0 || (connected && (flow.step !== 'quoted' || insufficient || mmShort !== null))}
                onClick={submit}
              >
                {status !== 'online' ? 'Market makers offline'
                  : strike === null ? 'Select price'
                  : !connected ? 'Log in to continue'
                  : insufficient ? 'Insufficient balance'
                  : flow.step === 'quoted' && mmShort ? "Market maker can't fill this size"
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

/* ---------------------------------------------------------------------------------------- */

/**
 * A market the desk prices but governance has not listed on chain yet. Same strike
 * ladder and payoff preview as a live market, but read-only: there is no RFQ and no
 * transaction, because the desk declines to trade an unlisted asset.
 */
function QuoteOnlyMarket({ asset, type, expiryParam }: { asset: string; type: OptionType; expiryParam: number | null }) {
  const navigate = useNavigate()
  const tabs = useStrategyTabs(asset, type)
  const product = productForType(type)
  const { client, health, status } = useDesk()
  const desk = health?.assets?.find((a) => a.asset === asset) ?? null
  const quoted = desk !== null

  const [expiries, setExpiries] = useState<DeskExpiry[]>([])
  const [board, setBoard] = useState<Board | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [strike, setStrike] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (!client || !quoted) return
    let cancelled = false
    const load = async () => {
      try {
        const [ex, bd] = await Promise.all([client.expiries(asset), client.board({ asset, product, maxDays: 90 })])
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
  }, [client, quoted, asset, product])

  const expiryTs = expiryParam && expiries.some((e) => e.expiry_ts === expiryParam) ? expiryParam : expiries[0]?.expiry_ts ?? null
  useEffect(() => { setStrike(null) }, [product, expiryTs, asset])
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  const cells: BoardCell[] = useMemo(() => {
    const row = board?.expiries.find((r) => r.expiry_ts === expiryTs)
    // Nearest to spot first. Sorting by APR gives the same order on clean data but
    // scrambles the prices when a wing quote is noisy.
    const idx = board?.index_price ?? 0
    return row ? [...row.quotes].sort((a, b) => Math.abs(a.fixed_price - idx) - Math.abs(b.fixed_price - idx)) : []
  }, [board, expiryTs])

  // Once the desk has answered, an asset it does not price is simply not live yet.
  if (status !== 'connecting' && !quoted) return <ComingSoon asset={asset} type={type} />

  const cell = cells.find((c) => c.fixed_price === strike) ?? null
  const under = desk?.underlying ?? asset
  const source = priceSource(desk?.venue ?? '', under)
  const spot = desk?.spot ?? board?.index_price ?? null
  const collateral = type === 'call' ? asset : 'USDC'
  // The board prices a fixed size: 1 unit of the asset (9 decimals) for calls, 100 USDC for puts.
  const size = board ? (product === 'sell_sol' ? Number(board.amount) / 1e9 : Number(board.amount) / 1e6) : product === 'sell_sol' ? 1 : 100
  // Paid in USDC (6 decimals) for both strategies.
  const premium = cell ? Number(cell.yield_amount) / 1e6 : null
  const label = expiryTs ? expiryShort(expiryTs) : '…'

  return (
    <section className="page">
      <PageTitle>Get paid while you wait</PageTitle>
      <Panel label="Strategy" tabs={tabs}>
        <div className="ed-head">
          <HeaderChips asset={asset} type={type} />
          <SpotPrice asset={asset} spot={spot} />
          <div className="ed-head-group">
            <span className="tag-quote" title="Live indicative quote; not listed on the devnet program yet">QUOTE</span>
          </div>
        </div>

        <div className="ed-body">
          {status === 'offline' && <div className="notice warn">Market makers unreachable, so there are no live quotes right now.</div>}
          {loadErr && status === 'online' && <div className="notice warn">Market maker error: {loadErr}</div>}
          <div className="notice">
            <b>Quote only.</b> Live prices from {source}
            {desk?.atm_vol ? (desk.synthetic ? `, flat synthetic vol ${(desk.atm_vol * 100).toFixed(0)}%` : `, ~30-day implied vol ${(desk.atm_vol * 100).toFixed(1)}%`) : ''}. {asset} is not listed on the devnet program yet, so a position
            cannot be opened.
          </div>

          <div className="ed-prompt">
            <span>
              Prices at which you could {type === 'call' ? 'sell' : 'buy'} {asset} on{' '}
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
                <button type="button" className="strike-btn" aria-pressed={strike === c.fixed_price} onClick={() => setStrike(c.fixed_price)} title={c.instrument ?? sourceLabel(c.price_source)}>
                  <strong>{fmtPrice(c.fixed_price)}</strong>
                  <span className="strike-apr">APR {c.apr_pct.toFixed(2)}%</span>
                </button>
              </li>
            ))}
            {!cells.length && status !== 'offline' && <li className="strikes-empty">Loading live strikes…</li>}
          </ul>

          <div className="payoff">
            <div className="payoff-bar"><span>Now</span></div>
            <div className="payoff-now">
              <div className="payoff-apr">
                <span><span className="big">{cell ? `${cell.apr_pct.toFixed(2)}%` : '--'}</span> APR</span>
                <span>
                  {premium !== null
                    ? `${fmtNum(premium)} USDC upfront on ${fmtNum(size, 0)} ${collateral} · indicative`
                    : 'Select a price to see the premium'}
                </span>
                {cell && <small className="quote-meta">{cell.instrument ?? sourceLabel(cell.price_source)} · implied vol {(cell.implied_vol * 100).toFixed(1)}%{board ? ` · protocol fee ${cell.fee_pct ?? board.fee_pct}%` : ''}</small>}
              </div>
            </div>
            <div className="payoff-bar"><span>On {label}</span></div>
            <div className="payoff-out">
              {product === 'sell_sol' ? (
                <>
                  <div>
                    <small>If {under} <b>BELOW</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor(asset)} alt="" />Get {fmtNum(size, 0)} {asset} back</strong>
                  </div>
                  <div>
                    <small>If {under} <b>ABOVE</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor('USDC')} alt="" />Receive {strike ? fmtNum(size * strike) : '--'} USDC</strong>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <small>If {under} <b>ABOVE</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor('USDC')} alt="" />Get {fmtNum(size)} USDC back</strong>
                  </div>
                  <div>
                    <small>If {under} <b>BELOW</b> {strike ? fmtPrice(strike) : '--'}</small>
                    <strong><img src={iconFor(asset)} alt="" />Receive {strike ? fmtNum(size / strike, 4) : '--'} {asset}</strong>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="ed-cta">
            <button type="button" className="btn btn-primary" disabled title={`${asset} is not listed on the devnet program yet`}>
              Quote only · not tradable on devnet
            </button>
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
