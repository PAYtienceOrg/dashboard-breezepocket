import { useCallback, useEffect, useState } from 'react'
import { useWallet } from '../lib/wallet'
import { useConnection } from '../lib/connection'
import { LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js'
import { ata, fetchConfig } from '../lib/program'

/** `asset` is the balance of `assetMint`, when one is asked for. */
export type Balances = { sol: number | null; usdc: number | null; asset: number | null; usdcMint: PublicKey | null }

/**
 * SOL and test-USDC balances for an owner (defaults to the logged-in wallet), plus a
 * listed asset's token balance when `assetMint` is given, refreshed every 15s.
 */
export function useBalances(owner?: PublicKey | null, assetMint?: PublicKey | null) {
  const { connection } = useConnection()
  const { publicKey } = useWallet()
  const target = owner === undefined ? publicKey : owner
  // Balances remember which wallet they were read for, so switching wallets never shows the old one's.
  const [bal, setBal] = useState<Balances & { of: string | null }>({ sol: null, usdc: null, asset: null, usdcMint: null, of: null })
  const mintKey = assetMint?.toBase58() ?? null
  const targetKey = target?.toBase58() ?? null

  const refresh = useCallback(async () => {
    if (!target) {
      setBal({ sol: null, usdc: null, asset: null, usdcMint: null, of: null })
      return
    }
    try {
      const cfg = await fetchConfig(connection)
      // A missing token account is a zero balance. Any other failure (a rate-limited RPC, say)
      // means the balance is unknown, so the previous values stay rather than showing 0.
      const tokenBalance = (mint: PublicKey) =>
        connection.getTokenAccountBalance(ata(mint, target), 'confirmed').then((t) => Number(t.value.uiAmount ?? 0)).catch((e: unknown) => {
          if (/could not find account/i.test(e instanceof Error ? e.message : String(e))) return 0
          throw e
        })
      const [lamports, usdc, asset] = await Promise.all([
        connection.getBalance(target, 'confirmed'),
        tokenBalance(cfg.usdcMint),
        mintKey ? tokenBalance(new PublicKey(mintKey)) : Promise.resolve(null),
      ])
      setBal({ sol: lamports / LAMPORTS_PER_SOL, usdc, asset, usdcMint: cfg.usdcMint, of: target.toBase58() })
    } catch {
      /* keep the previous values on transient RPC errors */
    }
  }, [connection, target, mintKey])

  useEffect(() => {
    refresh()
    const id = setInterval(refresh, 15_000)
    return () => clearInterval(id)
  }, [refresh])

  const { of, ...rest } = bal
  return of === targetKey ? { ...rest, refresh } : { sol: null, usdc: null, asset: null, usdcMint: null, refresh }
}
