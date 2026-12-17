import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('un seul menu sticky de six rubriques sur le gabarit commun', () => {
  const page = read('src/components/OptimizedScpiLandingPage.tsx');
  const app = read('src/ScpiApp.tsx');
  const navigation = read('src/components/ScpiDecisionHubPortal.tsx');
  assert.match(page, /<ScpiDecisionHubPortal/);
  assert.doesNotMatch(app, /<ScpiDecisionHubPortal/);
  assert.match(navigation, /sticky top-16/);
  assert.match(navigation, /aria-label="Navigation dans la fiche SCPI"/);
  for (const id of ['scpi-synthese','radar-scpi','trajectoire-scpi',
    'scpi-patrimoine','scpi-risques-frais','scpi-documents']) {
    assert.ok(navigation.includes("id: '" + id + "'"), 'Menu item missing: ' + id);
  }
  assert.match(navigation, /document\.getElementById\('radar-scpi'\)/);
  assert.match(navigation, /window\.history\.pushState/);
  assert.match(navigation, /window\.location\.hash/);
  assert.match(navigation, /window\.addEventListener\('hashchange', restoreHash\)/);
  assert.match(navigation, /scrollToSection\(matchingSection\.id, 'auto'\)/);
  assert.match(navigation, /atBottom && docs/);
  assert.match(navigation, /MAX_SELECTION_SIZE = 6/);
  assert.match(navigation, /aria-current=/);
});

test('sections et sources sont accessibles sans bloc documentaire devant le titre', () => {
  const page = read('src/components/OptimizedScpiLandingPage.tsx');
  assert.match(page, /id="scpi-synthese"/);
  assert.match(page, /id="scpi-patrimoine"/);
  assert.match(page, /id="scpi-risques-frais"/);
  assert.match(page, /id="scpi-documents"/);
  assert.match(page, /id="scpi-simulateur"/);
  const title = page.indexOf('id="scpi-synthese"');
  const sources = page.indexOf('<ScpiPublicationQualityNotice');
  assert.ok(title > 0 && sources > title, 'Sources must follow the SCPI title');
  assert.ok(sources > page.indexOf('id="scpi-documents"'), 'Sources must live in Documents');
  assert.match(page, /data-testid="scpi-sources-details"/);
  assert.match(page, /data-testid="scpi-financial-details"/);
  assert.ok(page.indexOf('<ScpiVisualAnalysis') < page.indexOf('id="scpi-patrimoine"'));
  assert.ok(page.indexOf('id="scpi-patrimoine"') < page.indexOf('id="scpi-risques-frais"'));
  assert.ok(page.indexOf('id="scpi-risques-frais"') < page.indexOf('id="scpi-documents"'));
});

test('aucune altération des gates et données financières', () => {
  const page = read('src/components/OptimizedScpiLandingPage.tsx');
  assert.match(page, /isPublishedWithReserves\(realScpiData\)/);
  assert.match(page, /isFeatureDisabled\(realScpiData,'uncertified_history_comparison'\)/);
  assert.match(page, /isFeatureDisabled\(realScpiData,'suitability_recommendations'\)/);
  assert.match(page, /<ScpiOfficialFacts scpi=\{realScpiData\}/);
  assert.match(page, /<ScpiPublicationQualityNotice scpi=\{realScpiData\}/);
  assert.match(page, /<ThematicSimulator/);
});

test('les liens profonds mobiles sont recalés après hydratation sans capter la navigation utilisateur', () => {
  const navigation = read('src/components/ScpiDecisionHubPortal.tsx');
  assert.match(navigation, /window\.setTimeout\(reconcileScroll, delay\)/);
  assert.match(navigation, /\[120, 420, 1100, 2400\]/);
  assert.match(navigation, /window\.location\.hash !== expectedHash/);
  assert.match(navigation, /userInteracted \|\|/);
  assert.match(navigation, /window\.addEventListener\('wheel', suspendAutoRestore/);
  assert.match(navigation, /window\.addEventListener\('touchstart', suspendAutoRestore/);
  assert.match(navigation, /window\.addEventListener\('pointerdown', suspendAutoRestore/);
  assert.match(navigation, /cancelPendingCorrections\(\)/);
  assert.match(navigation, /window\.removeEventListener\('load', restoreHash\)/);
  assert.doesNotMatch(navigation, /setInterval\(/);
});

test('la fiche premium équilibre données, risques et échange avec le conseiller', () => {
  const page = read('src/components/OptimizedScpiLandingPage.tsx');
  const shell = read('scripts/generateOptimizedStaticPages.js');
  const risk = page.indexOf('data-testid="scpi-primary-risk"');
  const td = page.indexOf('data-testid="scpi-td-metric"');
  const pga = page.indexOf('<PgaMetricCard');
  const primary = page.indexOf('data-testid="scpi-primary-lead-cta"');
  assert.ok(risk > 0 && risk < td && td < pga && pga < primary);
  assert.match(page, /Risque de perte en capital\./);
  assert.match(page, /Revenus non garantis, liquidité limitée\. Les performances passées ne préjugent pas des performances futures\./);
  assert.match(page, /onClick=\{scrollToLeadForm\}/);
  assert.match(page, /Un conseil personnalisé nécessite au préalable un recueil de votre situation/);
  assert.doesNotMatch(page, /Votre capital investi à 100%|Réponse 24 h|Réponse sous 24 h/);
  assert.match(shell, /data-testid="scpi-primary-risk"/);
  assert.match(shell, /Risque de perte en capital\./);
  assert.match(shell, /const yieldValue = toNumber\(/);
  assert.match(shell, /const price = subscriptionClosed \? null : toNumber\(/);
  assert.match(page, /if \(!Number\.isFinite\(amount\)\) return 'Non disponible'/);
  assert.match(page, /Number\.isFinite\(value\) \? value\.toLocaleString/);
  assert.match(page, /htmlFor="scpi-lead-email"/);
  assert.match(page, /id="scpi-lead-email"/);
});

test('le nouveau gabarit ne subit plus les réécritures DOM du correctif historique', () => {
  const app = read('src/ScpiApp.tsx');
  const header = read('src/components/Header.tsx');
  assert.doesNotMatch(app, /<ScpiPageVisualPolish/);
  assert.match(header, /currentView === 'scpi-landing'/);
  assert.match(header, /isScpiLanding \? "xl:hidden" : "lg:hidden"/);
});
