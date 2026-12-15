import RiskRadar from './RiskRadar'
import { createSlugFromName } from '../utils/scpiSlugMapper'
import type { Scpi, ScpiRepartition } from '../types/scpi'
import PgaIndicator from './PgaIndicator'
import { CLOSED_SUBSCRIPTION_LABEL, isPrimaryMarketClosed } from '../utils/primaryMarket'

type PickLike = { scpi: Scpi; weight: number }

type DonutRow = { name: string; value: number }

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const formatPct = (value?: number, digits = 1) =>
  finite(value) ? `${value.toFixed(digits).replace('.', ',')} %` : 'n.d.'

const formatEuro = (value?: number) => {
  if (!finite(value) || value <= 0) return 'n.d.'
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(value)
}

const formatCapitalization = (value?: number) => {
  if (!finite(value) || value <= 0) return 'n.d.'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2).replace('.', ',')} Md€`
  return `${Math.round(value / 1_000_000)} M€`
}

const normalizeRows = (rows?: ScpiRepartition[], maxRows = 6): DonutRow[] => {
  const cleaned = (rows ?? [])
    .filter(row => row.name && finite(row.value) && row.value > 0)
    .map(row => ({ name: row.name, value: row.value }))
    .sort((a, b) => b.value - a.value)

  if (cleaned.length <= maxRows) return cleaned
  const head = cleaned.slice(0, maxRows - 1)
  const other = cleaned.slice(maxRows - 1).reduce((sum, row) => sum + row.value, 0)
  return [...head, { name: 'Autres', value: other }]
}

const PALETTE = ['#00C896', '#3B82F6', '#A78BFA', '#F59E0B', '#F472B6', '#22D3EE', '#94A3B8']

function DonutChart({ title, rows }: { title: string; rows: DonutRow[] }) {
  const cleaned = normalizeRows(rows)
  const total = cleaned.reduce((sum, row) => sum + row.value, 0)

  if (!cleaned.length || total <= 0) {
    return (
      <div className="rounded-xl border border-slate-700/60 bg-slate-950/25 p-4">
        <p className="text-xs font-semibold text-white">{title}</p>
        <p className="mt-3 text-xs text-slate-500">Répartition non disponible dans les données actuelles.</p>
      </div>
    )
  }

  let cursor = 0
  const gradient = cleaned.map((row, index) => {
    const start = cursor
    const end = cursor + (row.value / total) * 100
    cursor = end
    return `${PALETTE[index % PALETTE.length]} ${start}% ${end}%`
  }).join(', ')

  return (
    <div className="rounded-xl border border-slate-700/60 bg-slate-950/25 p-4">
      <p className="text-xs font-semibold text-white">{title}</p>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="relative mx-auto h-28 w-28 shrink-0 rounded-full" style={{ background: `conic-gradient(${gradient})` }}>
          <div className="absolute inset-[16px] flex items-center justify-center rounded-full bg-slate-900">
            <span className="text-[10px] font-semibold text-slate-400">100 %</span>
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          {cleaned.map((row, index) => (
            <div key={`${title}-${row.name}`} className="flex items-center justify-between gap-3 text-[10px]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: PALETTE[index % PALETTE.length] }} />
                <span className="truncate text-slate-400">{row.name}</span>
              </div>
              <span className="shrink-0 font-semibold text-slate-200">{formatPct((row.value / total) * 100)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

const roleForScpi = (scpi: Scpi) => {
  if (scpi.geography === 'europe' && scpi.sector === 'diversifie') return 'Diversification européenne multi-sectorielle'
  if (scpi.geography === 'europe') return `Diversification européenne — ${scpi.sector}`
  if (scpi.geography === 'international') return 'Diversification internationale'
  if (scpi.sector === 'diversifie') return 'Socle diversifié du portefeuille'
  return `Exposition ${scpi.sector}`
}

export function ScpiDetailedAnalysis({ scpi }: { scpi: Scpi }) {
  const geoRows = normalizeRows(scpi.repartitionGeo)
  const sectorRows = normalizeRows(scpi.repartitionSector)

  const metrics = [
    ['Rendement', formatPct(scpi.yield)],
    ['TOF', formatPct(scpi.tof)],
    ['Dette', formatPct(scpi.debt)],
    ['Décote / surcote', scpi.discountQaStatus === 'manual_review' ? 'Non documenté' : formatPct(scpi.discount)],
    ['Capitalisation', formatCapitalization(scpi.capitalization)],
    ['Prix de part', isPrimaryMarketClosed(scpi) ? CLOSED_SUBSCRIPTION_LABEL : formatEuro(scpi.price)],
    ['Délai de jouissance', finite(scpi.delaiJouissance) ? `${scpi.delaiJouissance} mois` : 'n.d.'],
    ['Risque', finite(scpi.profilRisque) ? `${scpi.profilRisque}/7` : 'n.d.'],
  ]

  return (
    <div className="mt-3 space-y-3 border-t border-slate-700/50 pt-3">
      <div className="rounded-xl border border-emerald-400/15 bg-emerald-400/5 px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">Rôle dans le portefeuille</p>
        <p className="mt-1 text-xs font-medium text-slate-200">{roleForScpi(scpi)}</p>
      </div>

      <div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Chiffres clés</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {metrics.map(([label, value]) => (
            <div key={label} className="rounded-lg border border-slate-700/60 bg-slate-950/30 px-3 py-2">
              <p className="text-[9px] text-slate-500">{label}</p>
              <p className="mt-1 text-xs font-semibold text-slate-100">{value}</p>
            </div>
          ))}
        </div>
        <PgaIndicator scpi={scpi} className="block mt-2" />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <RiskRadar slug={createSlugFromName(scpi.name)} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <DonutChart title="Répartition géographique" rows={geoRows} />
          <DonutChart title="Répartition sectorielle" rows={sectorRows} />
        </div>
      </div>
    </div>
  )
}

const aggregateDistribution = (picks: PickLike[], selector: (scpi: Scpi) => ScpiRepartition[] | undefined): DonutRow[] => {
  const totals = new Map<string, number>()
  picks.forEach(pick => {
    const rows = selector(pick.scpi) ?? []
    rows.forEach(row => {
      if (!row.name || !finite(row.value) || row.value <= 0) return
      totals.set(row.name, (totals.get(row.name) ?? 0) + row.value * (pick.weight / 100))
    })
  })

  return normalizeRows([...totals.entries()].map(([name, value]) => ({ name, value })), 7)
}

export function PortfolioDistributionCharts({ picks }: { picks: PickLike[] }) {
  const geo = aggregateDistribution(picks, scpi => scpi.repartitionGeo)
  const sectors = aggregateDistribution(picks, scpi => scpi.repartitionSector)

  return (
    <div className="mt-3">
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Répartition consolidée du portefeuille</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <DonutChart title="Géographie du portefeuille" rows={geo} />
        <DonutChart title="Secteurs du portefeuille" rows={sectors} />
      </div>
    </div>
  )
}
