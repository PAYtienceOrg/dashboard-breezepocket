import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '../lib/access'
import { useWallet } from '../lib/wallet'
import { useBaseWallet } from '../hooks/useBaseWallet'

export const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

/** Log in; once logged in, the address with a small account menu behind it. */
export default function WalletButton() {
  const { ready, publicKey, wallet, identity, connecting, needsWallet, login, logout, exportKey } = useWallet()
  const { gated, leave } = useAccess()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  // The Base wallet Privy makes alongside the Solana one, for Coinbase tokenized stocks.
  const { address: baseAddr } = useBaseWallet()
  const ref = useRef<HTMLDivElement>(null)
  const addr = publicKey?.toBase58()

  useEffect(() => {
    if (!open) return
    // Pointer events, not mouse ones: iOS sends no mousedown for a tap on plain page content.
    const onDoc = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!addr) {
    const label = !ready ? 'Loading…' : connecting ? 'Setting up…' : needsWallet ? 'Reconnect wallet' : 'Log in'
    return (
      <button
        type="button"
        className="connect"
        disabled={!ready || connecting}
        onClick={login}
        title={needsWallet ? 'Your wallet is not connected in this browser' : 'Log in with Google, a phone number or a Solana wallet: you get a Solana and a Base wallet'}
      >
        <span className="connect-chain"><img src="/icons/solana.svg" alt="Solana" /><img className="connect-chain-2" src="/icons/base.svg" alt="Base" /></span>
        <span className="connect-label">{label}</span>
      </button>
    )
  }

  const copy = async (a: string) => {
    try {
      await navigator.clipboard.writeText(a)
      setCopied(a)
      setTimeout(() => setCopied(null), 1500)
    } catch {
      /* clipboard blocked: the address is still shown in the menu */
    }
  }

  return (
    <div className="connect-wrap" ref={ref}>
      <button
        type="button"
        // A logged-in button shows the address, which must keep its case; only the call to action is set in capitals.
        className="connect is-connected"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Your account"
      >
        <span className="connect-chain">
          {wallet?.icon ? <img src={wallet.icon} alt={wallet.name} /> : <img src="/icons/solana.svg" alt="Solana" />}
          <img className="connect-chain-2" src="/icons/base.svg" alt="Base" />
        </span>
        <span className="connect-label">{shortAddr(addr)}</span>
      </button>
      {open && (
        <div className="chip-menu connect-menu" role="menu" aria-label="Your account">
          {identity && <p className="connect-who" title={identity}>{identity}</p>}
          <p className="connect-chain-head"><img src="/icons/solana.svg" alt="" />Solana <code>{shortAddr(addr)}</code></p>
          <button type="button" role="menuitem" onClick={() => copy(addr)}>{copied === addr ? 'Copied' : 'Copy Solana address'}</button>
          {baseAddr && (
            <>
              <p className="connect-chain-head"><img src="/icons/base.svg" alt="" />Base <code>{shortAddr(baseAddr)}</code></p>
              <button type="button" role="menuitem" onClick={() => copy(baseAddr)}>{copied === baseAddr ? 'Copied' : 'Copy Base address'}</button>
            </>
          )}
          {gated && <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate('/points') }}>Invite friends</button>}
          {exportKey && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); exportKey().catch(() => {}) }}>Export wallet key</button>
          )}
          <button type="button" role="menuitem" onClick={() => { setOpen(false); logout().then(leave).catch(() => {}) }}>Log out</button>
        </div>
      )}
    </div>
  )
}
