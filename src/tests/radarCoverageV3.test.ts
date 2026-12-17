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

import { debtEvidence, type DebtDocument, type DebtProof } from '../utils/radarEvidence';

describe('Preuves datées hors diagnostic', () => {
  const row = {scpi_slug:'test', latest_period:'2026-T3', data_gate:'PASS', debt_gate:'PASS_EVOLUTION',
    endettement:null, endettement_period:'2025-T4', endettement_known:'45'} as SurveillanceDashboardRow;
  const doc: DebtDocument = {scpi_slug:'test',source_period:'2025-T4',endettement:45,
    qa_status:'manual_verified_official', source_url:'https://example.org/doc.pdf',source_confidence:1};
  const proof: DebtProof = {scpi_slug:'test',source_period:'2026-T3',source_url:doc.source_url,
    verification_status:'manual_verified_official_not_reported',value_numeric:null};
  it('ne compte jamais une ancienne valeur comme axe actuel ou alerte', () => {
    const evidence = debtEvidence(row,[doc],[]);
    const html = renderToStaticMarkup(createElement(RiskPanel,{row,evidence}));
    expect(html).toContain('45 % (2025-T4)');
    expect(html).toContain('0 axes documentés sur 4');
    expect(html).not.toContain('Non publié ce trimestre');
    expect(getSurveillanceStatus(row)).toBe('pending');
  });
  it('exige une attestation explicite de non-publication', () => {
    expect(debtEvidence(row,[],[proof]).unpublished).toBe(doc.source_url);
    expect(debtEvidence(row,[],[{...proof,source_period:'2026-T2'}]).unpublished).toBeUndefined();
  });
  it('respecte le zéro et la preuve de contrôle automatique', () => {
    const automatic = {...doc,endettement:0,qa_status:'auto_verified'};
    const zero = {...row,endettement_known:0};
    expect(debtEvidence(zero,[automatic],[]).historical).toBeUndefined();
    expect(debtEvidence(zero,[automatic],[{...proof,source_period:doc.source_period,
      verification_status:'auto_verified_with_evidence',value_numeric:0}]).historical?.value).toBe(0);
  });
  it('bloque sources contradictoires, indisponibles, ambiguës ou non vérifiées', () => {
    for (const docs of [[],[doc,doc],[{...doc,endettement:44}],[{...doc,scpi_slug:'other'}],
      [{...doc,source_url:'javascript:void(0)'}],[{...doc,source_confidence:.5}],[{...doc,qa_status:'pending'}],
      [doc,{...doc,source_period:'2026-T3'}]]) expect(debtEvidence(row,docs,[]).historical).toBeUndefined();
    for (const change of [{endettement:0},{data_gate:'FAIL'},{debt_gate:'FAIL'},{endettement_period:'2027-T1'}])
      expect(debtEvidence({...row,...change},[doc],[]).historical).toBeUndefined();
  });
});
