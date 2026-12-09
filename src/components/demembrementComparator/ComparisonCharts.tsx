import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildCapitalChartData,
  buildResultChartData,
  formatEuro,
  type ChartDatum,
  type ComparisonResult,
  type StrategyId,
} from '../../utils/demembrementComparatorEngine';
import { STRATEGY_THEME } from './theme';

type Row = { label: string; axisLabel: string } & Partial<Record<StrategyId, number | null>>;

/** Libellés d'axe courts (le libellé complet reste dans l'infobulle). */
const AXIS_LABELS: Record<string, string> = {
  capitalInvesti: 'Capital investi',
  valeurTheoriqueHorizon: 'Valeur des droits à l’horizon',
  capitalNetRevente: 'Capital net si revente',
  revenusNetsCumules: 'Revenus nets cumulés',
  gainNetGlobal: 'Gain ou perte nette',
};

function toRows(data: ChartDatum[]): Row[] {
  return data.map((d) => ({ label: d.label, axisLabel: AXIS_LABELS[d.key] ?? d.label, ...d.values }));
}

/** Découpe un libellé en lignes d'environ `max` caractères. */
function wrapLabel(text: string, max = 14): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > max && current) {
      lines.push(current);
      current = w;
    } else current = (current + ' ' + w).trim();
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

const WrappedTick = (props: unknown) => {
  const { x, y, payload } = props as { x: number; y: number; payload: { value: string } };
  const lines = wrapLabel(String(payload?.value ?? ''));
  return (
    <g transform={`translate(${x},${y + 6})`}>
      <text textAnchor="middle" fill="#cbd5e1" fontSize={11}>
        {lines.map((l, i) => (
          <tspan key={i} x={0} dy={i === 0 ? 8 : 13}>
            {l}
          </tspan>
        ))}
      </text>
    </g>
  );
};

function compactEuro(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M€`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000).toLocaleString('fr-FR')} k€`;
  return `${sign}${Math.round(abs)} €`;
}

/** Barre fine, extrémité de données arrondie (4 px), base ancrée sur l'axe zéro, y compris en négatif. */
function makeRoundedBar(strategy: StrategyId) {
  const RoundedBar = (props: unknown) => {
    const { x, y, width, height, fill, payload } = props as {
      x: number; y: number; width: number; height: number; fill: string; payload: Row;
    };
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || Math.abs(height) < 0.5) return null;
    const value = payload?.[strategy];
    const negative = typeof value === 'number' && value < 0;
    const top = Math.min(y, y + height);
    const h = Math.abs(height);
    const r = Math.min(4, width / 2, h);
    const right = x + width;
    const bottom = top + h;
    const d = negative
      ? `M${x},${top} H${right} V${bottom - r} Q${right},${bottom} ${right - r},${bottom} H${x + r} Q${x},${bottom} ${x},${bottom - r} Z`
      : `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${right - r} Q${right},${top} ${right},${top + r} V${bottom} Z`;
    return <path d={d} fill={fill} />;
  };
  return RoundedBar;
}

const ChartTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ dataKey: string; value: number | null; name: string; color: string; payload?: Row }>;
}> = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-gray-600 bg-gray-950/95 px-3 py-2 text-xs shadow-xl">
      <div className="font-semibold text-gray-100 mb-1">{payload[0]?.payload?.label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4 text-gray-200">
          <span className="flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />
            {p.name}
          </span>
          <span className="tabular-nums font-semibold text-white">{formatEuro(p.value)}</span>
        </div>
      ))}
    </div>
  );
};

const ChartPanel: React.FC<{
  title: string;
  subtitle: string;
  data: ChartDatum[];
  result: ComparisonResult;
  testId: string;
}> = ({ title, subtitle, data, result, testId }) => {
  const rows = toRows(data);
  const hasMissing = data.some((d) => result.strategies.some((s) => d.values[s.strategy] === null));
  const hasNegative = data.some((d) => Object.values(d.values).some((v) => typeof v === 'number' && v < 0));
  return (
    <figure className="rounded-xl border border-gray-700 bg-gray-800/60 p-4 sm:p-5" data-testid={testId}>
      <figcaption className="mb-3">
        <div className="text-base font-semibold text-white">{title}</div>
        <div className="text-xs text-gray-400">{subtitle}</div>
      </figcaption>
      <div className="h-72 sm:h-80">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 8 }} barCategoryGap="22%" barGap={2}>
            <CartesianGrid stroke="#374151" strokeDasharray="2 4" vertical={false} />
            <XAxis
              dataKey="axisLabel"
              tick={WrappedTick}
              tickLine={false}
              axisLine={{ stroke: '#4b5563' }}
              interval={0}
              height={52}
            />
            <YAxis
              tickFormatter={compactEuro}
              tick={{ fill: '#9ca3af', fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={62}
              domain={[hasNegative ? 'auto' : 0, 'auto']}
            />
            <ReferenceLine y={0} stroke="#9ca3af" strokeWidth={1} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(148,163,184,0.08)' }} />
            <Legend
              itemSorter={null}
              wrapperStyle={{ fontSize: 12, color: '#e5e7eb', paddingTop: 4 }}
              formatter={(value: string) => <span style={{ color: '#e5e7eb' }}>{value}</span>}
            />
            {result.strategies.map((s) => (
              <Bar
                key={s.strategy}
                dataKey={s.strategy}
                name={s.label}
                fill={STRATEGY_THEME[s.strategy].chart}
                maxBarSize={44}
                shape={makeRoundedBar(s.strategy)}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {hasMissing && (
        <p className="mt-2 text-xs text-amber-200">
          Barre absente : valeur non modélisée à cet horizon (voir les explications dans les cartes).
        </p>
      )}
    </figure>
  );
};

const ComparisonCharts: React.FC<{ result: ComparisonResult }> = ({ result }) => (
  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
    <ChartPanel
      testId="chart-capital"
      title="Capital investi et valeur patrimoniale finale"
      subtitle={`Valeur théorique des droits à ${result.inputs.horizon} ans et capital net estimé si revente (avant impôt sur la plus-value). Un usufruit éteint vaut 0 €.`}
      data={buildCapitalChartData(result)}
      result={result}
    />
    <ChartPanel
      testId="chart-resultat"
      title="Décomposition du résultat financier"
      subtitle="Gain ou perte nette = revenus nets cumulés + capital net final estimé − capital investi."
      data={buildResultChartData(result)}
      result={result}
    />
  </div>
);

export default ComparisonCharts;
