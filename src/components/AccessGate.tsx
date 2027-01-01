/**
 * At launch the app opens with a code. This stands between the visitor and the pages: it asks the server
 * whether this browser is in, shows the entry screen if it is not, and links the wallets of whoever is
 * in. A linked wallet opens the app on any other device, and tells the team whose orders are whose.
 *
 * It keeps people out of these pages. The program on chain and the public API don't know about codes.
 */
import { useCallback, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react'
import { Entry, type Account } from './Entry'
import { AccessContext, Refused, forgetBrowser, proveWallet, readAccess, type Access, type LinkedWallet } from '../lib/access'
import { useBaseWallet } from '../hooks/useBaseWallet'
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

type Mine = LinkedWallet & { name: string; /** Made by Privy, which signs without opening a window. */ silent: boolean; sign: (text: string) => Promise<string> }

/** The visitor's wallets, in the order in which they are linked. */
function useMyWallets(): Mine[] {
  const { publicKey, wallet, signMessage } = useWallet()
  const base = useBaseWallet({ watch: true })
  const mine: Mine[] = []
  if (publicKey && wallet) mine.push({ chain: 'solana', address: publicKey.toBase58(), name: wallet.name, silent: wallet.embedded, sign: signMessage })
  // An EVM wallet of their own is not what they logged in with here, and would open a window out of nowhere.
  if (base.address && base.embedded) mine.push({ chain: 'base', address: base.address, name: 'Base', silent: true, sign: async (message) => (await base.walletClient()).signMessage({ message }) })
  return mine
}

const same = (a: LinkedWallet, b: LinkedWallet) => a.chain === b.chain && a.address.toLowerCase() === b.address.toLowerCase()

export function AccessGate({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<Access | null>(NO_GATE ? { gate: 'off' } : null)
  const [down, setDown] = useState(false)
  const [known] = useState(() => read('localStorage', IN) !== null)
  const mine = useMyWallets()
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

  // ---- one wallet after the other, so that two new ones don't become two people
  const isIn = access?.gate === 'on' && access.in
  const wallets = useMemo(() => (access?.gate === 'on' && access.in ? access.wallets : []), [access])
  const keyOf = (w: LinkedWallet) => `${isIn ? 'in' : 'out'}:${w.chain}:${w.address}`
  const waiting = access?.gate === 'on' ? mine.filter((w) => !wallets.some((linked) => same(linked, w)) && !(keyOf(w) in outcomes)) : []
  const next = waiting.find((w) => w.silent || (isIn ? read('sessionStorage', UNSIGNED) !== w.address : asked))
  const nextKey = next ? keyOf(next) : null

  const prove = useEffectEvent(async (key: string) => {
    let outcome = 'ok'
    try {
      await proveWallet(next!, next!.sign)
    } catch (e) {
      outcome = e instanceof Refused ? e.reason : 'unsigned'
      if (outcome === 'unsigned' && isIn) write('sessionStorage', UNSIGNED, next!.address)
    }
    if (outcome === 'ok') await check()
    setOutcomes((all) => ({ ...all, [key]: outcome }))
  })
  useEffect(() => { if (nextKey) void prove(nextKey) }, [nextKey])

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

  const account: Account = {
    checking: !!next,
    unasked: waiting.find((w) => w !== next)?.name ?? null,
    no: mine.map((w) => outcomes[keyOf(w)]).find((o) => o && o !== 'ok') ?? null,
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
