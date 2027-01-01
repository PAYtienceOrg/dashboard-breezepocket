// The entrance's server part (functions/api/access), with a made-up referral service behind it.
import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { onRequest } from '../functions/api/access/[[step]].ts'

const on = { REFERRAL_API_URL: 'https://referral.example/', REFERRAL_API_KEY: 'secret-key' }
type Call = { url: string; method: string; headers: Record<string, string>; body: unknown }
let calls: Call[] = []
let logged: string[] = []
const real = globalThis.fetch

const service = (answer: () => Response | Promise<Response>) => {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined })
    return answer()
  }) as typeof fetch
}
const says = (status: number, body: unknown, headers = {}) => service(() => Response.json(body, { status, headers }))

type Options = { env?: object; method?: string; headers?: Record<string, string>; site?: string }
async function ask(step: string, body?: unknown, { env = on, method = body === undefined ? 'GET' : 'POST', headers = {}, site = 'https://app.paytience.app' }: Options = {}) {
  const request = new Request(`${site}/api/access${step && `/${step}`}`, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), 'cf-connecting-ip': '192.0.2.1', ...headers },
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  const res = await onRequest({ request, env, params: step ? { step: step.split('/') } : {} })
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie'), headers: res.headers }
}

beforeEach(() => {
  calls = []
  logged = []
  mock.method(console, 'error', (line: string) => logged.push(line))
  says(200, {})
})
afterEach(() => {
  globalThis.fetch = real
  mock.restoreAll()
})

test('without its settings the gate is off, and nobody is asked', async () => {
  const { status, data, headers } = await ask('', undefined, { env: {} })
  assert.deepEqual([status, data, calls.length], [200, { gate: 'off' }, 0])
  assert.equal(headers.get('cache-control'), 'no-store')
})

test('with only one of its settings nobody gets in, and the log says why', async () => {
  for (const env of [{ REFERRAL_API_URL: 'https://referral.example' }, { REFERRAL_API_KEY: 'k' }]) {
    const { status, data } = await ask('', undefined, { env })
    assert.deepEqual([status, data], [503, { reason: 'down' }])
  }
  assert.match(logged[0], /set both/)
})

test('a browser without a pass is out', async () => {
  assert.deepEqual((await ask('')).data, { gate: 'on', in: false })
  assert.equal(calls.length, 0)
})

test('a pass is checked by the service, never handed to the page', async () => {
  const wallets = [{ chain: 'solana', address: 'abc' }]
  says(200, { in: true, wallets })
  const { data } = await ask('', undefined, { headers: { cookie: 'a=b; paytience_pass=the-pass; c=d' } })
  assert.deepEqual(data, { gate: 'on', in: true, wallets })
  assert.equal(calls[0].url, 'https://referral.example/v1/session')
  assert.deepEqual([calls[0].headers['x-pass'], calls[0].headers.authorization, calls[0].headers['x-visitor-ip']], ['the-pass', 'Bearer secret-key', '192.0.2.1'])
})

test('a right code sets the same cookie as the landing page', async () => {
  says(200, { pass: 'the-pass', expiresAt: '2027-07-10T00:00:00.000Z' })
  const { data, cookie } = await ask('code', { email: 'you@example.com', code: 'SPACE12', source: 'hero', extra: 1 })
  assert.deepEqual(data, { in: true })
  assert.equal(cookie, 'paytience_pass=the-pass; Path=/; Expires=Sat, 10 Jul 2027 00:00:00 GMT; HttpOnly; SameSite=Lax; Domain=paytience.app; Secure')
  assert.deepEqual(calls[0].body, { email: 'you@example.com', code: 'SPACE12', source: 'app' })
})

test('on another address the cookie stays there', async () => {
  says(200, { pass: 'p', expiresAt: '2027-07-10T00:00:00.000Z' })
  const at = async (site: string) => (await ask('code', {}, { site })).cookie!
  assert.doesNotMatch(await at('http://localhost:8788'), /Domain|Secure/)
  assert.match(await at('https://breezepocket-app.pages.dev'), /Lax; Secure$/)
  assert.doesNotMatch(await at('https://notpaytience.app'), /Domain/)
})

test('the other steps pass on what belongs to them', async () => {
  await ask('email', { email: 'you@example.com' })
  await ask('challenge', { chain: 'solana', address: 'abc' })
  await ask('prove', { id: 'i', signature: 's' }, { headers: { cookie: 'paytience_pass=mine' } })
  assert.deepEqual(
    calls.map((c) => [c.url.replace('https://referral.example', ''), c.body]),
    [
      ['/v1/emails', { email: 'you@example.com', source: 'app' }],
      ['/v1/wallets/challenge', { chain: 'solana', address: 'abc' }],
      ['/v1/wallets/prove', { id: 'i', signature: 's' }],
    ],
  )
  assert.equal(calls[2].headers['x-pass'], 'mine')
})

test('a no is passed on with its reason, and how long to wait', async () => {
  says(410, { error: { reason: 'code_used', message: 'for developers' } })
  const used = await ask('code', { email: 'a@b.co', code: 'X' })
  assert.deepEqual([used.status, used.data, used.cookie], [410, { reason: 'code_used' }, null])
  says(403, { error: { reason: 'not_yours' } })
  const given = await ask('code', { email: 'a@b.co', code: 'X' })
  assert.deepEqual([given.status, given.data, given.cookie], [403, { reason: 'not_yours' }, null])
  says(429, { error: { reason: 'busy' } }, { 'retry-after': '540' })
  const busy = await ask('code', { email: 'a@b.co', code: 'X' })
  assert.deepEqual([busy.status, busy.data, busy.headers.get('retry-after')], [429, { reason: 'busy' }, '540'])
})

test('our own mistakes are only "down" outside: a wrong key, an odd answer, no answer', async () => {
  says(401, { error: { reason: 'bad_key' } })
  assert.deepEqual((await ask('', undefined, { headers: { cookie: 'paytience_pass=p' } })).data, { reason: 'down' })
  assert.match(logged[0], /bad_key/)
  service(() => new Response('<html>'))
  assert.deepEqual((await ask('code', {})).data, { reason: 'down' })
  service(() => Promise.reject(new TypeError('failed')))
  const gone = await ask('code', {})
  assert.deepEqual([gone.status, gone.data, gone.cookie], [503, { reason: 'down' }, null])
  assert.ok(!logged.join().includes('secret-key'))
})

test('leaving takes the cookie away', async () => {
  const { data, cookie } = await ask('leave', {})
  assert.deepEqual(data, { in: false })
  assert.match(cookie!, /^paytience_pass=; Path=\/; Expires=Thu, 01 Jan 1970 .*Domain=paytience.app; Secure$/)
  assert.equal(calls.length, 0)
})

test('nothing else gets through', async () => {
  assert.equal((await ask('code', '{}', { headers: { 'content-type': 'text/plain' } })).status, 415) // a form on another site
  assert.equal((await ask('code')).status, 404) // GET
  for (const step of ['admin', 'invite', 'constructor', 'code/more', '../v1/admin/people']) assert.equal((await ask(step, {})).status, 404, step)
  assert.equal(calls.length, 0)
  await ask('email', 'not json')
  assert.deepEqual(calls[0].body, { source: 'app' }) // the service says what is missing
})
