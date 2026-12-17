import { describe, expect, it } from 'vitest';
import {
  buildSurveillanceSignals,
  getSurveillanceStatus,
  type SurveillanceDashboardRow,
} from '../utils/surveillanceSignals';

const row = (
  overrides: Partial<SurveillanceDashboardRow> = {},
): SurveillanceDashboardRow => ({
  scpi_slug: 'test-scpi',
  latest_period: '2026-T2',
  tof: 95,
  niveau_tof: 'eleve',
  trajectoire_tof: 'stable',
  delta_4obs: 0,
  niveau_liquidite: 'faible',
  trajectoire_liquidite: 'stable',
  liquidity_basis: 'withdrawal_queue',
  liquidity_pressure_pct: null,
  retrait_attente_pct: 0,
  liquidity_regime_changed: false,
  liquidity_signal_certification: 'trajectory_certified',
  endettement: 10,
  endettement_delta_last: 0,
  prix_souscription: 200,
  prix_reconstitution: 205,
  prix_souscription_delta_last: 0,
  tof_gate: 'PASS',
  tof_signal_eligible: true,
  liquidity_gate: 'PASS',
  liquidity_signal_eligible: true,
  reconstitution_gate: 'PASS',
  debt_gate: 'PASS',
  market_signal_gate: 'PASS',
  data_gate: 'PASS',
  ...overrides,
});

describe('shared surveillance signal engine', () => {
  it('neutralizes liquidity after a regime change instead of inventing a withdrawal signal', () => {
    const signals = buildSurveillanceSignals(row({
      liquidity_basis: 'secondary_market_order_book',
      liquidity_regime_changed: true,
      liquidity_signal_certification: 'suppressed_regime_change_pending_data',
      niveau_liquidite: 'non_calculable',
      trajectoire_liquidite: 'regime_change_data_pending',
      retrait_attente_pct: 12.5,
      liquidity_pressure_pct: null,
      liquidity_signal_eligible: false,
      liquidity_gate: 'PASS_PENDING_REGIME',
    }));

    expect(signals).toEqual([
      expect.objectContaining({
        kind: 'structure',
        level: 'info',
        title: 'Changement de régime de liquidité',
      }),
    ]);
    expect(signals.some((signal) => signal.kind === 'liquidity')).toBe(false);
  });

  it('uses secondary-market pressure and never labels it as a withdrawal queue', () => {
    const signals = buildSurveillanceSignals(row({
      liquidity_basis: 'secondary_market_order_book',
      niveau_liquidite: 'tension_forte_secondaire',
      trajectoire_liquidite: 'stable',
      liquidity_pressure_pct: 10.1876,
      retrait_attente_pct: null,
      liquidity_signal_certification: 'trajectory_certified',
    }));

    const liquidity = signals.find((signal) => signal.kind === 'liquidity');
    expect(liquidity).toEqual(expect.objectContaining({
      title: 'Pression sur le marché secondaire',
      level: 'watch',
    }));
    expect(liquidity?.detail).toContain('Pression secondaire');
    expect(liquidity?.detail).not.toContain('File de retraits');
  });

  it('raises strong vigilance only for an extreme or concordant deterioration', () => {
    const signals = buildSurveillanceSignals(row({
      tof: 83.7,
      niveau_tof: 'faible',
      trajectoire_tof: 'baisse_forte',
      delta_4obs: -5.7,
    }));

    expect(signals.find((signal) => signal.kind === 'tof')).toEqual(
      expect.objectContaining({ level: 'critical' }),
    );
    expect(getSurveillanceStatus(row({
      tof: 83.7,
      niveau_tof: 'faible',
      trajectoire_tof: 'baisse_forte',
      delta_4obs: -5.7,
    }))).toBe('critical');
  });

  it('suppresses valuation-gap alerts on a secondary-market regime', () => {
    const signals = buildSurveillanceSignals(row({
      liquidity_basis: 'secondary_market_order_book',
      prix_souscription: 250,
      prix_reconstitution: 200,
    }));

    expect(signals.some((signal) => signal.kind === 'valuation')).toBe(false);
  });

  it('returns pending when the global data gate does not pass', () => {
    expect(getSurveillanceStatus(row({ data_gate: 'FAIL' }))).toBe('pending');
  });
});

import { observedAxes, toSurveillanceNumber } from '../utils/surveillanceSignals';
import { annualRiskTrend } from '../utils/annualRiskTrend';
import { aggregateGlobalPortfolioTrajectory } from '../utils/clientPortfolioTrajectory';
import type { VerifiedAnnualScpiRow } from '../components/trajectory/scpiAnnualHistoryData';
import cohort from '../data/certified_scpi_cohort.json';

describe('V3 • diagnostic sans score global', () => {
  const critical = row({ retrait_attente_pct:20, niveau_liquidite:'tension_tres_forte' });
  it.each([
    [0.1,'faible','clear'], [1,'surveillance','info'], [2,'tension_significative','watch'],
    [5,'tension_forte','watch'], [10,'tension_tres_forte','critical'], [20,'tension_tres_forte','critical'],
  ] as const)('1 • file %s', (retrait_attente_pct,niveau_liquidite,expected) => {
    expect(getSurveillanceStatus(row({retrait_attente_pct,niveau_liquidite}))).toBe(expected);
  });
  const point = (fiscal_year:number, valeur_realisation_par_part:number) =>
    ({scpi_slug:'test', fiscal_year, valeur_realisation_par_part} as VerifiedAnnualScpiRow);
  it('3 • baisse de 20 %, rupture et répétition', () => {
    const key = 'valeur_realisation_par_part';
    const rows = [point(2024,100),point(2025,80)];
    expect(annualRiskTrend(rows,key)).toMatchObject({repeated:false,change:-20});
    expect(annualRiskTrend([point(2023,110),...rows],key)?.repeated).toBe(true);
    expect(annualRiskTrend([point(2022,120),rows[1]],key)).toBeNull();
  });
  it('5 • TOF isolé de 78 % puis recul confirmé', () => {
    expect(getSurveillanceStatus(row({tof:78, delta_4obs:null}))).toBe('watch');
    expect(getSurveillanceStatus(row({tof:78,delta_4obs:-17,trajectoire_tof:'baisse_forte'}))).toBe('critical');
  });
  it('6–7 • dette 45 %, surcote et décote isolées', () => {
    expect(getSurveillanceStatus(row({endettement:45}))).toBe('watch');
    for (const prix_souscription of [150,250]) expect(getSurveillanceStatus(row({prix_souscription}))).toBe('watch');
  });
  it('8–9 • aucun axe artificiel, aucune bonification liée au rendement ou au TRI', () => {
    const missing = row({tof:null,endettement:null,prix_souscription:null,retrait_attente_pct:null});
    expect(getSurveillanceStatus(missing)).toBe('pending');
    expect(observedAxes(missing)).toEqual({tof:null,debt:null,valuation:null,liquidity:null});
    const recent = {...critical,td:8,tri:null};
    expect(getSurveillanceStatus(recent)).toBe('critical');
  });
  it('10–11 • aucun report de la file au marché fixe ou changé', () => {
    expect(observedAxes({...critical,liquidity_basis:'fixed_capital_market'}).liquidity).toBeNull();
    expect(getSurveillanceStatus({...critical,liquidity_regime_changed:true})).toBe('info');
  });
  it('15 • conflit ou dernière donnée périmée', () => {
    expect(observedAxes({...critical,niveau_liquidite:'faible'}).liquidity).toBeNull();
    expect(observedAxes({...critical,liquidity_signal_certification:'stale_last_known'}).liquidity).toBeNull();
  });
  it('16–18 • indisponibilité et position de 1 % en vigilance forte', () => {
    const positions = [critical,row()].map((trajectory,i)=>({trajectory,slug:String(i),name:String(i),currentValue:i?99:1}));
    expect(aggregateGlobalPortfolioTrajectory(positions,true).unverifiedPercent).toBe(100);
    expect(aggregateGlobalPortfolioTrajectory(positions)).toMatchObject({overallStatus:'critical',riskExposurePercent:1});
  });
  it('19 • entrée vide, non numérique ou hors domaine', () => {
    for(const x of [null,' ',false,NaN,Infinity,'0xff',[]]) expect(toSurveillanceNumber(x)).toBeNull();
    expect(observedAxes(row({endettement:-1,tof:101,prix_reconstitution:0,retrait_attente_pct:-1}))).toEqual({debt:null,tof:null,valuation:null,liquidity:null});
  });
  it('20 • cohorte 69 sans doublon', () => {
    expect(new Set(cohort.slugs).size).toBe(69);
    expect(cohort.slugs).toHaveLength(69);
  });
});
