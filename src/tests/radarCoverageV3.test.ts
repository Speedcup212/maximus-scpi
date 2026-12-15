import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RiskPanel } from '../components/RiskRadar';
import { observedAxes, getSurveillanceStatus, type SurveillanceDashboardRow } from '../utils/surveillanceSignals';
import { annualRiskTrend } from '../utils/annualRiskTrend';
import type { VerifiedAnnualScpiRow } from '../components/trajectory/scpiAnnualHistoryData';

// Ces scénarios vérifient l'abstention et l'indépendance du modèle.
// Les champs supplémentaires ne sont pas raccordés aux vues de production.
describe('V3 • limites du périmètre et rendu', () => {
  const unknown = {scpi_slug:'test', data_gate:'PASS', latest_period:'2026-T3'} as SurveillanceDashboardRow;
  it.each([
    ['2 • collecte brute −80 %', {collecteBrute:[100,20]}],
    ['4 • distribution maintenue avec résultat en baisse',{resultat:[12,8],distribution:[10,10]}],
    ['12 • collecte volontairement limitée',{collecteBrute:[100,20],collecteLimitee:true}],
    ['13 • distribution exceptionnelle',{plusValuesDistribuees:4}],
  ])('%s ne produit aucune fausse conclusion', (_,extra) => {
    const row = {...unknown,...extra};
    expect(getSurveillanceStatus(row)).toBe('pending');
    expect(renderToStaticMarkup(createElement(RiskPanel, {row}))).toContain('Non documenté');
  });
  it('14 • la collecte élevée ne modifie pas la baisse patrimoniale', () => {
    const rows = [100,90,80].map((v,i)=>({scpi_slug:'test',fiscal_year:2023+i,valeur_realisation_par_part:v,collecteBrute:1000*i}));
    expect(annualRiskTrend(rows as unknown as VerifiedAnnualScpiRow[],'valeur_realisation_par_part')?.repeated).toBe(true);
  });
  it('7 • la revue manuelle du catalogue prévaut sur un calcul possible', () => {
    const row = {...unknown,scpi_slug:'sofidynamic',prix_souscription:150,prix_reconstitution:100,
      liquidity_basis:'withdrawal_queue',market_signal_gate:'PASS',reconstitution_gate:'PASS'};
    expect(observedAxes(row).valuation).toBeNull();
  });
  it('16 • hors ligne aucun axe ni note ne sont inventés', () => {
    const html = renderToStaticMarkup(createElement(RiskPanel, {}));
    expect(html).toContain('Non documenté');
    expect(html).not.toMatch(/Aucun signal détecté|\/100|NaN/);
  });
  it('17 • zéro part en attente ne prouve pas une activité de marché', () => {
    const row = {...unknown,liquidity_basis:'withdrawal_queue',liquidity_gate:'PASS',liquidity_signal_eligible:true,
      niveau_liquidite:'faible',liquidity_signal_certification:'trajectory_certified',retrait_attente_pct:0,volume:0};
    expect(renderToStaticMarkup(createElement(RiskPanel, {row}))).toContain('ni le volume des échanges ni le délai de sortie');
  });
});

describe('Radar des risques • lisibilité de la couverture', () => {
  const partial = {scpi_slug:'test', data_gate:'PASS', latest_period:'2026-T3',
    tof:96, tof_gate:'PASS', tof_signal_eligible:true, liquidity_basis:'withdrawal_queue',
    liquidity_gate:'PASS', liquidity_signal_eligible:true, niveau_liquidite:'faible',
    liquidity_signal_certification:'trajectory_certified', retrait_attente_pct:0} as SurveillanceDashboardRow;
  const render = (row: SurveillanceDashboardRow) => renderToStaticMarkup(createElement(RiskPanel, {row}));
  it('identifie la couverture partielle sans donner une note', () => {
    const html = render(partial);
    expect(html).toContain('aria-label="Radar des risques"');
    expect(html).toContain('aria-label="2 axes documentés sur 4"');
    expect(html).toContain('50 %');
    expect(html).toContain('Analyse partielle</h4>');
    expect(html).not.toMatch(/2\/4|V3/);
  });
  it('conserve la priorité de la vigilance forte', () => {
    const html = render({...partial, retrait_attente_pct:20, niveau_liquidite:'tension_tres_forte'});
    expect(html).toContain('Vigilance forte</h4>');
    expect(html).toContain('Analyse partielle');
  });
  it('distingue la couverture complète', () => {
    const html = render({...partial, endettement:12, debt_gate:'PASS', market_signal_gate:'PASS',
      reconstitution_gate:'PASS', prix_souscription:100, prix_reconstitution:100});
    expect(html).toContain('100 %');
    expect(html).not.toContain('Analyse partielle');
  });
});
