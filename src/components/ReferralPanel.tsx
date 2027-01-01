/** The visitor's own code, for their friends. It unlocks with their first order. */
import { useEffect, useState } from 'react'
import Panel from './Panel'
import { myInvite, useAccess, type Invite } from '../lib/access'
import { SITE_URL } from '../lib/config'

export default function ReferralPanel() {
  const { gated, wallets } = useAccess()
  const [invite, setInvite] = useState<Invite | 'down' | null>(null)
  const [tries, setTries] = useState(0)
  const [copied, setCopied] = useState(false)

  // Asked again once a wallet is linked: its orders may unlock the code.
  useEffect(() => {
    if (!gated) return
    let here = true
    myInvite().then((i) => { if (here) setInvite(i) }, () => { if (here) setInvite('down') })
    return () => { here = false }
  }, [gated, wallets.length, tries])

  const mine = invite && invite !== 'down' && 'code' in invite ? invite : null
  const link = mine ? `${SITE_URL}/?code=${mine.code}` : ''
  const post = `https://x.com/intent/post?text=${encodeURIComponent('Get paid while you wait. Here is a code for PAYtience:')}&url=${encodeURIComponent(link)}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked: the code can still be read and typed */
    }
  }

  const says =
    gated && !invite ? 'Loading your referral code…'
    : invite === 'down' ? "We can't load your referral code right now."
    : invite && 'off' in invite ? 'Your referral code is turned off.'
    : 'Open one position to unlock your referral code'

  return (
    <Panel title="Referral" className="span-6">
      <div className="pt-body">
        <div className="pt-main">
          {mine ? <span className="pt-big pt-code">{mine.code}</span> : <span role="status">{says}</span>}
          <div className="pt-row">
            {invite === 'down' ? (
              <button type="button" className="btn" style={{ width: 192 }} onClick={() => { setInvite(null); setTries((n) => n + 1) }}>Try again</button>
            ) : (
              <>
                <button type="button" className="btn" disabled={!mine} style={{ width: 192 }} onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
                {mine
                  ? <a className="btn" style={{ width: 192 }} href={post} target="_blank" rel="noreferrer">Share on X</a>
                  : <button type="button" className="btn" disabled style={{ width: 192 }}>Share on X</button>}
              </>
            )}
          </div>
        </div>
        <div className="pt-foot">
          <div className="pt-stat"><span>{mine?.uses ?? 0}</span><small>Users referred</small></div>
          {mine && <div className="pt-stat end"><span>{Math.max(0, mine.maxUses - mine.uses)} of {mine.maxUses}</span><small>Places left</small></div>}
        </div>
      </div>
    </Panel>
  )
}
