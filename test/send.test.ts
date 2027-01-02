// Sending coins (src/lib/send.ts) against a made-up chain. The token accounts in mainnet-accounts.json
// are real ones, read from mainnet. Nothing here goes to a network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  createTransferCheckedWithFeeInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, type Connection } from '@solana/web3.js'
import {
  allOf, amountText, follow, NETWORK_FEE, prepare, prettyAmount, readAmount, readCoins, readMint, send, sendInstructions, tokenAccount,
  type Coin, type Plan,
} from '../src/lib/send.ts'

/* ---------- The made-up chain ---------- */

type Info = { data: Buffer; owner: PublicKey; lamports: number; executable: boolean }
const real = JSON.parse(readFileSync(new URL('./mainnet-accounts.json', import.meta.url), 'utf8')) as Record<string, { address: string; owner: string; data: string }>
const account = (owner: PublicKey, lamports: number, data = Buffer.alloc(0), executable = false): Info => ({ owner, lamports, data, executable })
const from = (name: string): Info => account(new PublicKey(real[name].owner), 1, Buffer.from(real[name].data, 'base64'))
const mintOf = (name: string) => new PublicKey(real[name].address)

const SOL = 1_000_000_000
const ME = Keypair.generate()
const FRIEND = Keypair.generate().publicKey
/** What an empty account and a token account cost on mainnet on 2 January 2027. */
const EMPTY = 329_600
const TOKEN_ACCOUNT = 754_475

let accounts: Map<string, Info>
let used: string[]
let dryRunError: unknown
let broadcasts: Uint8Array[]
/** What the chain says about a transaction at each look; the last answer stays. */
let statuses: (null | { confirmationStatus: string; err: unknown })[]
/** The newest final block at each look, and how far the node that is asked about the transaction lags behind it. */
let heights: number[]
let lag: number
let onBroadcast: () => void

let height = 0
const next = <T>(list: T[]) => (list.length > 1 ? list.shift()! : list[0])
const chain = {
  getMultipleAccountsInfo: async (keys: PublicKey[]) => keys.map((k) => accounts.get(k.toBase58()) ?? null),
  getSignaturesForAddress: async (key: PublicKey) => (used.includes(key.toBase58()) ? [{}] : []),
  simulateTransaction: async () => ({ value: { err: dryRunError } }),
  getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 150 }),
  getEpochInfo: async () => ({ blockHeight: (height = next(heights)), absoluteSlot: height + 1000 }),
  getSignatureStatuses: async () => ({ context: { slot: height + 1000 - lag }, value: [next(statuses)] }),
  sendRawTransaction: async (wire: Uint8Array) => { broadcasts.push(wire); onBroadcast() },
} as unknown as Connection

const put = (key: PublicKey, info: Info) => accounts.set(key.toBase58(), info)
/** A token account with an amount in it. */
function hold(owner: PublicKey, name: string, amount: bigint, state = 1) {
  const program = new PublicKey(real[name].owner)
  const data = Buffer.alloc(program.equals(TOKEN_PROGRAM_ID) ? 165 : 191)
  mintOf(name).toBuffer().copy(data, 0)
  owner.toBuffer().copy(data, 32)
  data.writeBigUInt64LE(amount, 64)
  data[108] = state
  if (data.length > 165) data[165] = 2
  put(tokenAccount(owner, { mint: mintOf(name), program }), account(program, 1, data))
}
const coin = async (symbol: string) => {
  const coins = await readCoins(chain, ME.publicKey, Object.keys(real).slice(1).map((s) => ({ mint: mintOf(s), symbol: s })))
  return coins.find((c) => c.symbol === symbol)!
}
const ask = async (symbol: string, amount: string, to: PublicKey | string = FRIEND) =>
  prepare(chain, { owner: ME.publicKey, coin: await coin(symbol), amount, to: to.toString() })
const refused = (about: string, words: RegExp) => (e: { about: string; message: string }) => e.about === about && words.test(e.message)

beforeEach(() => {
  accounts = new Map()
  used = []
  dryRunError = null
  broadcasts = []
  statuses = [{ confirmationStatus: 'confirmed', err: null }]
  heights = [100]
  lag = 0
  onBroadcast = () => {}
  for (const name of Object.keys(real).slice(1)) put(mintOf(name), from(name))
  put(ME.publicKey, account(SystemProgram.programId, 2 * SOL))
  put(FRIEND, account(SystemProgram.programId, SOL))
  hold(ME.publicKey, 'USDC', 1_500_250_000n)
  hold(ME.publicKey, 'NFLXon', 2_000_000_000n)
  hold(ME.publicKey, 'NVDAon', 1_234_567_891n)
  hold(ME.publicKey, 'NVDAx', 300_000_000n)
  hold(ME.publicKey, 'ANTHROPIC', 3_000_000_000n)
  hold(ME.publicKey, 'PAXG', 5_000_000n)
})

/* ---------- Coins and amounts ---------- */

test('the rules of real tokens are read from their own accounts', () => {
  const rules = (name: string) => readMint(from(name), from('clock'))
  assert.deepEqual(rules('USDC'), { decimals: 6, multiplier: 1, cut: null, stopped: null, accountSize: 165 })
  assert.deepEqual(rules('NFLXon'), { decimals: 9, multiplier: 10, cut: null, stopped: null, accountSize: 179 })
  assert.equal(rules('NVDAon').multiplier, 1.0028331738274692)
  assert.deepEqual(rules('NVDAx'), { decimals: 8, multiplier: 1.0028200945446666, cut: null, stopped: null, accountSize: 179 })
  assert.deepEqual(rules('ANTHROPIC'), { decimals: 9, multiplier: 10, cut: { basisPoints: 100n, most: 2n ** 64n - 1n }, stopped: null, accountSize: 191 })
  assert.deepEqual(rules('PAXG'), { decimals: 6, multiplier: 1, cut: { basisPoints: 0n, most: 0n }, stopped: null, accountSize: 187 })
})

test('a change that starts later does not count yet', () => {
  const early = from('clock')
  early.data.writeBigUInt64LE(0n, 16) // the epoch
  early.data.writeBigUInt64LE(1_700_000_000n, 32) // the time
  assert.equal(readMint(from('ANTHROPIC'), early).multiplier, 1)
  const mint = from('ANTHROPIC')
  const fee = 166 + 4 + mint.data.subarray(166).indexOf(Buffer.from([1, 0, 108, 0])) // its number and length
  mint.data.writeUInt16LE(25, fee + 88) // the older one
  assert.equal(readMint(mint, early).cut!.basisPoints, 25n)
  assert.equal(readMint(mint, from('clock')).cut!.basisPoints, 100n)
})

test('the wallet lists SOL first and only what it has', async () => {
  const coins = await readCoins(chain, ME.publicKey, [...Object.keys(real).slice(1), 'gone'].map((s) => ({ mint: s === 'gone' ? FRIEND : mintOf(s), symbol: s })))
  assert.deepEqual(coins.map((c) => [c.symbol, prettyAmount(c.balance, c)]), [
    ['SOL', '2'], ['USDC', '1,500.25'], ['NFLXon', '20'], ['NVDAon', '1.238065636'], ['NVDAx', '3.00846028'], ['ANTHROPIC', '30'], ['PAXG', '5'],
  ])
})

test('amounts are exact, in both directions', async () => {
  const usdc = await coin('USDC')
  assert.equal(readAmount('0.1', usdc), 100_000n)
  assert.equal(readAmount(' 1234567.890123 ', usdc), 1_234_567_890_123n)
  assert.equal(readAmount('.5', usdc), 500_000n)
  assert.equal(readAmount('2.', usdc), 2_000_000n)
  assert.equal(readAmount('1.2000000000', usdc), 1_200_000n)
  for (const bad of ['', '.', '1,000', '1.2.3', '-1', '1e3', 'ten', '0x10', '١']) assert.throws(() => readAmount(bad, usdc), refused('amount', /as a number/), bad)
  assert.throws(() => readAmount('1.0000001', usdc), refused('amount', /at most 6 digits/))
  assert.throws(() => readAmount('0.000', usdc), refused('amount', /above zero/))
  assert.equal(amountText(1n, usdc), '0.000001')
  assert.equal(amountText(0n, usdc), '0')
  assert.equal(amountText(1_234_500_000n, usdc), '1234.5')
  assert.equal(prettyAmount(1_234_567_890_123n, usdc), '1,234,567.890123')
  // More than a normal number can hold exactly.
  assert.equal(amountText(2n ** 64n - 1n, { decimals: 9, multiplier: 1 }), '18446744073.709551615')
})

test('a stock token that stands for several shares is typed and shown in shares', async () => {
  const netflix = await coin('NFLXon')
  assert.equal(amountText(netflix.balance, netflix), '20')
  assert.equal(readAmount('5', netflix), 500_000_000n)
  const nvidia = await coin('NVDAon')
  const one = readAmount('1', nvidia)
  assert.equal(amountText(one, nvidia), '1')
  assert.equal(one, 997_174_831n)
  // Typing everything one sees sends everything, with no crumbs left behind.
  assert.equal(readAmount(amountText(nvidia.balance, nvidia), nvidia), nvidia.balance)
})

/* ---------- The instructions, held against the official library ---------- */

const plain = (i: TransactionInstruction) => ({
  program: i.programId.toBase58(),
  data: Buffer.from(i.data).toString('hex'),
  keys: i.keys.map((k) => `${k.pubkey.toBase58()} ${k.isWritable} ${k.isSigner}`),
})

for (const [name, kept] of [['USDC', null], ['NFLXon', null], ['ANTHROPIC', 12_345n], ['PAXG', 0n]] as const) {
  test(`the instructions for ${name} are those of the official library`, async () => {
    const c = await coin(name)
    const { mint, program } = c.token!
    const [me, friend] = [ME.publicKey, FRIEND].map((owner) => getAssociatedTokenAddressSync(mint, owner, true, program))
    assert.equal(program.equals(name === 'USDC' ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID), true)
    const payer = Keypair.generate().publicKey
    const ours = sendInstructions({ owner: ME.publicKey, payer, to: FRIEND, coin: c, amount: 1_234_567n, kept })
    assert.deepEqual(ours.slice(2).map(plain), [
      createAssociatedTokenAccountIdempotentInstruction(payer, friend, FRIEND, mint, program),
      kept === null
        ? createTransferCheckedInstruction(me, mint, friend, ME.publicKey, 1_234_567n, c.decimals, [], program)
        : createTransferCheckedWithFeeInstruction(me, mint, friend, ME.publicKey, 1_234_567n, c.decimals, kept, [], program),
    ].map(plain))
    assert.deepEqual(ours.slice(0, 2).map((i) => i.programId), [ComputeBudgetProgram.programId, ComputeBudgetProgram.programId])
  })
}

/* ---------- Addresses ---------- */

test('a wrong address is refused before anything is asked', async () => {
  const wrong: [string, RegExp][] = [
    ['', /Paste the address/],
    ['0x52908400098527886E0F7030069857D2E4169EE7', /another network/],
    ['friend.sol', /Names/],
    ['hello', /not a Solana address/],
    [real.USDC.address.slice(2), /not a Solana address/],
    [`${real.USDC.address}1`, /not a Solana address/],
    [real.USDC.address.replace('E', '0'), /not a Solana address/],
    [ME.publicKey.toBase58(), /your own wallet/],
  ]
  for (const [to, words] of wrong) await assert.rejects(ask('SOL', '1', to), refused('to', words), to)
  assert.ok(await ask('SOL', '1', `  ${FRIEND.toBase58()}\n`))
})

test('an address that is no wallet is refused', async () => {
  const program = Keypair.generate().publicKey
  const deal = Keypair.generate().publicKey
  put(program, account(new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'), 1, Buffer.alloc(36), true))
  put(deal, account(program, 1, Buffer.alloc(100)))
  await assert.rejects(ask('SOL', '1', mintOf('USDC')), refused('to', /of a coin/))
  await assert.rejects(ask('SOL', '1', mintOf('ANTHROPIC')), refused('to', /of a coin/))
  for (const name of ['USDC', 'ANTHROPIC']) {
    hold(FRIEND, name, 1n)
    await assert.rejects(ask(name, '1', tokenAccount(FRIEND, (await coin(name)).token!)), refused('to', /account of one coin/))
  }
  await assert.rejects(ask('SOL', '1', program), refused('to', /belongs to a program/))
  await assert.rejects(ask('SOL', '1', deal), refused('to', /belongs to a program/))
  await assert.rejects(ask('SOL', '1', SystemProgram.programId.toBase58().replace(/1$/, '2')), refused('to', /Nobody can open|not a Solana/))
})

test('an address that no key can belong to is refused, unless it is a wallet already', async () => {
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from('vault')], FRIEND)
  await assert.rejects(ask('USDC', '1', vault), refused('to', /Nobody can open/))
  put(vault, account(SystemProgram.programId, SOL))
  assert.match((await ask('USDC', '1', vault)).warning!, /shared by several people/)
})

test('an address that was never used needs a second look', async () => {
  const stranger = Keypair.generate().publicKey
  assert.match((await ask('USDC', '1', stranger)).warning!, /never been used/)
  assert.match((await ask('SOL', '1', stranger)).warning!, /never been used/)
  used = [stranger.toBase58()] // a wallet that holds only other coins
  assert.equal((await ask('USDC', '1', stranger)).warning, null)
  assert.equal((await ask('USDC', '1')).warning, null)
})

/* ---------- SOL ---------- */

test('SOL: what leaves, what arrives and what it costs', async () => {
  const plan = await ask('SOL', '0.5')
  assert.deepEqual([plan.amount, plan.arrives, plan.fee, plan.opening, plan.solLeft], [500_000_000n, 500_000_000n, 15_000n, 0n, 1_500_000_000n - 15_000n])
  assert.equal(NETWORK_FEE, 15_000n)
})

test('SOL: all of it leaves exactly nothing', async () => {
  const sol = await coin('SOL')
  assert.equal(amountText(allOf(sol), sol), '1.999985')
  assert.equal((await ask('SOL', '1.999985')).solLeft, 0n)
  await assert.rejects(ask('SOL', '2'), refused('amount', /up to 1\.999985 SOL/))
  await assert.rejects(ask('SOL', '1.9999'), refused('amount', /would leave 0\.000085 SOL.*at least 0\.0003296 SOL/))
  assert.equal((await ask('SOL', '1.9996')).solLeft, 385_000n)
})

test('SOL: a wallet without any SOL has to get enough to exist', async () => {
  const stranger = Keypair.generate().publicKey
  await assert.rejects(ask('SOL', '0.0003', stranger), refused('amount', /at least 0\.0003296 SOL/))
  assert.ok(await ask('SOL', '0.0003296', stranger))
  assert.ok(await ask('SOL', '0.0003', FRIEND))
  await assert.rejects(ask('SOL', '0'), refused('amount', /above zero/))
})

/* ---------- Tokens ---------- */

test('a token: the receiver has an account already, or the sender opens one', async () => {
  const first = await ask('USDC', '10')
  assert.deepEqual([first.arrives, first.opening], [10_000_000n, BigInt(TOKEN_ACCOUNT)])
  hold(FRIEND, 'USDC', 0n)
  const second = await ask('USDC', '10')
  assert.deepEqual([second.opening, second.solLeft], [0n, BigInt(2 * SOL) - 15_000n])
  // An account for a token with more rules is bigger and costs more.
  assert.equal((await ask('ANTHROPIC', '1')).opening, BigInt((128 + 191) * 2575))
})

test('a token that keeps 1% of every transfer: less arrives, and the chain is held to it', async () => {
  const plan = await ask('ANTHROPIC', '10')
  const c = plan.coin
  assert.deepEqual([prettyAmount(plan.amount, c), prettyAmount(plan.arrives, c)], ['10', '9.9'])
  const transfer = plan.instructions.at(-1)!
  assert.deepEqual([...transfer.data.subarray(0, 2)], [26, 1]) // TransferCheckedWithFee
  assert.equal(transfer.data.readBigUInt64LE(11), 10_000_000n)
  await assert.rejects(ask('ANTHROPIC', '0.00000001'), refused('amount', /too little/))
  assert.equal((await ask('PAXG', '1')).arrives, 1_000_000n)
})

test('a token: more than there is, paused, frozen or under a new rule', async () => {
  await assert.rejects(ask('USDC', '1500.250001'), refused('amount', /You have 1,500\.25 USDC/))
  assert.ok(await ask('USDC', '1500.25'))

  const change = (name: string, extension: number, at: number) => {
    const mint = from(name)
    for (let i = 166; i < mint.data.length; i += 4 + mint.data.readUInt16LE(i + 2)) if (mint.data.readUInt16LE(i) === extension) { mint.data[i + 4 + at] = 1; break }
    put(mintOf(name), mint)
  }
  change('NFLXon', 26, 32)
  await assert.rejects(ask('NFLXon', '1'), refused('coin', /paused/))
  change('NVDAon', 14, 40)
  await assert.rejects(ask('NVDAon', '1'), refused('coin', /a rule for sending/))

  hold(FRIEND, 'PAXG', 0n, 2)
  await assert.rejects(ask('PAXG', '1'), refused('to', /frozen it in that wallet/))
  hold(ME.publicKey, 'PAXG', 5_000_000n, 2)
  await assert.rejects(ask('PAXG', '1'), refused('coin', /frozen it in your wallet/))
})

test('without SOL nothing can be sent, and it says how much is missing', async () => {
  accounts.delete(ME.publicKey.toBase58())
  // 0.000015 for the network, 0.000754475 for the account, 0.0003296 that has to stay: 0.001099075
  await assert.rejects(ask('USDC', '1'), refused('coin', /your wallet has no SOL\. Add at least 0\.0011 SOL/))
  hold(FRIEND, 'USDC', 0n)
  await assert.rejects(ask('USDC', '1'), refused('coin', /Add at least 0\.0004 SOL/))
  put(ME.publicKey, account(SystemProgram.programId, 15_000 + EMPTY - 1))
  await assert.rejects(ask('USDC', '1'), refused('coin', /has only 0\.000344599 SOL/))
  put(ME.publicKey, account(SystemProgram.programId, 15_000 + EMPTY))
  assert.ok(await ask('USDC', '1'))
  put(ME.publicKey, account(SystemProgram.programId, 15_000)) // down to nothing is allowed too
  assert.equal((await ask('USDC', '1')).solLeft, 0n)
})

test('what the network would refuse is not offered', async () => {
  dryRunError = { InstructionError: [3, { Custom: 17 }] }
  await assert.rejects(ask('USDC', '1'), refused('coin', /would refuse this.*Custom/))
})

/* ---------- Sending ---------- */

const now = async () => {}
/** What the page does: hand it to the network, then look what became of it. */
async function go(plan: Plan, signer = sign, on = chain) {
  const sent = await send(on, plan, signer)
  return { sent, outcome: await follow(on, sent, now) }
}
const sign = async (tx: Transaction) => { tx.sign(ME); return Transaction.from(tx.serialize()) }
/** A wallet app that puts something of its own into the transaction. */
const signWith = (change: (tx: Transaction) => void) => async (tx: Transaction) => { change(tx); tx.signatures = []; tx.sign(ME); return Transaction.from(tx.serialize()) }
const guard = () => new TransactionInstruction({ programId: new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'), keys: [], data: Buffer.from([1, 2, 3]) })

test('it arrives', async () => {
  const { outcome, sent } = await go(await ask('USDC', '1'))
  assert.equal(outcome, 'arrived')
  assert.equal(broadcasts.length, 1)
  const tx = Transaction.from(broadcasts[0])
  assert.equal(tx.verifySignatures(), true)
  assert.match(sent.signature, /^[1-9A-HJ-NP-Za-km-z]{80,90}$/)
  assert.deepEqual(sent.wire, broadcasts[0])
})

test('a wallet app may add its own checks, and exactly what it signed is sent on', async () => {
  const plan = await ask('USDC', '1')
  const withGuard = signWith((tx) => { tx.instructions = [guard(), ...tx.instructions, guard()] })
  assert.equal((await go(plan, withGuard)).outcome, 'arrived')
  assert.equal(Transaction.from(broadcasts[0]).instructions.length, plan.instructions.length + 2)
  // A fee of its own, too.
  const otherFee = signWith((tx) => { tx.instructions[1] = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 9 }) })
  assert.equal((await go(plan, otherFee)).outcome, 'arrived')
})

test('a changed transfer is never sent', async () => {
  const plan = await ask('USDC', '1')
  const other = sendInstructions({ owner: ME.publicKey, payer: ME.publicKey, to: Keypair.generate().publicKey, coin: plan.coin, amount: plan.amount, kept: null })
  const more = sendInstructions({ owner: ME.publicKey, payer: ME.publicKey, to: FRIEND, coin: plan.coin, amount: plan.amount + 1n, kept: null })
  for (const change of [
    (tx: Transaction) => { tx.instructions = other },
    (tx: Transaction) => { tx.instructions = more },
    (tx: Transaction) => { tx.instructions.pop() },
    (tx: Transaction) => { tx.instructions.push(tx.instructions.at(-1)!) },
  ]) await assert.rejects(send(chain, plan, signWith(change)), /changed the transfer/)
  assert.equal(broadcasts.length, 0)
})

test('whoever does not sign sends nothing', async () => {
  const no = async () => { throw new Error('User rejected the request.') }
  await assert.rejects(send(chain, await ask('SOL', '1'), no), /rejected/)
  await assert.rejects(send(chain, await ask('SOL', '1'), async (tx) => tx)) // not signed at all
  assert.equal(broadcasts.length, 0)
})

test('the node tries it out first and refuses: not sent', async () => {
  onBroadcast = () => { throw new Error('Simulation failed. \nMessage: Transaction simulation failed: Error processing Instruction 3: custom program error: 0x1.') }
  await assert.rejects(send(chain, await ask('USDC', '1'), sign), refused('coin', /was not sent/))
  assert.equal(broadcasts.length, 1)
})

test('an error while sending proves nothing: it keeps looking, and sends the same one again', async () => {
  for (const trouble of ['fetch failed', 'Simulation failed. \nMessage: Node is behind by 42 slots.', 'Simulation failed. \nMessage: Transaction simulation failed: Blockhash not found.', 'Simulation failed. \nMessage: Transaction simulation failed: This transaction has already been processed.']) {
    broadcasts = []
    onBroadcast = () => { if (broadcasts.length === 1) throw new Error(trouble) }
    statuses = [null, null, null, { confirmationStatus: 'processed', err: null }, { confirmationStatus: 'confirmed', err: null }]
    assert.equal((await go(await ask('USDC', '1'))).outcome, 'arrived', trouble)
    assert.equal(broadcasts.length, 2)
    assert.deepEqual(broadcasts[0], broadcasts[1])
  }
})

test('"not sent" only once the last block that could take it is final', async () => {
  statuses = [null]
  heights = [100, 149, 150, 151]
  const { outcome, sent } = await go(await ask('USDC', '1'))
  assert.equal(outcome, 'not sent')
  assert.equal(heights.length, 1)
  assert.equal(sent.lastBlock, 150)
  // A node that lags behind does not know about it yet. That is no proof.
  lag = 1
  assert.equal(await follow(chain, sent, now), 'unknown')
  lag = 0
  // It may still turn up at the very last look.
  statuses = [null, null, { confirmationStatus: 'finalized', err: null }]
  heights = [100, 149, 151]
  assert.equal((await go(await ask('USDC', '1'))).outcome, 'arrived')
})

test('the chain carried it out and it failed', async () => {
  statuses = [{ confirmationStatus: 'confirmed', err: { InstructionError: [3, 'Custom'] } }]
  assert.equal((await go(await ask('USDC', '1'))).outcome, 'failed')
})

test('out of reach: "unknown", never "not sent", and it can be asked again', async () => {
  const plan: Plan = await ask('USDC', '1')
  const away = { ...chain, getEpochInfo: async () => { throw new Error('fetch failed') } } as unknown as Connection
  const { outcome, sent } = await go(plan, sign, away)
  assert.equal(outcome, 'unknown')
  assert.equal(await follow(chain, sent, now), 'arrived')
})

test('a wallet app that took a newer blockhash also moves the last block', async () => {
  const blocks = [150, 400]
  const later = { ...chain, getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: blocks.shift()! }) } as unknown as Connection
  const fresh = signWith((tx) => { tx.recentBlockhash = Keypair.generate().publicKey.toBase58() })
  assert.equal((await send(later, await ask('SOL', '1'), fresh)).lastBlock, 400)
})

test('a coin keeps its exact balance', async () => {
  const all: Coin = await coin('NVDAon')
  assert.equal(allOf(all), 1_234_567_891n)
  assert.equal(held(await ask('NVDAon', amountText(all.balance, all))), 1_234_567_891n)
})
const held = (plan: Plan) => plan.instructions.at(-1)!.data.readBigUInt64LE(1)
