/**
 * Private orders: each one is placed from a one-time Solana wallet that has no on-chain link
 * to the visitor's main wallet.
 *
 * The one-time wallet is derived, not stored: the main wallet signs a fixed message naming the
 * wallet's number, and the SHA-256 of that ed25519 signature is the new key's seed. Ed25519
 * signatures are deterministic, so the same main wallet can recreate every private wallet on
 * any device and nothing secret is ever saved. The key only lives in memory while the page is
 * open.
 *
 * On mainnet a private wallet is funded with a NEAR Intents swap sent with
 * `confidentiality: "basic"` (Confidential Intents), so the deposit can't be matched to where
 * the money came from, and settled funds leave the same way. On devnet the faucet stands in for
 * that swap. The order's price and size are still public on Solana; what is hidden is who
 * placed it.
 */
import { Keypair } from '@solana/web3.js'

const message = (n: number) =>
  new TextEncoder().encode(
    `PAYtience private order wallet #${n}\n\nSigning creates a one-time wallet that only this wallet can recreate. It is free and moves no funds. Only sign this on PAYtience.`,
  )

export async function derivePrivateWallet(signMessage: (m: Uint8Array) => Promise<Uint8Array>, n: number): Promise<Keypair> {
  const signature = await signMessage(message(n))
  const seed = await crypto.subtle.digest('SHA-256', new Uint8Array(signature))
  return Keypair.fromSeed(new Uint8Array(seed))
}

/**
 * What the page remembers per main wallet, so a refresh doesn't lose the private wallet: whether
 * Private order is ticked, which wallet number is in use, and that wallet's address. None of it is
 * secret. The key itself is never stored; after a refresh the main wallet signs once more to
 * unlock it, and only when an order needs signing.
 */
export type PrivateState = { on: boolean; index: number; address: string | null }
const stateKey = (main: string) => `paytience:private-order:${main}`
export function loadPrivateState(main: string): PrivateState {
  try {
    const s = JSON.parse(localStorage.getItem(stateKey(main)) ?? 'null') as Partial<PrivateState> | null
    if (!s) return { on: false, index: 1, address: null }
    return {
      on: s.on === true,
      index: Number.isInteger(s.index) && (s.index as number) > 0 ? (s.index as number) : 1,
      address: typeof s.address === 'string' ? s.address : null,
    }
  } catch {
    return { on: false, index: 1, address: null }
  }
}
export function savePrivateState(main: string, state: PrivateState) {
  try { localStorage.setItem(stateKey(main), JSON.stringify(state)) } catch { /* private window: remembered for this page only */ }
}
