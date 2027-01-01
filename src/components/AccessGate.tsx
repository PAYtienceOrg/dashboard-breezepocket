/**
 * At launch the app opens with a code. This stands between the visitor and the pages: it asks the server
 * whether this browser is in, shows the entry screen if it is not, and links the wallet of whoever is
 * in. A linked wallet opens the app on any other device, and tells the team whose orders are whose.
 *
 * It keeps people out of these pages. The program on chain and the public API don't know about codes.
 */
import { useCallback, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react'
import { Entry, type Account } from './Entry'
import { AccessContext, Refused, forgetBrowser, proveWallet, readAccess, type Access } from '../lib/access'
import { useWallet } from '../lib/wallet'

// `vite` has no server functions, so in development the gate is off. VITE_GATE=on brings it back.
const NO_GATE = import.meta.env.DEV && import.meta.env.VITE_GATE !== 'on'

/** This browser was in before, so its visitor is not kept waiting, or out while our server is down. */
const IN = 'paytience.in'
/** A wallet whose owner would rather not sign. It is asked again on another day. */
const UNSIGNED = 'paytience.unsigned'
const read = (store: 'localStorage' | 'sessionStorage', key: string) => {
  try { return window[store].getItem(key) } catch { return null }
}
const write = (store: 'localStorage' | 'sessionStorage', key: string, value: string | null) => {
  try {
    if (value === null) window[store].removeItem(key)
    else window[store].setItem(key, value)
  } catch { /* storage unavailable: it is asked again */ }
}

export function AccessGate({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<Access | null>(NO_GATE ? { gate: 'off' } : null)
  const [down, setDown] = useState(false)
  const [known] = useState(() => read('localStorage', IN) !== null)
  const { publicKey, wallet, signMessage } = useWallet()
  /** How it went for each wallet, separately for before and after getting in. */
  const [outcomes, setOutcomes] = useState<Record<string, string>>({})
  /** Pressed a button on the entry screen: their own wallet may open its window now. */
  const [asked, setAsked] = useState(false)

  const check = useCallback(async () => {
    for (const pause of [0, 1500]) {
      if (pause) await new Promise((done) => setTimeout(done, pause))
      try {
        const now = await readAccess()
        write('localStorage', IN, now.gate === 'on' && now.in ? '1' : null)
        setAccess(now)
        setDown(false)
        return
      } catch { /* once more, then say so */ }
    }
    setDown(true)
  }, [])
  useEffect(() => { if (!NO_GATE) void check() }, [check])

  // ---- the wallet they logged in with
  const isIn = access?.gate === 'on' && access.in
  const wallets = useMemo(() => (access?.gate === 'on' && access.in ? access.wallets : []), [access])
  const address = (wallet && publicKey?.toBase58()) ?? null
  const key = address && `${isIn ? 'in' : 'out'}:${address}`
  const waiting = access?.gate === 'on' && key !== null && !(key in outcomes) && !wallets.some((w) => w.address === address)
  // One that Privy made signs without opening a window. Their own opens one, so out here it waits for a click.
  const proving = waiting && (wallet!.embedded || (isIn ? read('sessionStorage', UNSIGNED) !== address : asked))

  const prove = useEffectEvent(async () => {
    let outcome = 'ok'
    try {
      await proveWallet(address!, signMessage)
    } catch (e) {
      outcome = e instanceof Refused ? e.reason : 'unsigned'
      if (outcome === 'unsigned' && isIn) write('sessionStorage', UNSIGNED, address)
    }
    if (outcome === 'ok') await check()
    setOutcomes((all) => ({ ...all, [key!]: outcome }))
  })
  useEffect(() => { if (proving) void prove() }, [proving, key])

  const leave = useCallback(async () => {
    if (access?.gate !== 'on') return
    write('localStorage', IN, null)
    await forgetBrowser().catch(() => { /* offline: the cookie stays, and so does the visitor at the next visit */ })
    setAsked(false)
    setOutcomes({})
    setAccess({ gate: 'on', in: false })
  }, [access])

  const gated = access?.gate === 'on'
  const state = useMemo(() => ({ gated, wallets, leave }), [gated, wallets, leave])
  const open = access ? access.gate === 'off' || access.in : known
  if (open) return <AccessContext.Provider value={state}>{children}</AccessContext.Provider>

  const outcome = key && outcomes[key]
  const account: Account = {
    checking: proving,
    unasked: waiting && !proving ? wallet!.name : null,
    no: outcome && outcome !== 'ok' ? outcome : null,
  }
  return (
    <Entry
      status={down ? 'down' : access ? 'out' : 'checking'}
      account={account}
      onCheck={check}
      onAsk={() => { setAsked(true); setOutcomes({}) }}
    />
  )
}
