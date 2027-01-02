import { Link } from 'react-router-dom'
import { iconFor } from '../data/markets'

type Vault = {
  id: string
  title: string
  subtitle: string
  sentiment: string
  apr: string
  icon: string
  body: string
  bullets?: string[]
  /** Its own page. Only for a vault that takes deposits; the others say "Coming Soon". */
  href?: string
}

const VAULTS: Vault[] = [
  {
    id: 'paxg',
    title: 'PAXG Vol Income Vault',
    subtitle: 'Paxos Gold',
    sentiment: 'Neutral - Bullish',
    apr: 'TBA',
    icon: iconFor('PAXG'),
    body: 'An institutional-grade vault that runs a Biweekly automated Sell High strategy on PAXG (Tokenized Gold). Depositors earn option premium yield and choose how to receive it — Compounding mode reinvests premiums into more PAXG to grow your position over time, while Income mode pays premiums out as a steady yield stream.',
    bullets: [
      'Accumulate for the medium-long term as part of portfolio diversification.',
      'Generate “income” from Gold.',
      'A bet on systemic central bank buying.',
    ],
  },
  {
    id: 'reserve',
    title: 'The Reserve Vault',
    subtitle: 'BTC - PAXG',
    sentiment: 'Bullish',
    apr: 'TBA',
    icon: '/icons/reserve.svg',
    body: "AI-powered vault for the assets the future saves in: Bitcoin's digital scarcity, gold's tokenized permanence, compute's productive power. It reads real-time volatility and directional price signals, entering Sell High positions only at optimal sweet spots — maximizing yield, avoids sacrificing the explosive upside.",
  },
  {
    id: 'qqqon',
    title: 'QQQon Principal Protected Vault',
    subtitle: 'QQQon',
    sentiment: 'Bullish Skew',
    apr: 'TBA',
    icon: '/icons/qqqon.svg',
    body: "A vault that runs an automated capital protection strategy backed by fixed-income assets and long call options on QQQon. Depositors secure 100% principal protection against market drops while capturing upward price movements of the Nasdaq-100 Index. Profits are generated in this vault when the QQQon options expire in-the-money, capturing the asset's positive price appreciation above the entry strike.",
  },
  {
    id: 'tsla',
    title: 'TSLAon Vol Income Vault',
    subtitle: 'Tesla (Tokenized Stock)',
    sentiment: 'Neutral - Bullish',
    apr: 'TBA',
    icon: iconFor('TSLAon'),
    body: 'An institutional-grade vault that runs a Biweekly automated Sell High strategy on TSLAon (Tokenized Tesla stock). Tesla carries some of the richest implied volatility among large caps, so depositors earn elevated option premium yield — Compounding mode reinvests premiums into more TSLAon, while Income mode pays premiums out as a steady yield stream.',
    bullets: [
      'Monetize Tesla’s elevated volatility without selling your position.',
      'Generate income from tokenized equity exposure onchain.',
      'A bet on continued retail and institutional demand for TSLA.',
    ],
  },
  {
    id: 'hynix',
    title: 'HYNIXon Vol Income Vault',
    subtitle: 'SK Hynix (Tokenized Stock)',
    sentiment: 'Bullish',
    apr: 'TBA',
    icon: iconFor('HYNIXon'),
    body: 'A vault that runs a Biweekly automated Sell High strategy on HYNIXon (Tokenized SK Hynix stock), the leading supplier of high-bandwidth memory for AI accelerators. Depositors earn option premium yield on top of their exposure to the AI memory supercycle, with Compounding or Income payout modes.',
    bullets: [
      'Earn premium on the world’s leading HBM supplier.',
      'Income from the AI memory supercycle, settled onchain.',
      'A bet on sustained AI data-center capex.',
    ],
  },
  {
    id: 'nvda',
    title: 'NVDAon Vol Income Vault',
    subtitle: 'NVIDIA (Tokenized Stock)',
    sentiment: 'Bullish',
    apr: 'TBA',
    icon: iconFor('NVDAon'),
    body: 'A Biweekly automated Sell High strategy on NVDAon (Tokenized NVIDIA stock). Strikes are set out-of-the-money to keep most of the upside of the leading AI compute franchise while harvesting its option premium as yield.',
  },
  {
    id: 'spy',
    title: 'SPYon Principal Protected Vault',
    subtitle: 'S&P 500 (Tokenized ETF)',
    sentiment: 'Bullish Skew',
    apr: 'TBA',
    icon: iconFor('SPYon'),
    body: 'An automated capital protection strategy backed by fixed-income assets and long call options on SPYon. Depositors secure 100% principal protection against market drops while capturing upward moves of the S&P 500 Index when the options expire in-the-money.',
  },
  {
    id: 'xag',
    title: 'XAGon Vol Income Vault',
    subtitle: 'Tokenized Silver',
    sentiment: 'Neutral - Bullish',
    apr: 'TBA',
    icon: iconFor('XAGon'),
    body: 'A Biweekly automated Sell High strategy on XAGon (Tokenized Silver). Silver’s higher volatility relative to gold means richer premiums for depositors who are cautiously bullish on industrial and monetary demand for the metal.',
  },
  {
    id: 'tbill',
    title: 'T-Bill Yield Vault',
    subtitle: 'US Treasury Bills (Tokenized)',
    sentiment: 'Neutral',
    apr: 'TBA',
    icon: iconFor('TBILL'),
    body: 'A fixed-income base layer built on tokenized short-dated US Treasury bills. The vault rolls maturities automatically and pays the risk-free rate as a steady yield stream, and serves as the principal-protection leg for the structured vaults above.',
  },
]

function VaultCard({ v }: { v: Vault }) {
  return (
    <article className="vcard">
      <div className="vcard-head">
        <div className="vcard-id">
          <img src={v.icon} alt={v.subtitle} />
          <div>
            <p className="vcard-title">{v.title}</p>
            <div className="vcard-sub">
              <span>{v.subtitle}</span>
              <span className="vpill"><img src="/icons/sentiment.svg" alt="" aria-hidden="true" />{v.sentiment}</span>
            </div>
          </div>
        </div>
        <div className="vcard-apr">
          <strong>{v.apr}</strong>
          <span>Current APR</span>
        </div>
      </div>
      <p className="vcard-body">{v.body}</p>
      {v.bullets && (
        <ul className="vcard-bullets">
          {v.bullets.map((b) => <li key={b}><span aria-hidden="true">•</span><span>{b}</span></li>)}
        </ul>
      )}
      <div className="vcard-foot">
        {v.href ? <Link className="vstart" to={v.href}>Start</Link> : <span className="vsoon">Coming Soon</span>}
      </div>
    </article>
  )
}

export default function Vaults() {
  const featured = VAULTS[0]
  return (
    <section className="vaults">
      <div className="vbanner">
        <div className="vbanner-top">
          <span>Coming soon · {featured.title}</span>
          <span className="vbanner-chip">Bi-weekly <span>Epoch</span></span>
        </div>
        <div className="vbanner-body">
          <div>
            <h2>Earn yield on <img src={featured.icon} alt="" /> PAXG</h2>
            <p className="vbanner-lead">
              Cautiously bullish on gold? Let option premium cushion your downside with low-delta, out-of-the-money Sell High positions – and keep most of the upside.
            </p>
          </div>
          <div className="vbanner-apr">
            <strong>{featured.apr}</strong>
            <span>APR from Premiums</span>
          </div>
        </div>
      </div>

      <div className="vsection">
        <h1>Thesis Vaults</h1>
        <p>Buy the thesis. Own the outcome.</p>
        <p>
          Vaults blending crypto, RWAs, onchain options, and binary event positions into single strategies — defined payouts, structured income, or hedged exposure, priced by institutional market makers.
        </p>
      </div>

      <div className="vgrid">
        {VAULTS.map((v) => <VaultCard key={v.id} v={v} />)}
      </div>
    </section>
  )
}
