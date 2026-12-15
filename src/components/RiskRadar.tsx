import React, { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import cohort from '../data/certified_scpi_cohort.json';
import { buildSurveillanceSignals, getSurveillanceStatus, observedAxes, statusLabels,
  SURVEILLANCE_DASHBOARD_SELECT, type SurveillanceDashboardRow } from '../utils/surveillanceSignals';

const colors = { clear: '#5eead4', pending: '#64748b', info: '#7dd3fc', watch: '#fbbf24', critical: '#fb7185' };
const keys = ['liquidity','valuation','debt','tof'] as const;
type Snapshot = { row: SurveillanceDashboardRow; source?: string };

export function RiskPanel({ row, source }: Partial<Snapshot>) {
  const values = observedAxes(row);
  const signals = row ? buildSurveillanceSignals(row) : [];
  const status = getSurveillanceStatus(row);
  const count = Object.values(values).filter(v => v !== null).length;
  const labels = { liquidity: row?.liquidity_basis?.startsWith('secondary') ? 'Pression secondaire' : row?.liquidity_basis?.startsWith('withdrawal') ? 'File de retraits' : 'Liquidité',
    valuation: 'Écart prix / reconstitution', debt: 'Endettement', tof: 'Occupation financière' };
  const level = (key: typeof keys[number]) => values[key] === null ? 'pending' : signals.find(s => s.kind === key)?.level ?? 'clear';
  return <section className="rounded-2xl bg-slate-950 p-4 text-slate-100" aria-label="Radar de vigilance">
    <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
      <strong className="uppercase tracking-wider text-teal-300">Radar · V3</strong>
      {row?.latest_period || 'Période inconnue'}
    </div>
    <h4 className="my-3 text-lg font-bold" style={{ color: status === 'pending' ? '#cbd5e1' : colors[status] }}>{statusLabels[status]}</h4>
    <div className="flex flex-wrap items-center justify-center gap-4">
      <svg viewBox="0 0 120 120" className="w-28 shrink-0" role="img" aria-label={count + ' axes documentés sur quatre'}>
        {[20,34,49].map(r => <circle key={r} cx="60" cy="60" r={r} fill="none" stroke="#334155"/>)}
        {keys.map((key,i) => <g key={key} transform={'rotate(' + (i*90-90) + ' 60 60)'}>
          <circle cx="60" cy="60" r="49" fill="none" strokeWidth="8" pathLength="100" strokeDasharray="23 77" stroke={colors[level(key)]}/>
        </g>)}
        <text x="60" y="65" textAnchor="middle" fill="white" fontSize="16">{count}/4</text>
      </svg>
      <dl className="min-w-0 flex-1 basis-52 text-xs">{keys.map(key =>
        <div key={key} className="flex flex-wrap justify-between gap-1 border-b border-slate-800 py-2">
          <dt title={statusLabels[level(key)]}><span style={{color:colors[level(key)]}}>● </span>{labels[key]}</dt>
          <dd className="font-semibold">{values[key] === null ? 'Non documenté' : values[key].toLocaleString('fr-FR',{maximumFractionDigits:key === 'liquidity' ? 3 : 2}) + ' %'}</dd>
        </div>)}</dl>
    </div>
    <p className="mt-2 text-xs text-slate-300">Couverture documentaire · {count} axes sur 4. Le gris indique une donnée absente ou non comparable.</p>
    {signals.map(s => <p key={s.kind} className="mt-2 text-sm"><strong style={{color:colors[s.level]}}>{s.title}</strong> · {s.detail}</p>)}
    {values.liquidity === 0 && <p className="mt-2 text-xs">Une pression nulle ne mesure ni le volume des échanges ni le délai de sortie.</p>}
    <details className="mt-3 text-xs leading-5 text-slate-300">
      <summary className="cursor-pointer text-teal-300">Méthode et source</summary>
      Lecture des quatre axes dans le sens horaire depuis le haut. Turquoise pour aucune alerte détectée, bleu pour information, orange pour vigilance et rose pour vigilance forte.
      La période est celle du dernier dossier, chaque mesure peut avoir une date différente.
      La file de retraits passe en information à 1 %, en vigilance à 2 % et en vigilance forte à 10 %. Une dégradation ou plusieurs signaux concordants peuvent relever la vigilance.
      Le marché secondaire est étudié séparément. Dividende, collecte et diversification restent hors diagnostic. Le rendement ne modifie aucun signal.
      {source?.startsWith('https://') && <a className="block underline" target="_blank" rel="noopener noreferrer" href={source}>Document de la dernière période</a>}
    </details>
    <p className="mt-3 text-xs text-slate-400">Indicateurs internes distincts du SRI. Ni conseil personnalisé, ni prévision, ni garantie de performance. Capital et liquidité non garantis.</p>
  </section>;
}

export default function RiskRadar({ slug }: { slug: string }) {
  const [snapshot, setSnapshot] = React.useState<Snapshot | null>(null);
  useEffect(() => {
    let active = true;
    setSnapshot(null);
    async function read() {
      if (!supabase || !cohort.slugs.includes(slug)) return;
      const result = await supabase.from('scpi_trajectory_pilot_dashboard').select(SURVEILLANCE_DASHBOARD_SELECT)
        .eq('scpi_slug', slug).maybeSingle();
      const row = result.data as unknown as SurveillanceDashboardRow | null;
      if (!active || result.error || !row || row.scpi_slug !== slug) return;
      setSnapshot({ row });
      if (!row.latest_period || row.data_gate !== 'PASS') return;
      const doc = await supabase.from('scpi_trajectory_pilot_history').select('source_url')
        .eq('scpi_slug',slug).eq('source_period',row.latest_period).gte('source_confidence',0.95).maybeSingle();
      if (active && !doc.error && doc.data?.source_url) setSnapshot({row, source:doc.data.source_url});
    }
    void read().catch(() => { if (active) setSnapshot(null); });
    return () => { active = false; };
  }, [slug]);
  return <RiskPanel {...(snapshot?.row.scpi_slug === slug ? snapshot : {})} />;
}
