import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The server part of the entry screen (functions/api/access) is a Pages Function, which `vite` does not run.
  // With VITE_GATE=on, `npx wrangler pages dev` has to run beside it.
  server: { proxy: { '/api': 'http://localhost:8788' } },
  define: {
    // @coral-xyz/anchor reads process.env at module init; give it an empty env in the browser.
    'process.env': {},
    global: 'globalThis',
  },
})
