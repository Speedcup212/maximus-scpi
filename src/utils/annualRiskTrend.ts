import type { VerifiedAnnualScpiRow } from '../components/trajectory/scpiAnnualHistoryData';

export function annualRiskTrend(rows: VerifiedAnnualScpiRow[], key: 'valeur_realisation_par_part' | 'valeur_reconstitution_par_part') {
  const valid = (r?: VerifiedAnnualScpiRow) => !!r && Number.isFinite(r[key]) && r[key] > 0;
  const [a,b,c] = [...rows].reverse();
  if (!valid(a) || !valid(b) || a.fiscal_year !== b.fiscal_year + 1 || a.scpi_slug !== b.scpi_slug ||
    new Set(rows.map(r => r.fiscal_year)).size !== rows.length) return null;
  const change = (a[key] - b[key]) * 100 / b[key];
  const repeated = valid(c) && c.scpi_slug === a.scpi_slug && b.fiscal_year === c.fiscal_year + 1 &&
    Math.sign(change) === Math.sign(b[key] - c[key]) && change !== 0;
  return { change, repeated, periods: (repeated ? [c,b,a] : [b,a]) };
}
