import React, { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { debtEvidence, type DebtEvidence } from '../utils/radarEvidence';
import cohort from '../data/certified_scpi_cohort.json';
import { buildSurveillanceSignals, getSurveillanceStatus, observedAxes, statusLabels,
  SURVEILLANCE_DASHBOARD_SELECT, type SurveillanceDashboardRow } from '../utils/surveillanceSignals';

const colors = { clear: '#5eead4', pending: '#64748b', info: '#7dd3fc', watch: '#fbbf24', critical: '#fb7185' };
const keys = ['liquidity','valuation','debt','tof'] as const;
type Snapshot = { row: SurveillanceDashboardRow; source?: string; evidence?: DebtEvidence };

export function RiskPanel({ row, source, evidence }: Partial<Snapshot>) {
  const values = observedAxes(row);
  const signals = row ? buildSurveillanceSignals(row) : [];
  const status = getSurveillanceStatus(row);
  const count = Object.values(values).filter(v => v !== null).length;
  const partial = count > 0 && count < keys.length;
  const partialClear = partial && status === 'clear';
  const axisCount = count === 1 ? '1 axe' : count + ' axes';
  const coverage = axisCount + (count === 1 ? ' documenté sur 4' : ' documentés sur 4');
  const labels = { liquidity: row?.liquidity_basis?.startsWith('secondary') ? 'Pression secondaire' : row?.liquidity_basis?.startsWith('withdrawal') ? 'File de retraits' : 'Liquidité',
    valuation: 'Écart prix / reconstitution', debt: 'Endettement', tof: 'Occupation financière' };
  const level = (key: typeof keys[number]) => values[key] === null ? 'pending' : signals.find(s => s.kind === key)?.level ?? 'clear';
  const past = evidence?.historical;
  const missing = (key: typeof keys[number]) => {
    if (!row) return 'Non documenté';
    if (key === 'debt') {
      if (evidence?.unpublished) return <a className="underline" href={evidence.unpublished} target="_blank" rel="noopener noreferrer">Non publié ce trimestre</a>;
      if (row.endettement != null) return 'À vérifier';
      if (past) return 'Donnée ancienne';
      if (row.endettement_known != null) return 'À vérifier';
    }
    if (key === 'valuation' && row.prix_souscription != null && row.prix_reconstitution != null)
      return row.liquidity_basis === 'withdrawal_queue' && !row.liquidity_regime_changed ? 'À vérifier' : 'Non comparable';
    return 'Non documenté';
  };
  return <section className="rounded-2xl bg-slate-950 p-4 text-slate-100" aria-label="Radar des risques">
    <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
      <strong className="uppercase tracking-wider text-teal-300">Radar des risques</strong>
      {row?.latest_period || 'Période inconnue'}
    </div>
    <div className="my-3">
      <h4 className="text-lg font-bold" style={{ color: partialClear ? '#fdba74' : status === 'pending' ? '#cbd5e1' : colors[status] }}>
        {partialClear ? 'Analyse partielle' : statusLabels[status]}
      </h4>
      {partialClear && <p className="mt-1 text-sm text-slate-200">
        {count === 1 ? 'Aucun signal détecté sur le seul axe documenté.' : 'Aucun signal détecté sur les ' + axisCount + ' documentés.'}
      </p>}
      {partial && !partialClear && <p className="text-xs text-orange-300">Analyse partielle</p>}
    </div>
    <div className="flex flex-wrap items-center justify-center gap-4">
      <svg viewBox="0 0 120 120" className="w-36 shrink-0" role="img" aria-label={coverage}>
        {[20,34,49].map(r => <circle key={r} cx="60" cy="60" r={r} fill="none" stroke="#334155"/>)}
        {keys.map((key,i) => <g key={key} transform={'rotate(' + (i*90-90) + ' 60 60)'}>
          <circle cx="60" cy="60" r="49" fill="none" strokeWidth="8" pathLength="100" strokeDasharray="23 77" stroke={colors[level(key)]}/>
        </g>)}
        <text x="60" textAnchor="middle" fill="white" fontSize="10">
          <tspan x="60" y="50" fontSize="13" fontWeight="bold">{axisCount}</tspan>
          <tspan x="60" y="64">{count === 1 ? 'documenté' : 'documentés'}</tspan>
          <tspan x="60" y="77">sur 4</tspan>
        </text>
      </svg>
      <dl className="min-w-0 flex-1 basis-52 text-xs">{keys.map(key =>
        <div key={key} className="flex flex-wrap justify-between gap-1 border-b border-slate-800 py-2">
          <dt title={statusLabels[level(key)]}><span style={{color:colors[level(key)]}}>● </span>{labels[key]}</dt>
          <dd className="font-semibold">{values[key] === null ? missing(key) : values[key].toLocaleString('fr-FR',{maximumFractionDigits:key === 'liquidity' ? 3 : 2}) + ' %'}</dd>
          {key === 'debt' && values.debt === null && past && <dd className="w-full text-slate-300">
            Dernière observation vérifiée dans cet historique · <a className="underline" target="_blank" rel="noopener noreferrer" href={past.url}>
              {past.value.toLocaleString('fr-FR',{maximumFractionDigits:3})} % ({past.period})
            </a>. Exclue des alertes et de la couverture actuelles.
          </dd>}
        </div>)}</dl>
    </div>
    <p className="mt-2 text-xs text-slate-300">Couverture documentaire du diagnostic · <strong>{count * 100 / keys.length + ' %'}</strong></p>
    {signals.map(s => <p key={s.kind} className="mt-2 text-sm"><strong style={{color:colors[s.level]}}>{s.title}</strong> · {s.detail}</p>)}
    {values.liquidity === 0 && <p className="mt-2 text-xs">Une pression nulle ne mesure ni le volume des échanges ni le délai de sortie.</p>}
    <details className="mt-3 text-xs leading-5 text-slate-300">
      <summary className="cursor-pointer text-teal-300">Méthode et source</summary>
      Le gris signale un axe exclu du diagnostic. « À vérifier » indique une validation en attente ou un écart entre sources.
      « Non documenté » signifie que le Radar ne dispose pas de preuve exploitable. Lecture des quatre axes dans le sens horaire depuis le haut. Turquoise pour aucune alerte détectée, bleu pour information, orange pour vigilance et rose pour vigilance forte.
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
      const client = supabase;
      const doc = await client.from('scpi_trajectory_pilot_history').select('source_url')
        .eq('scpi_slug',slug).eq('source_period',row.latest_period).gte('source_confidence',0.95).maybeSingle();
      if (!active) return;
      const source = doc.error ? undefined : doc.data?.source_url;
      setSnapshot({row, source});
      if (row.endettement != null) return;
      const periods = [row.latest_period, ...(row.endettement_period ? [row.endettement_period] : [])];
      const [history, proofs] = await Promise.all([
        client.from('scpi_trajectory_pilot_history')
          .select('scpi_slug,source_period,source_url,qa_status,source_confidence,endettement')
          .eq('scpi_slug',slug).in('source_period',periods),
        client.from('scpi_metric_certifications')
          .select('scpi_slug,source_period,source_url,verification_status,value_numeric')
          .eq('scpi_slug',slug).eq('metric','endettement').in('source_period',periods),
      ]);
      if (active && !history.error && !proofs.error) setSnapshot({row, source,
        evidence:debtEvidence(row, history.data ?? [], proofs.data ?? [])});
    }
    void read().catch(() => { /* Keep any already loaded current row if secondary sources fail. */ });
    return () => { active = false; };
  }, [slug]);
  return <RiskPanel {...(snapshot?.row.scpi_slug === slug ? snapshot : {})} />;
}
