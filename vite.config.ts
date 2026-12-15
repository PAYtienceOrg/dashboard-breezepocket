import { existsSync, readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** KEY=value lines from .dev.vars, the git-ignored file `wrangler pages dev` reads its secrets from. */
const devVars = (): Record<string, string> =>
  existsSync('.dev.vars')
    ? Object.fromEntries(
        readFileSync('.dev.vars', 'utf8')
          .split('\n')
          .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
          .filter((m): m is RegExpMatchArray => !!m)
          .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
      )
    : {}

/**
 * The CoinGecko proxy (functions/api/cg/asset.ts) run inside the dev server, so the Pro view
 * works on http://localhost:5173 without `wrangler pages dev`. Its key comes from .dev.vars or
 * the shell's environment; without one it uses CoinGecko's keyless API.
 */
function coinGeckoDev(): Plugin {
  return {
    name: 'coingecko-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/cg/asset', async (req, res) => {
        try {
          const mod = await server.ssrLoadModule('/functions/api/cg/asset.ts')
          const vars = devVars()
          const env = {
            COINGECKO_API_KEY: vars.COINGECKO_API_KEY ?? process.env.COINGECKO_API_KEY,
            COINGECKO_API_PLAN: vars.COINGECKO_API_PLAN ?? process.env.COINGECKO_API_PLAN,
          }
          const request = new Request(`http://localhost${req.originalUrl ?? req.url}`)
          const out: Response = await mod.onRequestGet({ request, env, waitUntil: (p: Promise<unknown>) => p.catch(() => {}) })
          res.statusCode = out.status
          out.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(await out.text())
        } catch (e) {
          res.statusCode = 500
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }))
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), coinGeckoDev()],
  // The Base quote signer, faucet and NAV poster are Pages Functions (functions/api/base), which
  // `vite` does not run: in dev they are served by the deployed site. /api/cg is run locally (above).
  server: { proxy: { '/api': { target: 'https://app.paytience.app', changeOrigin: true } } },
  define: {
    // @coral-xyz/anchor reads process.env at module init; give it an empty env in the browser.
    'process.env': {},
    global: 'globalThis',
  },
})
