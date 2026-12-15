/**
 * The asset page's Pro view: CoinGecko data laid next to the order form, for the price and
 * date being picked. A year of prices with your price drawn on it, a backtest of the same
 * commitment, the quote's implied volatility against how the asset actually moved, and the
 * Solana pools it trades in, plus a one-line summary under the yield. Simple view shows none of it.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { fmtNum, fmtPrice, type OptionType } from '../data/markets'
import { backtest, priceImpact, realizedVol, useCoinGecko, type CgAsset } from '../lib/coingecko'
import type { BoardCell } from '../lib/mm'

/* ---------- The Simple / Pro switch, remembered between visits ---------- */

export type View = 'simple' | 'pro'
const VIEW_KEY = 'paytience.view'

export function useView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => (typeof localStorage !== 'undefined' && localStorage.getItem(VIEW_KEY) === 'pro' ? 'pro' : 'simple'))
  const set = (v: View) => { setView(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* private mode */ } }
  return [view, set]
}

export function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <div className="view-switch" role="group" aria-label="View">
      {(['simple', 'pro'] as const).map((v) => (
        <button key={v} type="button" aria-pressed={view === v} className={view === v ? 'is-active' : ''} onClick={() => onChange(v)}>
          {v === 'simple' ? 'Simple' : 'Pro'}
        </button>
      ))}
    </div>
  )
}

/* ---------- Shared inputs and the numbers both views use ---------- */

export type ProInput = {
  asset: string
  underlying: string | null
  type: OptionType
  /** PAYtience's reference price: the market maker's spot. */
  spot: number | null
  expiryTs: number | null
  /** The price picked; the nearest one to spot stands in until there is one. */
  strike: number | null
  cells: BoardCell[]
  /** The market maker's ~30-day implied vol, and whether it is a flat synthetic one. */
  deskVol: number | null
  synthetic: boolean
  venue: string | null
  /** What is being locked, in USD: sizes the liquidity check. */
  notionalUsd: number | null
}

const DAY = 86_400_000
const pct = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(d)}%`
const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const usd = (x: number) => (x >= 1e6 ? `$${(x / 1e6).toFixed(2)}M` : x >= 1e4 ? `$${(x / 1e3).toFixed(1)}k` : `$${fmtNum(x, 0)}`)

function useModel(p: ProInput) {
  const cg = useCoinGecko(p.asset, p.underlying)
  const cell = p.cells.find((c) => c.fixed_price === p.strike) ?? p.cells[0] ?? null
  const strike = cell?.fixed_price ?? null
  const days = p.expiryTs ? Math.max(1, Math.ceil((p.expiryTs * 1000 - Date.now()) / DAY)) : null
  const prices = cg?.prices ?? null
  const moneyness = strike !== null && p.spot ? strike / p.spot : null
  const bt = useMemo(
    () => (prices && moneyness && days && cell ? backtest(prices, { type: p.type, moneyness, days, premium: cell.yield_pct / 100 }) : null),
    [prices, moneyness, days, cell, p.type],
  )
  return { cg, cell, strike, days, prices, moneyness, bt, picked: p.strike !== null }
}

/** Attribution, on everything that shows CoinGecko data. */
const ByCoinGecko = ({ cg }: { cg?: CgAsset | null }) => (
  <a className="cg-attr" href={cg?.coin?.url ?? 'https://www.coingecko.com'} target="_blank" rel="noopener noreferrer">
    Data by CoinGecko
  </a>
)

/* ---------- One line under the yield (Pro view) ---------- */

export function RiskLine(p: ProInput) {
  const { cg, bt, days, strike, picked, moneyness } = useModel(p)
  if (!picked || !bt || !days || strike === null || !moneyness) return null
  const share = bt.exercised / bt.windows
  const dist = Math.abs(moneyness - 1) * 100
  return (
    <p className="risk-line">
      Past year: {p.type === 'call' ? 'selling' : 'buying'} {p.asset} {fmtNum(dist, 1)}% {moneyness >= 1 ? 'above' : 'below'} the price, {days} days out, was
      {' '}exercised <b>{Math.round(share * 100)}%</b> of the time ({bt.exercised} of {bt.windows} windows). <ByCoinGecko cg={cg} />
    </p>
  )
}

/* ---------- Pro view ---------- */

function Card({ title, cg, children }: { title: string; cg?: CgAsset | null; children: ReactNode }) {
  return (
    <section className="pro-card">
      <header className="pro-bar"><span>{title}</span>{cg !== undefined && <ByCoinGecko cg={cg} />}</header>
      <div className="pro-in">{children}</div>
    </section>
  )
}

export function ProView(p: ProInput) {
  const m = useModel(p)
  const { cg } = m
  const loading = cg === null
  const failed = cg && (cg.error || !cg.prices?.length)
  return (
    <aside className="pro" aria-label="Pro data">
      {loading && <div className="pro-empty">Loading CoinGecko data for {p.asset}…</div>}
      {failed && <div className="notice warn">CoinGecko data for {p.asset} is unavailable right now{cg?.error ? `: ${cg.error}` : ''}.</div>}
      {!loading && !failed && (
        <>
          {cg?.stale && cg.as_of && <p className="pro-hint">CoinGecko is busy, so this is its data from {new Date(cg.as_of).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.</p>}
          {!m.picked && m.strike !== null && <p className="pro-hint">Showing {fmtPrice(m.strike)}, the price nearest today's. Pick a price to see yours.</p>}
          <ChartCard p={p} m={m} />
          <BacktestCard p={p} m={m} />
          <VolCard p={p} m={m} />
          <LiquidityCard p={p} m={m} />
        </>
      )}
    </aside>
  )
}

type Model = ReturnType<typeof useModel>

/* Price chart: the past, today's price, your price to the expiry, and the range implied vol expects by then. */
function ChartCard({ p, m }: { p: ProInput; m: Model }) {
  const [range, setRange] = useState<'3M' | '1Y'>('3M')
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => setHover(null), [range, p.asset])
  // Drawn at its real width, so the axis text stays the same size on a phone as on a desktop.
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(640)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const daily = m.prices ?? []
  const all = m.cg?.now ? [...daily, m.cg.now] : daily
  const data = range === '1Y' ? all : all.slice(-91)
  if (data.length < 2) return null

  const last = data[data.length - 1]
  const expiryMs = p.expiryTs ? p.expiryTs * 1000 : last[0]
  const iv = m.cell?.implied_vol || p.deskVol || null
  // Your price is drawn at its distance from today's price, so it lines up with CoinGecko's line
  // even where the market maker quotes in different units.
  const strikeY = m.moneyness ? m.moneyness * last[1] : null
  const gap = p.spot ? last[1] / p.spot - 1 : 0
  const cone: [number, number, number][] = []
  if (iv && expiryMs > last[0]) {
    const steps = 24
    for (let i = 0; i <= steps; i++) {
      const t = last[0] + ((expiryMs - last[0]) * i) / steps
      const sd = iv * Math.sqrt((t - last[0]) / DAY / 365)
      cone.push([t, last[1] * Math.exp(-sd), last[1] * Math.exp(sd)])
    }
  }

  const H = Math.round(Math.min(260, Math.max(190, W * 0.4))), L = 4, R = 62, T = 14, B = 26
  const x0 = data[0][0], x1 = Math.max(expiryMs, last[0])
  const ys = [...data.map((d) => d[1]), ...(strikeY ? [strikeY] : []), ...cone.flatMap((c) => [c[1], c[2]])]
  let y0 = Math.min(...ys), y1 = Math.max(...ys)
  const pad = (y1 - y0) * 0.08 || y1 * 0.05
  y0 -= pad; y1 += pad
  const X = (t: number) => L + ((t - x0) / (x1 - x0 || 1)) * (W - L - R)
  const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B)
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${X(d[0]).toFixed(1)},${Y(d[1]).toFixed(1)}`).join('')
  const conePath = cone.length
    ? `M${cone.map((c) => `${X(c[0]).toFixed(1)},${Y(c[2]).toFixed(1)}`).join('L')}L${[...cone].reverse().map((c) => `${X(c[0]).toFixed(1)},${Y(c[1]).toFixed(1)}`).join('L')}Z`
    : ''
  const yTicks = Array.from({ length: 4 }, (_, i) => y0 + ((y1 - y0) * (i + 0.5)) / 4)
  const xTicks: number[] = []
  const d0 = new Date(x0)
  for (let mo = 1; mo < 16; mo++) {
    const t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + mo, 1)
    if (t >= x1) break
    xTicks.push(t)
  }
  const every = Math.ceil(xTicks.length / 6)
  const h = hover !== null ? data[hover] : null

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const t = x0 + (((e.clientX - box.left) / box.width) * W - L) / (W - L - R) * (x1 - x0)
    let best = 0
    for (let i = 1; i < data.length; i++) if (Math.abs(data[i][0] - t) < Math.abs(data[best][0] - t)) best = i
    setHover(best)
  }

  return (
    <Card title="Price" cg={m.cg}>
      <div className="chart-top">
        <div className="chart-read">
          {h ? <><b>{fmtPrice(h[1])}</b><span>{shortDate(h[0])}</span></> : <><b>{fmtPrice(last[1])}</b><span>CoinGecko price now{m.cg?.change_24h != null ? ` · ${pct(m.cg.change_24h / 100)} 24h` : ''}</span></>}
        </div>
        <div className="seg" role="group" aria-label="Range">
          {(['3M', '1Y'] as const).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} className={range === r ? 'is-active' : ''} onClick={() => setRange(r)}>{r}</button>
          ))}
        </div>
      </div>
      <div ref={box} className="chart-box">
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${p.asset} price over ${range === '1Y' ? 'the past year' : 'the past 3 months'}, with your price to the expiry`}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {yTicks.map((v) => (
          <g key={v}>
            <line className="grid" x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} />
            {!(strikeY && Math.abs(Y(v) - Y(strikeY)) < 14) && <text className="axis" x={W - R + 8} y={Y(v) + 4}>{fmtPrice(v)}</text>}
          </g>
        ))}
        {xTicks.map((t, i) => i % every === 0 && (
          <text key={t} className="axis" x={X(t)} y={H - 8} textAnchor="middle">{new Date(t).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</text>
        ))}
        {conePath && <path className="cone" d={conePath} />}
        <line className="today" x1={X(last[0])} x2={X(last[0])} y1={T} y2={H - B} />
        {expiryMs > last[0] && <line className="expiry" x1={X(expiryMs)} x2={X(expiryMs)} y1={T} y2={H - B} />}
        {strikeY && (
          <>
            <line className={`strike-line is-${p.type}`} x1={L} x2={X(x1)} y1={Y(strikeY)} y2={Y(strikeY)} />
            <text className={`strike-label is-${p.type}`} x={W - R + 8} y={Y(strikeY) + 4}>{m.strike !== null ? fmtPrice(m.strike) : ''}</text>
          </>
        )}
        <path className="price" d={line} />
        <circle className="dot" cx={X(last[0])} cy={Y(last[1])} r={3.5} />
        {h && <><line className="cross" x1={X(h[0])} x2={X(h[0])} y1={T} y2={H - B} /><circle className="dot" cx={X(h[0])} cy={Y(h[1])} r={3.5} /></>}
      </svg>
      </div>
      <ul className="chart-key">
        <li><i className="k-price" />{m.cg?.coin?.name ?? p.asset}, daily</li>
        <li><i className={`k-strike is-${p.type}`} />Your price{m.strike !== null ? ` ${fmtPrice(m.strike)}` : ''}</li>
        {conePath && <li><i className="k-cone" />Range by expiry the quote's {((iv ?? 0) * 100).toFixed(0)}% vol expects (1 s.d.)</li>}
      </ul>
      {Math.abs(gap) > 0.05 && (
        <p className="pro-note">CoinGecko's price is {pct(gap)} from the market maker's reference ({fmtPrice(p.spot!)}), so your price is drawn at the same distance from CoinGecko's line.</p>
      )}
    </Card>
  )
}

function BacktestCard({ p, m }: { p: ProInput; m: Model }) {
  const bt = m.bt
  if (!bt || !m.days) {
    return <Card title="Backtest" cg={m.cg}><p className="pro-empty">Pick a date and price to backtest them.</p></Card>
  }
  const holding = p.type === 'call' ? p.asset : 'USDC'
  const costLabel = p.type === 'call' ? 'Average upside given up, when exercised' : 'Average drop below your price, when exercised'
  return (
    <Card title="Backtest" cg={m.cg}>
      <div className="bt-head">
        <div><b>{Math.round((bt.exercised / bt.windows) * 100)}%</b><span>exercised</span></div>
        <div><b>{Math.round((bt.covered / bt.windows) * 100)}%</b><span>premium covered the cost</span></div>
        <div><b className={bt.avgNet >= 0 ? 'up' : 'down'}>{pct(bt.avgNet, 2)}</b><span>average result vs holding {holding}</span></div>
      </div>
      <dl className="pro-rows">
        <div><dt>Windows tested</dt><dd>{bt.windows} × {m.days} days, from {shortDate(bt.firstStart)}</dd></div>
        <div><dt>Premium per commitment (today's rate)</dt><dd className="up">{pct(bt.premium, 2)}</dd></div>
        <div><dt>{costLabel}</dt><dd className="down">{bt.exercised ? pct(-bt.avgCost, 2) : '—'}</dd></div>
        <div><dt>Worst window (started {shortDate(bt.worstStart)})</dt><dd className={bt.worstNet >= 0 ? 'up' : 'down'}>{pct(bt.worstNet, 2)}</dd></div>
      </dl>
      <p className="pro-note">
        Each window starts {fmtNum(Math.abs(m.moneyness! - 1) * 100, 1)}% {m.moneyness! >= 1 ? 'above' : 'below'} that day's price and runs {m.days} days, one starting every day, so they overlap.
        Every window earns today's premium, after the protocol fee; past premiums rose and fell with volatility. Results are against simply holding {holding}.
      </p>
    </Card>
  )
}

function VolCard({ p, m }: { p: ProInput; m: Model }) {
  const iv = m.cell?.implied_vol || p.deskVol || null
  const rv = m.prices ? ([7, 30, 90] as const).map((d) => [d, realizedVol(m.prices!, d)] as const) : []
  const rv30 = rv.find((r) => r[0] === 30)?.[1] ?? null
  const ratio = iv && rv30 ? iv / rv30 : null
  const verdict = ratio === null ? null : ratio >= 1.15 ? 'rich' : ratio <= 0.85 ? 'cheap' : 'fair'
  const max = Math.max(iv ?? 0, ...rv.map((r) => r[1] ?? 0)) || 1
  const source = m.cell?.instrument ?? (p.venue ? `${p.venue} options` : 'quote')
  return (
    <Card title="Yield check" cg={m.cg}>
      {verdict && (
        <p className={`vol-verdict is-${verdict}`}>
          <b>Premium looks {verdict}.</b>{' '}
          {verdict === 'rich' && `The quote prices in more movement than ${p.asset} has shown over the last 30 days. That favours you, the seller.`}
          {verdict === 'cheap' && `${p.asset} has moved more over the last 30 days than the quote prices in. You are paid less for the risk than recent history suggests.`}
          {verdict === 'fair' && `The quote prices in about as much movement as ${p.asset} has shown over the last 30 days.`}
        </p>
      )}
      <div className="vol-bars">
        {iv && <VolBar label="Implied, in the quote" sub={p.synthetic ? 'flat synthetic vol' : source} v={iv} max={max} main />}
        {rv.map(([d, v]) => v !== null && <VolBar key={d} label={`Realized, ${d} days`} sub="CoinGecko daily closes" v={v} max={max} />)}
      </div>
      {p.synthetic && (
        <p className="pro-note">No options market lists {p.asset}, so the market maker prices it with a flat {((p.deskVol ?? 0) * 100).toFixed(0)}% volatility. The realized figures show how far that is from how it actually trades.</p>
      )}
    </Card>
  )
}

const VolBar = ({ label, sub, v, max, main }: { label: string; sub: string; v: number; max: number; main?: boolean }) => (
  <div className={`vol-bar ${main ? 'is-main' : ''}`}>
    <span className="vol-label">{label}<small>{sub}</small></span>
    <span className="vol-track"><i style={{ width: `${Math.min(100, (v / max) * 100)}%` }} /></span>
    <b>{(v * 100).toFixed(1)}%</b>
  </div>
)

function LiquidityCard({ p, m }: { p: ProInput; m: Model }) {
  const cg = m.cg
  // A pool nobody traded in a day shows a stale price that cannot be dealt at, however much it holds.
  const listed = cg?.pools ?? []
  const pools = listed.filter((pl) => pl.volume_24h > 0).slice(0, 5)
  const idle = listed.filter((pl) => pl.volume_24h <= 0)
  const idleUsd = idle.reduce((a, b) => a + b.reserve_usd, 0)
  const cgPrice = cg?.price_usd ?? null
  const gap = cgPrice && p.spot ? cgPrice / p.spot - 1 : null
  const comparable = gap !== null && Math.abs(gap) < 0.25
  const total = pools.reduce((a, b) => a + b.reserve_usd, 0)
  const deepest = pools[0]
  const size = p.notionalUsd && p.notionalUsd > 0 ? p.notionalUsd : 1000
  const impact = deepest ? priceImpact(size, deepest.reserve_usd) : null
  const bridged = p.asset === 'WBTC' || p.asset === 'WETH'
  return (
    <Card title="Liquidity on Solana" cg={cg}>
      <dl className="pro-rows">
        <div><dt>CoinGecko market price</dt><dd>{cgPrice ? fmtPrice(cgPrice) : '—'}</dd></div>
        <div><dt>PAYtience reference (market maker{p.venue ? `, ${p.venue}` : ''})</dt><dd>{p.spot ? fmtPrice(p.spot) : '—'}</dd></div>
        <div>
          <dt>Difference</dt>
          <dd className={comparable && Math.abs(gap!) > 0.01 ? 'down' : ''}>{gap === null ? '—' : comparable ? pct(gap, 2) : 'not comparable'}</dd>
        </div>
      </dl>
      {gap !== null && !comparable && (
        <p className="pro-note">The market maker prices {p.asset} off {p.underlying ?? 'another instrument'}, quoted in different units, so the two prices are not compared.</p>
      )}
      {!cg?.solana_mint ? (
        <p className="pro-empty">CoinGecko has no Solana token for {p.asset}, so there are no pools to show.</p>
      ) : cg?.pools_error ? (
        <p className="pro-empty">Pools unavailable: {cg.pools_error}</p>
      ) : !pools.length ? (
        <p className="pro-verdict is-warn">
          {idle.length
            ? <>No Solana pool traded {p.asset} in the last 24 hours. {idle.length} idle pool{idle.length > 1 ? 's' : ''} hold{idle.length > 1 ? '' : 's'} {usd(idleUsd)}, at stale prices.</>
            : <>CoinGecko finds no Solana pool for {p.asset} against USDC, USDT, PYUSD or SOL.</>}
          {p.type === 'put' ? ` If Buy Low is exercised you receive ${p.asset}, and there may be no fair price to sell it at on Solana.` : ` Selling ${p.asset} on Solana before or after the commitment may not get a fair price.`}
        </p>
      ) : (
        <>
          <div className="pool-table" role="table" aria-label={`${p.asset} pools on Solana`}>
            <div className="pool-row is-head" role="row"><span role="columnheader">Pool</span><span role="columnheader">Price</span><span role="columnheader">vs CoinGecko</span><span role="columnheader">Liquidity</span><span role="columnheader">24h vol</span></div>
            {pools.map((pl) => {
              const prem = cgPrice ? pl.price_usd / cgPrice - 1 : null
              return (
                <a key={pl.address} className="pool-row" role="row" href={pl.url} target="_blank" rel="noopener noreferrer">
                  <span role="cell">{pl.name}<small>{pl.dex.replace(/[-_]/g, ' ')}</small></span>
                  <span role="cell">{fmtPrice(pl.price_usd)}</span>
                  <span role="cell" className={prem !== null && Math.abs(prem) > 0.01 ? 'down' : ''}>{prem === null ? '—' : pct(prem, 2)}</span>
                  <span role="cell">{usd(pl.reserve_usd)}</span>
                  <span role="cell">{usd(pl.volume_24h)}</span>
                </a>
              )
            })}
          </div>
          <p className={`pro-verdict ${impact !== null && impact > 0.02 ? 'is-warn' : ''}`}>
            {usd(total)} of liquidity across {pools.length} pool{pools.length > 1 ? 's' : ''} that traded in the last 24 hours.{' '}
            {impact !== null && <>Selling {usd(size)} of {p.asset}{p.notionalUsd ? ', the size of this commitment,' : ''} into the deepest pool would fill {impact < 0.0005 ? <>within <b>0.05%</b> of its price</> : <>about <b>{(impact * 100).toFixed(1)}%</b> below its price</>}.</>}
            {impact !== null && impact > 0.02 && (p.type === 'put'
              ? ` If Buy Low is exercised you receive ${p.asset}; selling it on Solana right away would cost that much.`
              : ` Thin pools make it costly to sell ${p.asset} on Solana before or after the commitment.`)}
          </p>
          <p className="pro-note">
            {bridged ? `Pools for the bridged ${p.asset} token on Solana. ` : ''}
            {idle.length ? `${idle.length} more pool${idle.length > 1 ? 's' : ''} with no trades in 24 hours (${usd(idleUsd)}) ${idle.length > 1 ? 'are' : 'is'} left out: ${idle.length > 1 ? 'their prices are' : 'its price is'} stale. ` : ''}
            The fill estimate treats the pool as constant-product; concentrated-liquidity pools can fill better near the price and much worse past it.
          </p>
        </>
      )}
    </Card>
  )
}
