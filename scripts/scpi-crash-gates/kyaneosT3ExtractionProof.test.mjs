// Preuve de l'appariement libellé ↔ montant sur un bulletin réel (Kyaneos Pierre
// T3 2026). Vérifie les deux propriétés qui rendent la preuve crédible :
//
//   1. la preuve ÉCHOUE sur la sortie d'avant correction — une preuve qui passerait
//      aussi bien avant qu'après ne prouverait rien ;
//   2. la preuve REFUSE un document dont l'empreinte n'est pas celle de la ligne
//      de bulletin publiée — sinon elle prouverait autre chose que le document lu.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KYANEOS_T3_BULLETIN_ROW,
  KYANEOS_T3_EXPECTED,
  assertOfficialDocument,
  compareExtraction,
  compareWiredExtraction,
  sha256,
} from './kyaneosT3ExtractionProof.mjs';

/** Extraction telle que produite AVANT correction, mesures du 29/11/2026. */
const PRE_FIX_EXTRACTION = Object.freeze({
  chiffres_cles: {
    capitalisation: 224,
    prix_part: 224,
    nombre_parts: 1.96586719897092e27,
  },
  maximus_indicators: {
    prix_retrait: 225.02,
    valeur_realisation: 184.42,
  },
  valorisation_risque: {
    prix_reconstitution: 186.49,
  },
});

/** Extraction après correction, relevée sur le PDF officiel (parcours ligne à ligne). */
const POST_FIX_EXTRACTION = Object.freeze({
  chiffres_cles: {
    capitalisation: 458_000_000,
    prix_part: 224,
    taux_occupation_financier: 0.885,
    taux_distribution: 0.0428,
  },
  maximus_indicators: {
    prix_retrait: 199.36,
    valeur_realisation: 186.49,
  },
  valorisation_risque: {
    prix_reconstitution: 225.02,
  },
});

/** Extraction issue du parcours RACCORDÉ : série géométrique + capitalisation précise. */
const WIRED_EXTRACTION = Object.freeze({
  chiffres_cles: {
    capitalisation: 458_158_000,
    prix_part: 224,
    taux_occupation_financier: 0.885,
    taux_distribution: 0.0428,
    nombre_parts: 2_045_350,
  },
  maximus_indicators: {
    prix_retrait: 199.36,
    valeur_realisation: 186.49,
  },
  valorisation_risque: {
    prix_reconstitution: 225.02,
  },
});

test('la preuve échoue sur l’extraction d’avant correction', () => {
  const proof = compareExtraction(PRE_FIX_EXTRACTION);

  assert.equal(proof.complete, false);
  assert.ok(proof.matched < proof.total);

  const byMetric = new Map(proof.checks.map((c) => [c.metric, c]));
  // Les trois décalages d'une ligne observés en production.
  assert.equal(byMetric.get('valeurRealisation').actual, 184.42);
  assert.equal(byMetric.get('valeurRetrait').actual, 225.02);
  assert.equal(byMetric.get('valeurReconstitution').actual, 186.49);
  assert.equal(byMetric.get('valeurRealisation').status, 'MISMATCH');
  assert.equal(byMetric.get('valeurRetrait').status, 'MISMATCH');
  assert.equal(byMetric.get('valeurReconstitution').status, 'MISMATCH');
  // La capitalisation recevait le prix de part.
  assert.equal(byMetric.get('capitalisationEur').status, 'MISMATCH');
});

test('la preuve passe sur l’extraction d’après correction du raccordement', () => {
  const proof = compareWiredExtraction(WIRED_EXTRACTION);

  assert.equal(proof.complete, true);
  assert.equal(proof.matched, proof.total);
  assert.equal(proof.total, 8);
  assert.deepEqual(proof.blockedBy, []);
  assert.equal(proof.mode, 'wired-extension-pipeline');
});

test('le parcours raccordé refuse encore une valeur de parts fausse', () => {
  // Le raccordement ne doit pas rendre la preuve complaisante : une mauvaise
  // colonne (2025-T4 au lieu de 2026-T3) est un échec de plein droit.
  const proof = compareWiredExtraction({
    ...WIRED_EXTRACTION,
    chiffres_cles: { ...WIRED_EXTRACTION.chiffres_cles, nombre_parts: 1_965_867 },
  });

  assert.equal(proof.complete, false);
  assert.deepEqual(proof.blockedBy, ['nombreParts:MISMATCH']);
});

test('le parcours raccordé refuse une capitalisation restée à l’encart arrondi', () => {
  const proof = compareWiredExtraction(POST_FIX_EXTRACTION);

  assert.equal(proof.complete, false);
  assert.ok(proof.blockedBy.includes('capitalisationEur:MISMATCH'));
  assert.ok(proof.blockedBy.includes('nombreParts:ABSENT'));
});

test('la preuve d’avant raccordement reste non complète par construction', () => {
  // `compareExtraction` mesure encore le seul extracteur ligne à ligne : sur le
  // document réel elle rend 6/8 (parts illisibles + capitalisation arrondie), et
  // c'est cette non-complétude qui rend la preuve non vacuous.
  const proof = compareExtraction(POST_FIX_EXTRACTION);

  assert.equal(proof.complete, false);
  assert.equal(proof.partsRefusal.status, 'REFUSED_UNALIGNABLE_COLUMNS');
  assert.ok(proof.matched < proof.total);
});

test('la preuve signale une métrique absente plutôt que de la tolérer', () => {
  const proof = compareExtraction({
    chiffres_cles: {},
    maximus_indicators: {},
    valorisation_risque: {},
  });

  assert.equal(proof.complete, false);
  assert.equal(proof.matched, 0);
  for (const check of proof.checks) {
    assert.equal(check.status, 'ABSENT', check.metric);
  }
});

test('un nombre de parts publié malgré des colonnes non alignables est signalé', () => {
  const proof = compareExtraction({
    ...POST_FIX_EXTRACTION,
    chiffres_cles: { ...POST_FIX_EXTRACTION.chiffres_cles, nombre_parts: 1_965_867 },
  });

  assert.equal(proof.complete, false);
  assert.equal(proof.partsRefusal.status, 'UNEXPECTED_PUBLISHED');
});

test('la preuve refuse un document qui n’est pas celui de la ligne de bulletin', () => {
  const otherSha = 'f'.repeat(64);
  assert.throws(
    () => assertOfficialDocument(otherSha),
    /DOCUMENT_NOT_OFFICIAL/,
  );
});

test('la preuve refuse une empreinte illisible', () => {
  assert.throws(() => assertOfficialDocument(''), /DOCUMENT_SHA_UNREADABLE/);
  assert.throws(() => assertOfficialDocument(undefined), /DOCUMENT_SHA_UNREADABLE/);
  assert.throws(() => assertOfficialDocument('abc'), /DOCUMENT_SHA_UNREADABLE/);
});

test('la preuve accepte exactement l’empreinte de la ligne de bulletin', () => {
  assert.equal(assertOfficialDocument(KYANEOS_T3_BULLETIN_ROW.pdfSha256), true);
  assert.equal(KYANEOS_T3_BULLETIN_ROW.pdfSha256.length, 64);
});

test('l’empreinte recalculée d’un contenu est stable et conforme à sha256', () => {
  const buf = Buffer.from('contenu de test', 'utf8');
  assert.equal(sha256(buf), sha256(buf));
  assert.match(sha256(buf), /^[0-9a-f]{64}$/);
  assert.notEqual(sha256(buf), sha256(Buffer.from('contenu de test ', 'utf8')));
});

test('les valeurs attendues portent toutes leur page et leur unité', () => {
  for (const [key, spec] of Object.entries(KYANEOS_T3_EXPECTED)) {
    assert.equal(typeof spec.page, 'number', key);
    assert.ok(spec.page >= 1 && spec.page <= 9, key);
    assert.equal(typeof spec.unit, 'string', key);
    assert.equal(typeof spec.value, 'number', key);
  }
});
