/**
 * /api/access: who may use the app. At launch that takes a code.
 *
 *   GET  /api/access            { gate: 'off' } | { gate: 'on', in: false } | { gate: 'on', in: true, wallets }
 *   POST /api/access/email      { email }           keeps the email, also of someone without a code
 *   POST /api/access/code       { email, code }     lets this browser in
 *   POST /api/access/challenge  { chain, address }  the text for a wallet to sign
 *   POST /api/access/prove      { id, signature }   lets this browser in, or links the wallet to who is in
 *   POST /api/access/invite     {}                  the visitor's own code, to give to friends
 *   POST /api/access/leave      {}                  this browser is out again
 *
 * The referral service decides (PAYtienceOrg/referral-paytience, docs/API.md there). This server asks it
 * with a key that never reaches the browser, and keeps the visitor's pass in a cookie that no script can
 * read. The landing page sets the same cookie, so whoever got in there is in here too.
 *
 * Without REFERRAL_API_URL and REFERRAL_API_KEY the gate is off and everyone gets in.
 */

type Env = { REFERRAL_API_URL?: string; REFERRAL_API_KEY?: string }
type Context = { request: Request; env: Env; params: { step?: string | string[] } }
type Fields = Record<string, unknown>

/** The request behind each step, with only the fields a page may send. */
const STEPS: Record<string, (b: Fields) => [path: string, body: Fields]> = {
  email: (b) => ['/v1/emails', { email: b.email, source: 'app' }],
  code: (b) => ['/v1/redeem', { email: b.email, code: b.code, source: 'app' }],
  challenge: (b) => ['/v1/wallets/challenge', { chain: b.chain, address: b.address }],
  prove: (b) => ['/v1/wallets/prove', { id: b.id, signature: b.signature }],
  invite: () => ['/v1/invite', {}],
}

/** What the service can say no with, as far as a visitor can do something about it. Everything else is "down". */
const REASONS = ['bad_email', 'unknown_code', 'code_used', 'code_expired', 'code_off', 'log_in', 'blocked', 'no_orders', 'bad_signature', 'no_pass', 'busy']

export const onRequest = async ({ request, env, params }: Context): Promise<Response> => {
  const url = env.REFERRAL_API_URL?.trim().replace(/\/+$/, '')
  const key = env.REFERRAL_API_KEY?.trim()
  if (!url && !key) return json({ gate: 'off' })
  if (!url || !key) {
    console.error('[access] set both REFERRAL_API_URL and REFERRAL_API_KEY, or neither: nobody gets in like this')
    return json({ reason: 'down' }, 503)
  }

  const pass = request.headers.get('cookie')?.match(/(?:^|;\s*)paytience_pass=([^;]+)/)?.[1]
  const ask = async (method: string, path: string, body?: Fields): Promise<Response> => {
    try {
      const ip = request.headers.get('cf-connecting-ip')
      const answer = await fetch(url + path, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body && { 'content-type': 'application/json' }),
          ...(ip && { 'x-visitor-ip': ip }),
          ...(pass && { 'x-pass': pass }),
        },
        ...(body && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(12_000),
      })
      const data = (await answer.json()) as Fields & { error?: { reason?: string } }
      if (answer.ok) {
        if (typeof data.pass === 'string') return json({ in: true }, 200, { 'set-cookie': cookie(request, data.pass, new Date(String(data.expiresAt))) })
        return json(path === '/v1/session' ? { gate: 'on', ...data } : data)
      }
      const reason = data.error?.reason ?? ''
      const wait = answer.headers.get('retry-after')
      if (REASONS.includes(reason)) return json({ reason }, answer.status, wait ? { 'retry-after': wait } : {})
      console.error(`[access] the referral service answered ${answer.status} ${reason} to ${path}`)
    } catch (e) {
      console.error(`[access] the referral service can't be reached (${e instanceof Error ? e.name : 'unknown error'})`)
    }
    return json({ reason: 'down' }, 503)
  }

  const step = [params.step ?? []].flat().join('/')
  if (step === '' && request.method === 'GET') return pass ? ask('GET', '/v1/session') : json({ gate: 'on', in: false })
  if (request.method !== 'POST') return json({ reason: 'not_found' }, 404)
  // Only pages of this site can send JSON here. Another site would have to ask the browser first, and is refused.
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ reason: 'not_found' }, 415)
  if (step === 'leave') return json({ in: false }, 200, { 'set-cookie': cookie(request, '', new Date(0)) })
  if (!Object.hasOwn(STEPS, step)) return json({ reason: 'not_found' }, 404)
  const body: unknown = await request.json().catch(() => null)
  return ask('POST', ...STEPS[step](body && typeof body === 'object' ? (body as Fields) : {}))
}

const HOME = 'paytience.app'

/** The same cookie as the landing page's (src/lib/access/redeem.ts there): for paytience.app and everything under it. */
function cookie(request: Request, pass: string, expires: Date): string {
  const { hostname, protocol } = new URL(request.url)
  const ours = hostname === HOME || hostname.endsWith(`.${HOME}`)
  return [
    `paytience_pass=${pass}`,
    'Path=/',
    `Expires=${expires.toUTCString()}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(ours ? [`Domain=${HOME}`] : []), // elsewhere (localhost, previews) only for that host
    ...(ours || protocol === 'https:' ? ['Secure'] : []),
  ].join('; ')
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })
