// What the pages offer: the launch list can be opened, some more are "Coming soon", and nothing else is shown.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { LAUNCH, SOON, assetName, categoryOf, iconFor, stateOf } from '../src/data/markets.ts'

const listed = { tradable: true, mint: 'So11111111111111111111111111111111111111112' }
/** Ondo's tokens of the four shares on the launch list, which has the ones of xStocks. */
const ONDO_TWINS = ['GOOGLon', 'NVDAon', 'SPYon', 'QQQon']

test('the launch list is these eight, in this order', () => {
  assert.deepEqual(LAUNCH, ['WBTC', 'WETH', 'SOL', 'HYPE', 'GOOGLx', 'NVDAx', 'SPYx', 'QQQx'])
})

test('no asset is on both lists, or on one of them twice', () => {
  const all = [...LAUNCH, ...SOON]
  assert.equal(new Set(all).size, all.length)
})

test('a launch asset opens once it is listed on chain and a market maker trades it', () => {
  assert.equal(stateOf('NVDAx', listed), 'open')
  assert.equal(stateOf('NVDAx', { tradable: false, mint: null }), 'waiting') // priced, but not listed
  assert.equal(stateOf('NVDAx', { tradable: true, mint: null }), 'waiting')
  assert.equal(stateOf('NVDAx'), 'waiting') // no market maker has it
  assert.equal(stateOf('SOL', { tradable: true, mint: null }), 'open') // SOL has no mint
  assert.equal(stateOf('SOL', undefined), 'waiting')
})

test('any other asset stays closed, whatever the backend says', () => {
  for (const asset of SOON) assert.equal(stateOf(asset, listed), 'soon', asset)
  for (const asset of [...ONDO_TWINS, 'SOMETHINGNEW', 'nvdax', '']) assert.equal(stateOf(asset, listed), 'none', asset)
})

test('each share is shown once: the token of xStocks, not the one of Ondo', () => {
  const names = [...LAUNCH, ...SOON].map(assetName)
  assert.equal(new Set(names).size, names.length)
  for (const asset of ONDO_TWINS) assert.ok(LAUNCH.includes(asset.replace(/on$/, 'x')), asset)
})

test('an old order in one of Ondo\'s four still has its icon on the Dashboard', () => {
  for (const asset of ONDO_TWINS) assert.ok(existsSync(`public${iconFor(asset)}`), asset)
})

test('every asset has a name, an icon and its place', () => {
  for (const asset of [...LAUNCH, ...SOON]) {
    assert.notEqual(assetName(asset), asset, `${asset} has no name`)
    const icon = iconFor(asset)
    assert.ok(icon.startsWith('https://prestocks.com/') || existsSync(`public${icon}`), `${asset} has no icon`)
  }
  const place = (c: string) => LAUNCH.filter((a) => categoryOf(a) === c)
  assert.deepEqual(place('crypto'), ['WBTC', 'WETH', 'SOL', 'HYPE'])
  assert.deepEqual(place('stocks'), ['GOOGLx', 'NVDAx'])
  assert.deepEqual(place('etf'), ['SPYx', 'QQQx'])
  assert.deepEqual(SOON.filter((a) => categoryOf(a) === 'crypto'), ['PAXG', 'SKR'])
  assert.equal(SOON.filter((a) => categoryOf(a) === 'prestocks').length, 8)
})
