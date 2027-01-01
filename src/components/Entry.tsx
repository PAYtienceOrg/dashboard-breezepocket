/** The entry screen: an email, which is kept whatever follows, then a code. Or a wallet that is known already. */
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Logo } from './Logo'
import { Refused, enterCode, keepEmail } from '../lib/access'
import { useWallet } from '../lib/wallet'

/** How far the check of the visitor's own wallets is (AccessGate). */
export type Account = {
  checking: boolean
  /** The name of their wallet, which waits for a click before it asks them to sign. */
  unasked: string | null
  /** Why the wallet does not open the app. */
  no: string | null
}
type Props = { status: 'checking' | 'out' | 'down'; account: Account; onCheck: () => Promise<void>; onAsk: () => void }

export function Entry({ status, account, onCheck, onAsk }: Props) {
  return (
    <div className="app gate" aria-busy={status === 'checking'}>
      <main className={`gate-main ${status === 'checking' ? 'is-checking' : ''}`}>
        <Logo size={36} />
        {status === 'out' && (
          <>
            <h1 className="gate-title">Enter with your code</h1>
            <section className="panel gate-card">
              <CodeForm onIn={onCheck} />
              <LogIn account={account} onAsk={onAsk} />
            </section>
          </>
        )}
        {status === 'down' && (
          <section className="panel gate-card">
            <Row text="We can't check your access right now.">
              <Wait label="Try again" act={onCheck} />
            </Row>
          </section>
        )}
      </main>
    </div>
  )
}

/* ---------- Email, then code ---------- */

const EMAIL = 'paytience.email'
/** The visitor went to look for the code, and the phone had to load the page again. */
const savedEmail = () => {
  try { return sessionStorage.getItem(EMAIL) ?? '' } catch { return '' }
}
const saveEmail = (email: string) => {
  try { sessionStorage.setItem(EMAIL, email) } catch { /* then it is asked again after a reload */ }
}
/** From a link like app.paytience.app/?code=SPACE12 */
const codeInAddress = () => new URLSearchParams(location.search).get('code')?.trim().slice(0, 60) ?? ''
/** Once it is used: whoever shares the address of a page should not share a code with it. */
const dropFromAddress = () => {
  const url = new URL(location.href)
  url.searchParams.delete('code')
  history.replaceState(null, '', url)
}

/** On a phone the keyboard would come up and cover the answer. */
const hasKeyboard = () => matchMedia('(pointer: fine)').matches

const ENDED = 'That code has ended. Ask for a new one.'
const NOT_YOURS = 'Your code only works with the email it was sent to.'
const NO: Record<string, string> = {
  bad_email: "That doesn't look like an email address.",
  unknown_code: "We don't know that code. Check it for typos.",
  code_used: 'That code is used up. Ask for another one.',
  code_expired: ENDED,
  code_off: ENDED,
  not_yours: NOT_YOURS,
  log_in: 'This email is in already. Log in below with your account.',
  blocked: "This email can't get in.",
  offline: 'No connection. Check it, then try again.',
}
const sayNo = (e: unknown) => {
  if (!(e instanceof Refused)) throw e
  if (e.reason === 'busy') return `Too many tries. Try again in ${e.wait > 90 ? `${Math.ceil(e.wait / 60)} minutes` : 'a minute'}.`
  return NO[e.reason] ?? 'Something went wrong on our side. Please try again.'
}

function CodeForm({ onIn }: { onIn: () => Promise<void> }) {
  const [invited] = useState(codeInAddress)
  /** Typed already, before the email was changed. */
  const [kept, setKept] = useState('')
  const [email, setEmail] = useState(savedEmail)
  const [busy, setBusy] = useState(false)
  const [no, setNo] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const step = email ? 'code' : 'email'
  const brought = kept || invited

  // One field for both, so that a phone's keyboard stays open.
  useLayoutEffect(() => { field.current!.value = step === 'code' ? brought : '' }, [step, brought])

  const enter = async (address: string, code: string) => {
    await enterCode(address, code)
    dropFromAddress()
    await onIn()
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const typed = field.current!.value.trim()
    if (busy || !typed) return
    setBusy(true)
    setNo('')
    try {
      if (step === 'code') await enter(email, typed)
      else {
        await keepEmail(typed)
        saveEmail(typed)
        setEmail(typed)
        if (brought) await enter(typed, brought)
      }
    } catch (error) {
      setNo(sayNo(error))
    } finally {
      setBusy(false)
      if (hasKeyboard()) field.current?.focus({ preventScroll: true })
    }
  }
  const startAgain = () => {
    setKept(no === NOT_YOURS ? field.current!.value.trim() : '')
    saveEmail('')
    setEmail('')
    setNo('')
    field.current?.focus({ preventScroll: true })
  }

  return (
    <form className="gate-form" onSubmit={submit}>
      <label htmlFor="gate-field">{step === 'email' ? 'Your email' : 'Your code'}</label>
      <input
        ref={field}
        id="gate-field"
        required
        readOnly={busy}
        aria-describedby="gate-say"
        aria-invalid={!!no}
        onInput={() => setNo('')}
        {...(step === 'email'
          ? { type: 'email', name: 'email', autoComplete: 'email', placeholder: 'you@example.com', maxLength: 254 }
          : { type: 'text', name: 'code', autoComplete: 'off', placeholder: 'Your code', maxLength: 60, autoCapitalize: 'characters', spellCheck: false })}
      />
      <button type="submit" className="btn btn-primary" aria-disabled={busy}>
        {busy ? (step === 'email' ? 'Saving…' : 'Checking…') : step === 'email' ? 'Next' : 'Enter'}
      </button>
      <p id="gate-say" className={`gate-say ${no ? 'is-no' : ''}`} role="status">
        {no || (step === 'email'
          ? kept ? 'We keep your code. Type the email it was sent to.' : invited ? "You're invited. Got it by email? Use that one." : "No code yet? Leave your email and we'll write to you."
          : <>Your email is saved. No code yet? We'll write to <b>{email}</b>.</>)}
        {step === 'code' && <> <button type="button" className="link-u" onClick={startAgain}>Use another email</button></>}
      </p>
    </form>
  )
}

/* ---------- Or a wallet that is known ---------- */

function LogIn({ account, onAsk }: { account: Account; onAsk: () => void }) {
  const { ready, connected, connecting, needsWallet, login, logout } = useWallet()
  const another = <Wait label="Use another account" act={logout} />
  const again = <button type="button" className="btn" onClick={onAsk}>Try again</button>

  if (connecting) return <Row text="Setting up your wallet…" />
  if (account.checking) return <Row text="Checking your account…" />
  if (connected && account.no === 'no_orders') return <Row text="This account is new here, so it needs a code first.">{another}</Row>
  if (connected && account.no === 'blocked') return <Row text="This account can't get in.">{another}</Row>
  if (connected && account.no === 'unsigned') return <Row text="Your wallet didn't sign. It's free, and nothing moves.">{again}</Row>
  if (connected && account.no) return <Row text="We can't check your account right now.">{again}</Row>
  if (connected && account.unasked) return <Row text={`Logged in with ${account.unasked}.`}><button type="button" className="btn" onClick={onAsk}>Continue</button></Row>
  return (
    <Row text={needsWallet ? "Your wallet isn't connected in this browser." : 'In already, or traded here before?'}>
      <button type="button" className="btn" disabled={!ready} onClick={() => { onAsk(); login() }}>
        {!ready ? 'Loading…' : needsWallet ? 'Reconnect wallet' : 'Log in'}
      </button>
    </Row>
  )
}

const Row = ({ text, children }: { text: string; children?: ReactNode }) => (
  <div className="gate-login">
    <p role="status">{text}</p>
    {children}
  </div>
)

/** A button that waits for what it started. */
function Wait({ label, act }: { label: string; act: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return <button type="button" className="btn" disabled={busy} onClick={() => { setBusy(true); act().catch(() => {}).finally(() => setBusy(false)) }}>{label}</button>
}
