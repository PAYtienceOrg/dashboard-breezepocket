/**
 * Send coins out of the wallet: fill in, check, done. What may be sent and how it goes out is in
 * lib/send.ts; this is only what people see of it. A wallet made at login asks nothing more, so the
 * second step is the one place where they see everything before the money leaves.
 */
import { useEffect, useReducer, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Connection, PublicKey } from '@solana/web3.js'
import Dropdown from '../components/Dropdown'
import PageTitle from '../components/PageTitle'
import Panel from '../components/Panel'
import { iconFor } from '../data/markets'
import { explorerTx } from '../lib/config'
import { useConnection } from '../lib/connection'
import { fetchConfig, fetchListedAssets } from '../lib/program'
import { allOf, amountText, follow, prepare, prettyAmount, prettySol, readCoins, Refusal, send, type Coin, type Outcome, type Plan, type Sent } from '../lib/send'
import { useWallet } from '../lib/wallet'

export default function Send() {
  const { ready, connecting, publicKey, needsWallet, login } = useWallet()
  return (
    <section className="page">
      <PageTitle>Send</PageTitle>
      {publicKey ? (
        <FromWallet key={publicKey.toBase58()} owner={publicKey} />
      ) : (
        <Panel title="Send coins from your wallet">
          <Empty text={!ready ? 'Loading…' : connecting ? 'Setting up your wallet…' : needsWallet ? "Your wallet isn't connected in this browser." : 'Log in to send coins from your wallet.'}>
            {ready && !connecting && <button type="button" className="btn" onClick={login}>{needsWallet ? 'Reconnect wallet' : 'Log in'}</button>}
          </Empty>
        </Panel>
      )}
    </section>
  )
}

const Empty = ({ text, children }: { text: string; children?: ReactNode }) => (
  <div className="empty send-empty">
    <p role="status">{text}</p>
    {children}
  </div>
)

/** What the chain lists, and what of it is in this wallet. */
async function coinsOf(connection: Connection, owner: PublicKey) {
  const [{ usdcMint }, listed] = await Promise.all([fetchConfig(connection), fetchListedAssets(connection)])
  const assets = [...listed].sort((a, b) => a.symbol.localeCompare(b.symbol))
  return readCoins(connection, owner, [{ mint: usdcMint, symbol: 'USDC' }, ...assets])
}

type Step =
  | { at: 'form' }
  | { at: 'check' | 'signing'; plan: Plan }
  /** Without an outcome it is still on its way. */
  | { at: 'sent'; plan: Plan; sent: Sent; outcome: Outcome | null }

function FromWallet({ owner }: { owner: PublicKey }) {
  const { connection } = useConnection()
  const { signTransaction, wallet } = useWallet()
  const [coins, setCoins] = useState<Coin[] | null>(null)
  const [down, setDown] = useState(false)
  const [symbol, setSymbol] = useState('')
  const [amount, setAmount] = useState('')
  const [to, setTo] = useState('')
  const [step, setStep] = useState<Step>({ at: 'form' })
  const [no, setNo] = useState<Refusal | null>(null)
  const [busy, setBusy] = useState(false)
  /** One press sends once, however fast somebody clicks. */
  const signing = useRef(false)

  const [visit, look] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let left = false
    coinsOf(connection, owner).then(
      (found) => { if (!left) { setCoins(found); setDown(false) } },
      () => { if (!left) setDown(true) },
    )
    return () => { left = true }
  }, [connection, owner, visit])

  const coin = coins?.find((c) => c.symbol === symbol) ?? coins?.[0]

  const check = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !coin) return
    setBusy(true)
    setNo(null)
    try {
      setStep({ at: 'check', plan: await prepare(connection, { owner, coin, amount, to }) })
    } catch (error) {
      setNo(error instanceof Refusal ? error : new Refusal('coin', "We can't reach the Solana network right now. Try again in a moment."))
    } finally {
      setBusy(false)
    }
  }

  const watch = async (plan: Plan, sent: Sent) => {
    setStep({ at: 'sent', plan, sent, outcome: null })
    setStep({ at: 'sent', plan, sent, outcome: await follow(connection, sent) })
    look()
  }

  const go = async (plan: Plan) => {
    if (signing.current) return
    signing.current = true
    setNo(null)
    setStep({ at: 'signing', plan })
    try {
      const sent = await send(connection, plan, signTransaction)
      void watch(plan, sent)
    } catch (error) {
      setNo(error instanceof Refusal ? error : new Refusal('coin', "It wasn't signed, so nothing was sent. You can try again."))
      setStep({ at: 'check', plan })
    } finally {
      signing.current = false
    }
  }

  /** Back to the form. After a transfer that arrived, an empty one. */
  const again = (arrived = false) => {
    if (arrived) { setAmount(''); setTo('') }
    setNo(null)
    setStep({ at: 'form' })
  }

  if (step.at === 'sent') {
    return (
      <Panel title="Your transfer">
        <div className="send">
          <Result plan={step.plan} outcome={step.outcome} />
          <a className="link-u" href={explorerTx(step.sent.signature)} target="_blank" rel="noopener noreferrer">See it on Solana Explorer</a>
          {step.outcome === 'unknown' ? <button type="button" className="btn btn-primary" onClick={() => void watch(step.plan, step.sent)}>Check again</button>
            : step.outcome === 'arrived' ? <button type="button" className="btn" onClick={() => again(true)}>Send something else</button>
            : step.outcome && <button type="button" className="btn" onClick={() => again()}>Try again</button>}
        </div>
      </Panel>
    )
  }

  if (step.at !== 'form') {
    return (
      <Panel title="Check before you send">
        <Check plan={step.plan} no={no} others={!!coins && coins.length > 1} signing={step.at === 'signing' ? (wallet?.embedded ? 'Sending…' : 'Approve it in your wallet…') : null} onBack={() => again()} onSend={() => void go(step.plan)} />
      </Panel>
    )
  }

  if (!coin) {
    return (
      <Panel title="Send coins from your wallet">
        {down ? <Empty text="We can't reach the Solana network right now."><button type="button" className="btn" onClick={look}>Try again</button></Empty>
          : <Empty text={coins ? "Your wallet is empty, so there's nothing to send yet." : 'Looking into your wallet…'} />}
      </Panel>
    )
  }

  const say = (about: Refusal['about']) => (no?.about === about ? no.message : null)
  return (
    <Panel title="Send coins from your wallet">
      <form className="send" onSubmit={check} noValidate>
        {coins?.every((c) => c.token) && (
          <p className="notice warn">Your wallet has no SOL. Every transfer costs a little SOL, so add some first. Your address is in the menu at the top right.</p>
        )}
        <span className="send-label">Coin</span>
        <Dropdown label={`Coin: ${coin.symbol}`} value={coin.symbol} options={coins!.map((c) => ({ id: c.symbol, label: c.symbol, icon: iconFor(c.symbol) }))}
          onChange={(id) => { setSymbol(id); setAmount(''); setNo(null) }} />

        <label className="send-label" htmlFor="send-amount">Amount</label>
        <div className="amount">
          <button type="button" className="amount-max" onClick={() => { setAmount(amountText(allOf(coin), coin)); setNo(null) }}>ALL</button>
          {/* A comma becomes a point where they can see it. Nothing else of what they typed is changed. */}
          <input id="send-amount" inputMode="decimal" autoComplete="off" placeholder="0" value={amount} aria-invalid={!!say('amount')} aria-describedby="send-amount-say"
            onChange={(e) => { setAmount(e.target.value.replace(',', '.')); setNo(null) }} />
        </div>
        <Say id="send-amount-say" no={say('amount')}>You have {prettyAmount(coin.balance, coin)} {coin.symbol}</Say>

        <label className="send-label" htmlFor="send-to">To</label>
        <input id="send-to" className="send-address" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="Solana address" value={to} aria-invalid={!!say('to')} aria-describedby="send-to-say"
          onChange={(e) => { setTo(e.target.value); setNo(null) }} />
        <Say id="send-to-say" no={say('to')}>Only an address on Solana. On other networks the coins would be lost.</Say>

        {say('coin') && <p className="notice warn" role="alert">{say('coin')}</p>}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
      </form>
    </Panel>
  )
}

/** The line under a field: a hint, or what is wrong with it. */
const Say = ({ id, no, children }: { id: string; no: string | null; children: ReactNode }) => (
  <p id={id} className={`send-say ${no ? 'is-no' : ''}`} role={no ? 'alert' : undefined}>{no ?? children}</p>
)

/** In groups of four, to compare it with the original. Copied, it has no gaps. */
const Address = ({ of }: { of: PublicKey }) => (
  <span className="send-groups">{of.toBase58().match(/.{1,4}/g)!.map((four, i) => <span key={i}>{four}</span>)}</span>
)

const units = (amount: bigint, { coin }: Plan) => `${prettyAmount(amount, coin)} ${coin.symbol}`

type CheckProps = {
  plan: Plan
  no: Refusal | null
  /** What the button says while it is being signed. */
  signing: string | null
  /** The wallet holds other coins, which can't be sent without SOL. */
  others: boolean
  onBack: () => void
  onSend: () => void
}

function Check({ plan, no, signing, others, onBack, onSend }: CheckProps) {
  const [sure, setSure] = useState(false)
  const { coin, amount, arrives, to, fee, opening, solLeft, warning } = plan
  return (
    <div className="send">
      <dl className="send-facts">
        <div><dt>You send</dt><dd><strong>{units(amount, plan)}</strong></dd></div>
        {arrives < amount && <div><dt>They get<small>{coin.symbol} keeps a part of every transfer. That is a rule of the coin, not ours.</small></dt><dd><strong>{units(arrives, plan)}</strong></dd></div>}
        <div><dt>To</dt><dd><Address of={to} /></dd></div>
        <div><dt>Network fee</dt><dd>{prettySol(fee)} SOL</dd></div>
        {opening > 0n && <div><dt>Opening their account for {coin.symbol}<small>They have none yet. This is paid once.</small></dt><dd>{prettySol(opening)} SOL</dd></div>}
        <div><dt>SOL left in your wallet</dt><dd>{prettySol(solLeft)} SOL</dd></div>
      </dl>
      {solLeft === 0n && others && <p className="notice warn">This uses up your SOL. Your other coins can't be sent without it, so you may want to send those first.</p>}
      {warning && (
        <label className="notice warn send-sure">
          <input type="checkbox" checked={sure} disabled={!!signing} onChange={(e) => setSure(e.target.checked)} />
          <span>{warning} <b>I checked the address.</b></span>
        </label>
      )}
      <p className="send-say">A transfer can't be undone, not by us either. Sending to an exchange? It has to take {coin.symbol} on Solana, and without a memo.</p>
      {no && <p className="notice warn" role="alert">{no.message}</p>}
      <div className="send-buttons">
        <button type="button" className="btn" disabled={!!signing} onClick={onBack}>Back</button>
        <button type="button" className="btn btn-primary" disabled={!!signing || (!!warning && !sure)} onClick={onSend}>{signing ?? `Send ${units(amount, plan)}`}</button>
      </div>
    </div>
  )
}

function Result({ plan, outcome }: { plan: Plan; outcome: Outcome | null }) {
  const what = units(plan.arrives, plan)
  return (
    <div className={`notice ${outcome === 'arrived' ? 'ok' : outcome ? 'warn' : ''}`} role="status">
      <p>
        {outcome === null ? <><b>{what} is on its way.</b> That takes a few seconds, sometimes a minute. Don't send it a second time.</>
          : outcome === 'arrived' ? <><b>Done. {what} arrived</b> at this address:</>
          : outcome === 'failed' ? <><b>The network turned it down.</b> Your {plan.coin.symbol} is still in your wallet. Only the network fee is gone.</>
          : outcome === 'not sent' ? <><b>It took too long, so it wasn't sent.</b> Nothing left your wallet.</>
          : <><b>We can't see yet whether it arrived.</b> Don't send it a second time before you know: it may still be on its way.</>}
      </p>
      {(outcome === null || outcome === 'arrived') && <Address of={plan.to} />}
    </div>
  )
}
