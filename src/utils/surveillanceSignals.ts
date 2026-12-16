import catalog from '../data/scpi_complet.json';
import { createSlugFromName } from './scpiSlugMapper';
import { isPrimaryMarketClosed } from './primaryMarket';
import { normalizeLiquidityBasis } from './certifiedLiquidity';
export type SurveillanceSignalLevel = 'critical' | 'watch' | 'info' | 'clear';
export type SurveillanceSignalKind = 'liquidity' | 'tof' | 'valuation' | 'debt' | 'structure';
export type SurveillanceStatus = SurveillanceSignalLevel | 'pending';

export type SurveillanceDashboardRow = {
  scpi_slug: string;
  latest_period: string | null;
  tof: number | string | null;
  niveau_tof: string | null;
  trajectoire_tof: string | null;
  delta_4obs: number | string | null;
  niveau_liquidite: string | null;
  trajectoire_liquidite: string | null;
  liquidity_basis: string | null;
  liquidity_pressure_pct: number | string | null;
  retrait_attente_pct: number | string | null;
  liquidity_regime_changed: boolean | null;
  liquidity_signal_certification: string | null;
  endettement: number | string | null;
  endettement_known?: number | string | null;
  endettement_period?: string | null;
  endettement_delta_last: number | string | null;
  prix_souscription: number | string | null;
  prix_reconstitution: number | string | null;
  prix_souscription_delta_last?: number | string | null;
  tof_gate: string | null;
  tof_signal_eligible: boolean | null;
  liquidity_gate: string | null;
  liquidity_signal_eligible: boolean | null;
  reconstitution_gate: string | null;
  debt_gate: string | null;
  market_signal_gate: string | null;
  data_gate: string | null;
};

export type SurveillanceSignal = {
  kind: SurveillanceSignalKind;
  level: Exclude<SurveillanceSignalLevel, 'clear'>;
  title: string;
  detail: string;
};

export const SURVEILLANCE_DASHBOARD_SELECT = [
  'scpi_slug',
  'latest_period',
  'tof',
  'niveau_tof',
  'trajectoire_tof',
  'delta_4obs',
  'niveau_liquidite',
  'trajectoire_liquidite',
  'liquidity_basis',
  'liquidity_pressure_pct',
  'retrait_attente_pct',
  'liquidity_regime_changed',
  'liquidity_signal_certification',
  'endettement',
  'endettement_known',
  'endettement_period',
  'endettement_delta_last',
  'prix_souscription',
  'prix_reconstitution',
  'prix_souscription_delta_last',
  'tof_gate',
  'tof_signal_eligible',
  'liquidity_gate',
  'liquidity_signal_eligible',
  'reconstitution_gate',
  'debt_gate',
  'market_signal_gate',
  'data_gate',
].join(',');

export const toSurveillanceNumber = (value: unknown): number | null => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?\d+(?:[.,]\d+)?$/.test(value.trim()))) return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * Référentiel commun : classification descriptive du NIVEAU d'occupation,
 * sans tirer de conclusion de risque à partir de la pente seule.
 * Seuils éditoriaux MaximusSCPI, non réglementaires.
 */
export type TofOccupationTier = 'eleve' | 'satisfaisant' | 'fragile' | 'faible' | 'critique' | 'inconnu';
export const classifyTofOccupation = (value: unknown): TofOccupationTier => {
  const tof = toSurveillanceNumber(value);
  if (tof === null || tof < 0 || tof > 100) return 'inconnu';
  if (tof >= 95) return 'eleve';
  if (tof >= 90) return 'satisfaisant';
  if (tof >= 85) return 'fragile';
  if (tof >= 80) return 'faible';
  return 'critique';
};

export const surveillanceGatePass = (value?: string | null) => Boolean(value?.startsWith('PASS'));

export const formatSurveillanceNumber = (
  value: number | null,
  suffix = '',
  digits = 2,
) =>
  value === null
    ? 'N.D.'
    : `${value.toLocaleString('fr-FR', { maximumFractionDigits: digits })}${suffix}`;

export const surveillanceLevelFromSignals = (
  signals: SurveillanceSignal[],
): SurveillanceSignalLevel => {
  if (signals.some((signal) => signal.level === 'critical')) return 'critical';
  if (signals.some((signal) => signal.level === 'watch')) return 'watch';
  if (signals.some((signal) => signal.level === 'info')) return 'info';
  return 'clear';
};

export const buildSurveillanceSignals = (
  row: SurveillanceDashboardRow,
): SurveillanceSignal[] => {
  const signals: SurveillanceSignal[] = [];
  const axes = observedAxes(row);
  if (!surveillanceGatePass(row.data_gate)) return signals;
  const tof = axes.tof;
  const tofDelta = toSurveillanceNumber(row.delta_4obs);
  const tofTier = classifyTofOccupation(tof);
  const tofEligible = tof !== null;
  const tofTrendBad = tofEligible &&
    (row.trajectoire_tof === 'baisse' || row.trajectoire_tof === 'baisse_forte');
  const tofLevelBad = tofEligible &&
    (tofTier === 'fragile' || tofTier === 'faible' || tofTier === 'critique');
  const tofVeryWeak = tofEligible && (tofTier === 'faible' || tofTier === 'critique');
  const tofExtreme = tofVeryWeak && tofDelta !== null && Math.abs(tofDelta) <= 100 &&
    (tofTier === 'critique' || (row.trajectoire_tof === 'baisse_forte' && tofDelta < 0));

  const liquidityBasis = row.liquidity_basis || '';
  const regimeSuppressed =
    Boolean(row.liquidity_regime_changed) ||
    row.liquidity_signal_certification === 'suppressed_regime_change_pending_data';

  if (regimeSuppressed) {
    signals.push({
      kind: 'structure',
      level: 'info',
      title: 'Changement de régime de liquidité',
      detail:
        'Le signal de liquidité est neutralisé tant que les observations du nouveau régime ne sont pas comparables.',
    });
  }

  const liquidityLevel = row.niveau_liquidite;
  const liquidityTrend = row.trajectoire_liquidite;
  const liquidityEligible =
    axes.liquidity !== null;
  if (!liquidityEligible && !regimeSuppressed && row.liquidity_signal_eligible &&
    surveillanceGatePass(row.liquidity_gate) && row.liquidity_signal_certification === 'trajectory_certified' &&
    normalizeLiquidityBasis(row.liquidity_basis) === 'withdrawal_queue' && liquidityLevel?.startsWith('tension_')) {
    signals.push({kind:'liquidity', level:'watch', title:'Liquidité à vérifier',
      detail:'Le niveau de tension publié et la mesure disponible ne permettent pas de confirmer le ratio.'});
  }
  const liquidityBad =
    liquidityEligible &&
    (
      liquidityLevel === 'tension_significative' ||
      liquidityLevel === 'tension_forte' ||
      liquidityLevel === 'tension_forte_secondaire' ||
      liquidityLevel === 'tension_tres_forte' ||
      liquidityTrend === 'deterioration' ||
      liquidityTrend === 'deterioration_forte'
    );
  const liquidityExtreme = liquidityEligible && liquidityLevel === 'tension_tres_forte';

  const debt = axes.debt;
  const debtDelta = toSurveillanceNumber(row.endettement_delta_last);
  const debtBad = surveillanceGatePass(row.debt_gate) && debt !== null && debt >= 30;
  const debtExtreme = surveillanceGatePass(row.debt_gate) && debt !== null && debt >= 40;

  const criticalContext =
    liquidityExtreme ||
    tofExtreme ||
    (liquidityBad && tofLevelBad && tofTrendBad) ||
    (debtExtreme && (tofLevelBad || liquidityBad));

  if (tofEligible && (tofLevelBad || tofTrendBad)) {
    const tofCritical =
      tofExtreme ||
      (tofLevelBad && liquidityBad && tofTrendBad) ||
      (tofVeryWeak && debtExtreme && tofTrendBad);
    const level: SurveillanceSignal['level'] =
      tofCritical ? 'critical' : tofLevelBad ? 'watch' : 'info';
    const parts = [
      tof !== null ? `TOF ${formatSurveillanceNumber(tof, ' %')}` : null,
      tofDelta !== null
        ? `évolution sur 4 observations ${tofDelta > 0 ? '+' : ''}${formatSurveillanceNumber(tofDelta, ' pt')}`
        : null,
    ].filter(Boolean);
    const interpretation = tof! >= 90
      ? 'Niveau d’occupation satisfaisant. Recul à suivre, sans alerte de risque fondée sur le seul TOF.'
      : tof! >= 85
        ? 'Niveau d’occupation fragile : vigilance justifiée.'
        : 'Occupation faible : vigilance renforcée.';

    signals.push({
      kind: 'tof',
      level,
      title: level === 'info' ? 'Occupation satisfaisante — tendance en baisse'
        : level === 'critical' ? 'Occupation sous vigilance forte' : 'Occupation à surveiller',
      detail: `${parts.join(' · ')} · ${interpretation}`,
    });
  }

  if (liquidityEligible && !liquidityBad && ['surveillance','surveillance_secondaire','tension_secondaire'].includes(liquidityLevel || '')) {
    signals.push({ kind: 'liquidity', level: 'info', title: 'Pression à suivre',
      detail: (liquidityBasis.startsWith('secondary') ? 'Marché secondaire' : 'File de retraits') +
        ' · ' + formatSurveillanceNumber(axes.liquidity!, ' %', 3) });
  }
  if (liquidityBad) {
    const isSecondary = liquidityBasis.startsWith('secondary_market_order_book');
    const metric = toSurveillanceNumber(
      isSecondary ? row.liquidity_pressure_pct : row.retrait_attente_pct,
    );
    const liquidityCritical =
      criticalContext &&
      (
        liquidityExtreme ||
        (liquidityBad && tofLevelBad && tofTrendBad) ||
        (debtExtreme && liquidityBad)
      );

    signals.push({
      kind: 'liquidity',
      level: liquidityCritical ? 'critical' : 'watch',
      title: isSecondary
        ? 'Pression sur le marché secondaire'
        : 'Liquidité sous surveillance',
      detail:
        metric === null
          ? 'Signal certifié de liquidité défavorable.'
          : `${isSecondary ? 'Pression secondaire' : 'File de retraits'} : ${formatSurveillanceNumber(metric, ' %', 3)}`,
    });
  }

  const gap = axes.valuation;
  if (gap !== null) {
    if (Math.abs(gap) >= 10) {
      signals.push({
        kind: 'valuation',
        level: 'watch',
        title: 'Écart de valorisation marqué',
        detail: `Prix / valeur de reconstitution : ${gap > 0 ? '+' : ''}${formatSurveillanceNumber(gap, ' %')}`,
      });
    } else if (Math.abs(gap) >= 5) {
      signals.push({
        kind: 'valuation',
        level: 'info',
        title: 'Écart de valorisation à suivre',
        detail: `Prix / valeur de reconstitution : ${gap > 0 ? '+' : ''}${formatSurveillanceNumber(gap, ' %')}`,
      });
    }
  }

  if (debtBad && debt !== null) {
    const debtCritical =
      criticalContext &&
      debtExtreme &&
      (tofLevelBad || liquidityBad);

    signals.push({
      kind: 'debt',
      level: debtCritical ? 'critical' : 'watch',
      title: debtCritical
        ? 'Endettement élevé avec signal concordant'
        : 'Endettement à surveiller',
      detail: `${formatSurveillanceNumber(debt, ' %')}${
        debtDelta !== null
          ? ` · variation ${debtDelta > 0 ? '+' : ''}${formatSurveillanceNumber(debtDelta, ' pt')}`
          : ''
      }`,
    });
  }

  return signals;
};

export const getSurveillanceStatus = (
  row?: SurveillanceDashboardRow | null,
): SurveillanceStatus => {
  if (!row || !surveillanceGatePass(row.data_gate)) return 'pending';
  const signals = buildSurveillanceSignals(row);
  if (!signals.length && Object.values(observedAxes(row)).every(value => value === null)) return 'pending';
  return surveillanceLevelFromSignals(signals);
};


export const statusLabels: Record<SurveillanceStatus, string> = {
  pending: 'Non documenté', clear: 'Aucun signal détecté sur les données disponibles',
  info: 'Information', watch: 'Vigilance', critical: 'Vigilance forte',
};

function percent(value: unknown) {
  const n = toSurveillanceNumber(value);
  return n !== null && n >= 0 && n <= 100 ? n : null;
}

// Le catalogue peut suspendre une comparaison même quand le tableau de bord a des chiffres.
const valuationHeld = new Set((catalog as Array<Record<string, unknown>>)
  .filter(item => item['Décote/Surcote QA'] === 'manual_review' ||
    (Array.isArray(item.maximus_disabled_features) && item.maximus_disabled_features.includes('undated_valuation_comparison')) ||
    isPrimaryMarketClosed({ metricProvenance: item.maximus_metric_provenance as Record<string, unknown> }))
  .map(item => createSlugFromName(String(item['Nom SCPI']))));

// Politique interne V3. Les niveaux de pression restent calculés par la vue certifiée.
export function observedAxes(row?: SurveillanceDashboardRow | null) {
  const empty = { tof: null, debt: null, valuation: null, liquidity: null };
  if (!row || !surveillanceGatePass(row.data_gate)) return empty;
  const tof = row.tof_signal_eligible && surveillanceGatePass(row.tof_gate) ? percent(row.tof) : null;
  const debt = surveillanceGatePass(row.debt_gate) ? percent(row.endettement) : null;
  const basis = normalizeLiquidityBasis(row.liquidity_basis);
  const queue = basis === 'withdrawal_queue';
  const secondary = basis === 'secondary_market_order_book';
  const waiting = percent(row.retrait_attente_pct);
  const pressure = percent(row.liquidity_pressure_pct);
  // Même grille que scpi_trajectory_pilot_liquidity. Un conflit suspend l’axe.
  const expected = waiting === null ? null : waiting < 1 ? 'faible' : waiting < 2 ? 'surveillance'
    : waiting < 5 ? 'tension_significative' : waiting < 10 ? 'tension_forte' : 'tension_tres_forte';
  const consistent = queue ? expected === row.niveau_liquidite &&
    (row.liquidity_pressure_pct == null || pressure === waiting) :
    secondary && ['marche_secondaire_couvert','surveillance_secondaire','tension_secondaire','tension_forte_secondaire'].includes(row.niveau_liquidite || '');
  const liquidity = consistent && !row.liquidity_regime_changed && row.liquidity_signal_eligible &&
    surveillanceGatePass(row.liquidity_gate) && ['trajectory_certified', 'level_only'].includes(row.liquidity_signal_certification || '') &&
    row.niveau_liquidite && row.niveau_liquidite !== 'non_calculable'
    ? percent(queue ? row.retrait_attente_pct : secondary ? row.liquidity_pressure_pct : null) : null;
  const price = toSurveillanceNumber(row.prix_souscription);
  const value = toSurveillanceNumber(row.prix_reconstitution);
  const gap = !valuationHeld.has(row.scpi_slug) && queue && !row.liquidity_regime_changed && row.liquidity_signal_certification !== 'suppressed_regime_change_pending_data' && surveillanceGatePass(row.market_signal_gate) &&
    surveillanceGatePass(row.reconstitution_gate) && price !== null && value !== null && price > 0 && value > 0
    ? (price - value) * 100 / value : null;
  return { tof, debt, liquidity, valuation: gap !== null && Number.isFinite(gap) ? gap : null };
}
