import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The Base quote signer, faucet and NAV poster are Pages Functions (functions/api/base), which
  // `vite` does not run: in dev they are served by the deployed site.
  server: { proxy: { '/api': { target: 'https://app.paytience.app', changeOrigin: true } } },
  define: {
    // @coral-xyz/anchor reads process.env at module init; give it an empty env in the browser.
    'process.env': {},
    global: 'globalThis',
  },
})
