/**
 * Sending coins out of the wallet: what is in it, whether an address can be trusted with money,
 * the transaction itself, and what became of it.
 *
 * The phone app has the same file (mobileapp-paytience, src/live/send.ts), so a change here belongs
 * there too. It does not have @solana/spl-token, which is why the token instructions are written out
 * here; test/send.test.ts holds them against that library.
 *
 * Amounts are whole numbers of a coin's smallest unit from start to end, so nothing gets rounded.
 * Every rule (what an account costs, a token's own fee, frozen, paused) is read from the chain.
 */
import { Buffer } from 'buffer'
import { getBase58Decoder } from '@solana/kit'
import {
  ComputeBudgetProgram,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
  type AccountInfo,
  type Connection,
} from '@solana/web3.js'

const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const TOKEN_2022_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
const ASSOCIATED_TOKEN_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const isTokenProgram = (key: PublicKey) => key.equals(TOKEN_PROGRAM) || key.equals(TOKEN_2022_PROGRAM)

/**
 * We always name our own limit and price for the computing, for two reasons: a small extra fee gets
 * a send through when the network is busy, and a wallet app then does not add a fee of its own, so
 * the fee people see is the fee they pay. The limit leaves room for a wallet app's safety checks.
 */
const COMPUTE_LIMIT = 200_000
const COMPUTE_PRICE = 50_000 // millionths of a lamport per unit
/** 5000 lamports per signature, and there is one, plus the extra fee from above. */
export const NETWORK_FEE = 5_000n + (BigInt(COMPUTE_LIMIT) * BigInt(COMPUTE_PRICE)) / 1_000_000n

type Account = AccountInfo<Buffer> | null
type Token = { mint: PublicKey; program: PublicKey }

export type Coin = {
  symbol: string
  /** null for SOL, which is not a token. */
  token: Token | null
  /** What the wallet holds, in the smallest unit. */
  balance: bigint
  decimals: number
  /** One stock token can stand for several shares. Wallets show, and people type, the shares. */
  multiplier: number
}

/** Why it can't be sent, in words for the person, and what it is about. Nothing has been sent. */
export class Refusal extends Error {
  readonly about: 'coin' | 'amount' | 'to'
  constructor(about: 'coin' | 'amount' | 'to', message: string) {
    super(message)
    this.about = about
  }
}

/* ---------- Reading accounts ---------- */

const u16 = (data: Uint8Array, at: number) => data[at] | (data[at + 1] << 8)
const u64 = (data: Uint8Array, at: number) => {
  let n = 0n
  for (let i = 7; i >= 0; i--) n = (n << 8n) | BigInt(data[at + i])
  return n
}
const f64 = (data: Uint8Array, at: number) => new DataView(data.buffer, data.byteOffset + at, 8).getFloat64(0, true)
const u64le = (n: bigint) => Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(8 * i)) & 0xffn))

async function accounts(connection: Connection, keys: PublicKey[]): Promise<Account[]> {
  const found: Account[] = []
  // A node answers for 100 accounts at a time.
  for (let i = 0; i < keys.length; i += 100) found.push(...(await connection.getMultipleAccountsInfo(keys.slice(i, i + 100), 'confirmed')))
  return found
}

/** The account in which a wallet keeps one token. */
export const tokenAccount = (owner: PublicKey, { mint, program }: Token) =>
  PublicKey.findProgramAddressSync([owner.toBytes(), program.toBytes(), mint.toBytes()], ASSOCIATED_TOKEN_PROGRAM)[0]

const isOpen = (account: Account): account is AccountInfo<Buffer> => !!account && isTokenProgram(account.owner) && account.data.length >= 165
const isFrozen = (account: Account) => isOpen(account) && account.data[108] === 2
const held = (account: Account) => (isOpen(account) ? u64(account.data, 64) : 0n)

/** The extensions of Token-2022 that change how a token is sent, by their number on the chain. */
const TRANSFER_FEE = 1
const TRANSFER_HOOK = 14
const SCALED_AMOUNT = 25
const PAUSABLE = 26

type Mint = {
  decimals: number
  multiplier: number
  /** What the token keeps of every transfer, in hundredths of a percent, and the most it keeps. */
  cut: { basisPoints: bigint; most: bigint } | null
  stopped: 'paused' | 'hook' | null
  /** How big an account for this token is. That decides what opening one costs. */
  accountSize: number
}

/** A token's rules as they are right now. Some change at a time set in advance, hence the clock. */
export function readMint({ data, owner }: AccountInfo<Buffer>, clock: AccountInfo<Buffer>): Mint {
  const epoch = u64(clock.data, 16)
  const now = u64(clock.data, 32)
  // Both token programs share the first 165 bytes. Then comes one byte for the kind of account, and
  // the extensions: number, length, content.
  const extensions = new Map<number, number>()
  for (let at = 166; at + 4 <= data.length; at += 4 + u16(data, at + 2)) extensions.set(u16(data, at), at + 4)

  const fee = extensions.get(TRANSFER_FEE)
  const hook = extensions.get(TRANSFER_HOOK)
  const scaled = extensions.get(SCALED_AMOUNT)
  const pausable = extensions.get(PAUSABLE)

  // The older fee counts until the epoch in which the newer one starts.
  const feeAt = fee === undefined ? null : fee + (epoch >= u64(data, fee + 90) ? 90 : 72)
  const multiplierAt = scaled === undefined ? null : scaled + (now >= u64(data, scaled + 40) ? 48 : 32)
  const paused = pausable !== undefined && data[pausable + 32] === 1
  const hooked = hook !== undefined && data.slice(hook + 32, hook + 64).some((byte) => byte !== 0)
  return {
    decimals: data[44],
    multiplier: multiplierAt === null ? 1 : f64(data, multiplierAt),
    cut: feeAt === null ? null : { most: u64(data, feeAt + 8), basisPoints: BigInt(u16(data, feeAt + 16)) },
    stopped: paused ? 'paused' : hooked ? 'hook' : null,
    accountSize: owner.equals(TOKEN_PROGRAM) ? 165 : 170 + (fee === undefined ? 0 : 12) + (hook === undefined ? 0 : 5) + (pausable === undefined ? 0 : 4),
  }
}

/**
 * What is in the wallet: SOL, and of the `listed` tokens those it has. Only the chain is asked, so
 * people can get at their money even when our own servers are down.
 */
export async function readCoins(connection: Connection, owner: PublicKey, listed: { mint: PublicKey; symbol: string }[]): Promise<Coin[]> {
  const [clock, ...mints] = await accounts(connection, [SYSVAR_CLOCK_PUBKEY, ...listed.map((l) => l.mint)])
  const tokens = listed.flatMap(({ mint, symbol }, i) => {
    const info = mints[i]
    if (!clock || !info || !isTokenProgram(info.owner)) return []
    const { decimals, multiplier } = readMint(info, clock)
    return [{ symbol, token: { mint, program: info.owner }, decimals, multiplier }]
  })
  const [mine, ...theirs] = await accounts(connection, [owner, ...tokens.map((t) => tokenAccount(owner, t.token))])
  const coins: Coin[] = [
    { symbol: 'SOL', token: null, decimals: 9, multiplier: 1, balance: BigInt(mine?.lamports ?? 0) },
    ...tokens.map((t, i) => ({ ...t, balance: held(theirs[i]) })),
  ]
  return coins.filter((c) => c.balance > 0n)
}

/* ---------- Amounts ---------- */

/** A double is a whole number over a power of two, so it can be calculated with exactly. */
function fraction(x: number): [bigint, bigint] {
  let below = 1n
  for (; !Number.isInteger(x); x *= 2) below *= 2n
  return [BigInt(x), below]
}

type Shown = Pick<Coin, 'decimals' | 'multiplier'>
const toShown = (units: bigint, { multiplier }: Shown) => {
  const [above, below] = fraction(multiplier)
  return (units * above) / below
}

/** 1234500000n of a coin with 6 decimals is '1234.5'. */
export function amountText(units: bigint, coin: Shown): string {
  const digits = toShown(units, coin).toString().padStart(coin.decimals + 1, '0')
  const point = digits.length - coin.decimals
  const behind = digits.slice(point).replace(/0+$/, '')
  return digits.slice(0, point) + (behind && `.${behind}`)
}

/** The same with commas, to read: '1,234.5'. */
export const prettyAmount = (units: bigint, coin: Shown) => amountText(units, coin).replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ','))

const SOL: Shown = { decimals: 9, multiplier: 1 }
export const prettySol = (lamports: bigint) => prettyAmount(lamports, SOL)

/** "All" of a coin. Of SOL, the network fee has to stay behind. */
export const allOf = (coin: Coin) => (coin.token ? coin.balance : coin.balance > NETWORK_FEE ? coin.balance - NETWORK_FEE : 0n)

/** What a person typed, in the coin's smallest unit. Refuses what can be read in two ways, like 1,000.5. */
export function readAmount(text: string, coin: Coin): bigint {
  const match = /^(\d*)\.?(\d*)$/.exec(text.trim())
  const behind = match?.[2].replace(/0+$/, '') ?? ''
  if (!match || !(match[1] + match[2])) throw new Refusal('amount', 'Type the amount as a number, like 12.5.')
  if (behind.length > coin.decimals) throw new Refusal('amount', `${coin.symbol} has at most ${coin.decimals} digits after the point.`)
  const shown = BigInt(match[1] + behind.padEnd(coin.decimals, '0'))
  if (shown === 0n) throw new Refusal('amount', 'Type an amount above zero.')
  // Whoever types all they see means all there is, also where the multiplied amount hides a rest.
  const all = allOf(coin)
  if (shown === toShown(all, coin)) return all
  const [above, below] = fraction(coin.multiplier)
  return (shown * below + above - 1n) / above
}

/* ---------- The transaction ---------- */

const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })

/**
 * Opens the receiver's account for a token. If it is open already, this only checks that it really
 * belongs to them, so it is always part of a send.
 */
const openInstruction = (payer: PublicKey, to: PublicKey, token: Token) =>
  new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM,
    keys: [meta(payer, true, true), meta(tokenAccount(to, token), true), meta(to), meta(token.mint), meta(SystemProgram.programId), meta(token.program)],
    data: Buffer.from([1]),
  })

/** TransferChecked. For a token that keeps a part: TransferCheckedWithFee, which the chain refuses if that part is not the one people saw. */
const transferInstruction = (owner: PublicKey, to: PublicKey, token: Token, amount: bigint, decimals: number, kept: bigint | null) =>
  new TransactionInstruction({
    programId: token.program,
    keys: [meta(tokenAccount(owner, token), true), meta(token.mint), meta(tokenAccount(to, token), true), meta(owner, false, true)],
    data: Buffer.from(kept === null ? [12, ...u64le(amount), decimals] : [26, 1, ...u64le(amount), decimals, ...u64le(kept)]),
  })

/** `payer` pays the network and opens the account. Today that is always the sender. */
export function sendInstructions({ owner, payer, to, coin, amount, kept }: { owner: PublicKey; payer: PublicKey; to: PublicKey; coin: Coin; amount: bigint; kept: bigint | null }) {
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: COMPUTE_PRICE }),
    ...(coin.token
      ? [openInstruction(payer, to, coin.token), transferInstruction(owner, to, coin.token, amount, coin.decimals, kept)]
      : [SystemProgram.transfer({ fromPubkey: owner, toPubkey: to, lamports: amount })]),
  ]
}

function transactionOf({ payer, instructions }: Pick<Plan, 'payer' | 'instructions'>, blockhash: string): Transaction {
  const tx = new Transaction()
  tx.feePayer = payer
  tx.recentBlockhash = blockhash
  return tx.add(...instructions)
}

/* ---------- Checking a send ---------- */

/** Everything a person has to see before they say yes, and what is then signed. */
export type Plan = {
  coin: Coin
  to: PublicKey
  /** What leaves the wallet, and what arrives: less, when the token keeps a part of every transfer. */
  amount: bigint
  arrives: bigint
  /** In lamports, from the wallet's SOL: the network fee, and opening the receiver's account for this token. */
  fee: bigint
  opening: bigint
  solLeft: bigint
  /** What the person has to confirm about the address first. */
  warning: string | null
  payer: PublicKey
  instructions: TransactionInstruction[]
}

function readAddress(text: string): PublicKey {
  const typed = text.trim()
  if (!typed) throw new Refusal('to', 'Paste the address of the wallet that gets it.')
  try {
    return new PublicKey(typed)
  } catch {
    if (/^0x/i.test(typed)) throw new Refusal('to', 'This is an address of another network, like Ethereum. Only a Solana address works here.')
    if (/\.\w+$/.test(typed)) throw new Refusal('to', "Names don't work here. Paste the full Solana address.")
    throw new Refusal('to', 'This is not a Solana address. A character may be missing or wrong: copy it again.')
  }
}

/** Refuses an address that money could not be taken out of again. */
function checkAddress(to: PublicKey, account: Account) {
  if (!account) {
    // Every wallet address is a point on a curve. About half of all typing mistakes are not.
    if (!PublicKey.isOnCurve(to.toBytes())) throw new Refusal('to', 'Nobody can open this address, so money sent there would be lost. Copy the address again.')
  } else if (isTokenProgram(account.owner)) {
    const isMint = account.data.length === 82 || account.data[165] === 1
    throw new Refusal('to', isMint ? 'This is the address of a coin, not of a wallet.' : 'This is the account of one coin, not a wallet. Ask for the address of the wallet.')
  } else if (account.executable || !account.owner.equals(SystemProgram.programId) || account.data.length > 0) {
    throw new Refusal('to', 'This address belongs to a program, not to a wallet. Money sent there would be lost.')
  }
}

const isNew = async (connection: Connection, to: PublicKey) => (await connection.getSignaturesForAddress(to, { limit: 1 }, 'confirmed')).length === 0

/** Lets the network try it out without carrying it out, and without a signature. */
async function dryRun(connection: Connection, plan: Pick<Plan, 'payer' | 'instructions'>) {
  const message = transactionOf(plan, PublicKey.default.toBase58()).compileMessage()
  const { value } = await connection.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' })
  if (value.err) throw new Refusal('coin', `The network would refuse this, so it can't be sent right now. (${JSON.stringify(value.err)})`)
}

/**
 * Takes what a person typed, checks it against the chain and works out what it costs. Throws a
 * `Refusal` when it can't be done, and any other error when the network did not answer.
 */
export async function prepare(connection: Connection, { owner, coin, ...typed }: { owner: PublicKey; coin: Coin; amount: string; to: string }): Promise<Plan> {
  const amount = readAmount(typed.amount, coin)
  const to = readAddress(typed.to)
  if (to.equals(owner)) throw new Refusal('to', 'This is the address of your own wallet.')

  const { token, symbol } = coin
  const keys = [SYSVAR_CLOCK_PUBKEY, SYSVAR_RENT_PUBKEY, owner, to, ...(token ? [token.mint, tokenAccount(owner, token), tokenAccount(to, token)] : [])]
  const [clock, rent, mine, theirs, mintInfo = null, from = null, into = null] = await accounts(connection, keys)
  if (!clock || !rent || (token && !mintInfo)) throw new Error('The network gave an incomplete answer.')
  checkAddress(to, theirs)

  /** An account on Solana is empty, or holds at least this much SOL for its size. */
  const least = (bytes: number) => BigInt(Math.ceil((128 + bytes) * Number(u64(rent.data, 0)) * f64(rent.data, 8)))

  let arrives = amount
  let opening = 0n
  let kept: bigint | null = null
  if (token && mintInfo) {
    const mint = readMint(mintInfo, clock)
    if (mint.stopped === 'paused') throw new Refusal('coin', `The company behind ${symbol} has paused it. Nobody can send it until they switch it on again.`)
    if (mint.stopped === 'hook') throw new Refusal('coin', `The company behind ${symbol} has added a rule for sending that PAYtience can't follow yet.`)
    if (isFrozen(from)) throw new Refusal('coin', `The company behind ${symbol} has frozen it in your wallet. Only they can change that.`)
    if (isFrozen(into)) throw new Refusal('to', `The company behind ${symbol} has frozen it in that wallet, so it can't receive any.`)
    if (amount > held(from)) throw new Refusal('amount', `You have ${prettyAmount(held(from), coin)} ${symbol}.`)
    if (mint.cut) {
      const part = (amount * mint.cut.basisPoints + 9_999n) / 10_000n
      kept = part > mint.cut.most ? mint.cut.most : part
      arrives = amount - kept
    }
    if (arrives <= 0n) throw new Refusal('amount', 'This is too little to send.')
    if (!isOpen(into)) opening = least(mint.accountSize)
  } else if (!theirs && amount < least(0)) {
    throw new Refusal('amount', `This address holds no SOL yet, so the network wants it to get at least ${prettySol(least(0))} SOL.`)
  }

  const sol = BigInt(mine?.lamports ?? 0)
  const cost = NETWORK_FEE + opening
  const solLeft = sol - cost - (token ? 0n : amount)
  if (solLeft < 0n || (solLeft > 0n && solLeft < least(0))) {
    if (token) {
      // Rounded up to a number that is easy to read.
      const missing = ((cost + least(0) - sol + 99_999n) / 100_000n) * 100_000n
      throw new Refusal('coin', `Sending costs a little SOL, and your wallet has ${sol ? `only ${prettySol(sol)}` : 'no'} SOL. Add at least ${prettySol(missing)} SOL to it first.`)
    }
    if (solLeft < 0n) throw new Refusal('amount', `You can send up to ${amountText(allOf({ ...coin, balance: sol }), SOL)} SOL. The rest is for the network fee.`)
    throw new Refusal('amount', `This would leave ${prettySol(solLeft)} SOL, which is too little for the network. Send all of it, or leave at least ${prettySol(least(0))} SOL.`)
  }

  const instructions = sendInstructions({ owner, payer: owner, to, coin, amount, kept })
  // An address without SOL may still be somebody's wallet: one that holds only other coins.
  const [unused] = await Promise.all([theirs ? false : isNew(connection, to), dryRun(connection, { payer: owner, instructions })])
  const warning = unused
    ? 'This address has never been used. If one character is wrong, the money is lost for good.'
    : PublicKey.isOnCurve(to.toBytes())
      ? null
      : 'This address is shared by several people or belongs to an app. Only send there if its owner asked you to.'
  return { coin, to, amount, arrives, fee: NETWORK_FEE, opening, solLeft, warning, payer: owner, instructions }
}

/* ---------- Sending ---------- */

/** A signed transaction on its way, and the last block that can still take it. */
export type Sent = { signature: string; wire: Uint8Array; lastBlock: number }

/**
 * A wallet app may add safety checks of its own before it signs, and wants exactly that to be sent
 * on. That is fine as long as our part is still in it, unchanged and only once.
 */
function keepsOurPart(signed: Transaction, { payer, instructions }: Plan): boolean {
  const same = (a: TransactionInstruction, b: TransactionInstruction) =>
    a.programId.equals(b.programId) &&
    a.data.length === b.data.length &&
    a.data.every((byte, i) => byte === b.data[i]) &&
    a.keys.length === b.keys.length &&
    a.keys.every((k, i) => k.pubkey.equals(b.keys[i].pubkey))
  const ours = instructions.filter((i) => !i.programId.equals(ComputeBudgetProgram.programId))
  return !!signed.feePayer?.equals(payer) && ours.every((o) => signed.instructions.filter((s) => same(o, s)).length === 1)
}

/**
 * Signs, and hands it to the network. If this throws, nothing was sent. Once the network may have
 * it, this never throws: what became of it is for `follow` to find out.
 */
export async function send(connection: Connection, plan: Plan, sign: (tx: Transaction) => Promise<Transaction>): Promise<Sent> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
  const signed = await sign(transactionOf(plan, blockhash))
  if (!keepsOurPart(signed, plan)) throw new Refusal('coin', 'Your wallet app changed the transfer, so it was not sent.')
  // A wallet app that took a newer blockhash also moved the last block.
  const lastBlock = signed.recentBlockhash === blockhash ? lastValidBlockHeight : (await connection.getLatestBlockhash('confirmed')).lastValidBlockHeight
  const wire = signed.serialize() // also checks the signature
  try {
    await connection.sendRawTransaction(wire, { preflightCommitment: 'confirmed' })
  } catch (e) {
    // The node tries it out first. If that fails it goes no further. After any other error it may have.
    const why = e instanceof Error ? e.message : String(e)
    if (/transaction simulation failed/i.test(why) && !/blockhash not found|already been processed/i.test(why)) {
      throw new Refusal('coin', 'The network refused it, so it was not sent. Something may have changed: check the amount and try again.')
    }
  }
  return { signature: getBase58Decoder().decode(signed.signature!), wire, lastBlock }
}

/** `not sent` is certain and may be tried again. After `unknown` the money may well have moved. */
export type Outcome = 'arrived' | 'failed' | 'not sent' | 'unknown'

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/**
 * Looks at the chain until it is decided. May be asked again after `unknown`. Never throws, because
 * an error here says nothing about the money.
 */
export async function follow(connection: Connection, { signature, wire, lastBlock }: Sent, pause = wait): Promise<Outcome> {
  for (let look = 1; look <= 100; look++) {
    try {
      const { blockHeight = 0, absoluteSlot } = await connection.getEpochInfo('finalized')
      const { context, value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return status.err ? 'failed' : 'arrived'
      // What is not on the chain once its last block is final never will be. Two nodes may have
      // answered, so the second one has to know at least as much of the chain as the first.
      if (!status && blockHeight > lastBlock && context.slot >= absoluteSlot) return 'not sent'
      // A busy node may have dropped it. The same transaction can never be carried out twice.
      if (!status && look % 2 === 0) await connection.sendRawTransaction(wire, { skipPreflight: true, maxRetries: 0 })
    } catch {
      /* the network is out of reach for a moment: look again */
    }
    await pause(1500)
  }
  return 'unknown'
}
