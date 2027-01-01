/**
 * The logged-in visitor's Base wallet: the EVM wallet Privy makes at login (WalletProvider sets
 * `embeddedWallets.ethereum.createOnLogin`). Visitors who logged in before that get one made here.
 */
import { useCallback, useEffect, useRef } from 'react'
import { useCreateWallet, usePrivy, useWallets } from '@privy-io/react-auth'
import { createWalletClient, custom, type Address } from 'viem'
import { BASE_CHAIN } from '../lib/base'

/** `watch`: only looks, and leaves making a missing wallet to the page. */
export function useBaseWallet({ watch = false } = {}) {
  const { ready, authenticated, login } = usePrivy()
  const { wallets, ready: walletsReady } = useWallets()
  const { createWallet } = useCreateWallet()
  const wallet = wallets.find((w) => w.walletClientType === 'privy') ?? wallets[0] ?? null
  const creating = useRef(false)

  useEffect(() => {
    if (watch || !ready || !walletsReady || !authenticated || wallet || creating.current) return
    creating.current = true
    createWallet().catch(() => { creating.current = false })
  }, [watch, ready, walletsReady, authenticated, wallet, createWallet])

  const walletClient = useCallback(async () => {
    if (!wallet) throw new Error('Your Base wallet is still being set up.')
    await wallet.switchChain(BASE_CHAIN.id)
    const provider = await wallet.getEthereumProvider()
    return createWalletClient({ account: wallet.address as Address, chain: BASE_CHAIN, transport: custom(provider) })
  }, [wallet])

  return {
    ready: ready && walletsReady,
    authenticated,
    login,
    address: (wallet?.address as Address | undefined) ?? null,
    /** Made by Privy for this account, as opposed to the visitor's own EVM wallet. */
    embedded: wallet?.walletClientType === 'privy',
    walletClient,
  }
}
