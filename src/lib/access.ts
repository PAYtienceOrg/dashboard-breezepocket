/**
 * Who may use the app: the browser's side of functions/api/access. `components/AccessGate` asks and
 * decides; the pages only read the result through `useAccess`.
 */
import { createContext, useContext } from 'react'

export type Chain = 'solana' | 'base'
export type LinkedWallet = { chain: Chain; address: string }
export type Access = { gate: 'off' } | { gate: 'on'; in: false } | { gate: 'on'; in: true; wallets: LinkedWallet[] }
/** The visitor's own code, to give to friends. It unlocks with their first order. */
export type Invite = { code: string; uses: number; maxUses: number } | { locked: true } | { off: true }

/** A no. `reason` is the server's; 'offline' when nothing answered, 'down' when the answer was not one of ours. */
export class Refused extends Error {
  readonly reason: string
  /** Seconds until a new try makes sense. */
  readonly wait: number
  constructor(reason: string, wait = 60) {
    super(reason)
    this.reason = reason
    this.wait = wait
  }
}

async function ask<T>(step: string, body?: object): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/access${step && `/${step}`}`, {
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(body ? 20_000 : 8_000),
    })
  } catch {
    throw new Refused('offline')
  }
  const data = await res.json().catch(() => null)
  if (res.ok && data) return data as T
  throw new Refused(data?.reason ?? 'down', Number(res.headers.get('retry-after')) || undefined)
}

/** Only an answer of our own server counts. Anything else, such as a page where JSON should be, lets nobody in. */
export async function readAccess(): Promise<Access> {
  const now = await ask<Access>('')
  if (now.gate === 'off' || (now.gate === 'on' && typeof now.in === 'boolean')) return now
  throw new Refused('down')
}

export const keepEmail = (email: string) => ask<{ ok: true }>('email', { email })
export const enterCode = (email: string, code: string) => ask<{ in: true }>('code', { email, code })
export const forgetBrowser = () => ask<{ in: false }>('leave', {})
export const myInvite = () => ask<Invite>('invite', {})

/** The wallet signs a text, which is free. That lets its owner in, or links the wallet to who is in already. */
export async function proveWallet({ chain, address }: LinkedWallet, sign: (text: string) => Promise<string>): Promise<void> {
  const { id, message } = await ask<{ id: string; message: string }>('challenge', { chain, address })
  await ask('prove', { id, signature: await sign(message) })
}

export type AccessState = {
  /** A code is needed to use the app. */
  gated: boolean
  /** The wallets linked to the visitor so far. */
  wallets: LinkedWallet[]
  /** Goes with logging out: the next person in this browser needs a code or a wallet of their own. */
  leave: () => Promise<void>
}

export const AccessContext = createContext<AccessState>({ gated: false, wallets: [], leave: async () => {} })
export const useAccess = () => useContext(AccessContext)
