import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFromText } from './extractor.js';

test('extracte les chiffres clés d’un bulletin avec valeurs avant les libellés', () => {
  const text = `
786,9M€
capitalisation
133,1M€
collecte nette
0,00%
dettes et autres engagements
99,6% TOF(1)
115
locataires
10,5 ans 8,3 ans
WALT (4) WALB (5)
250€/part
prix de souscription
225€
valeur de retrait
3 147 773
nombre de parts
217,17€
valeur de réalisation(1)
254,73€
valeur de reconstitution (1)
5,56€ montant brut distribué au titre du T2
par part en pleine jouissance

ÉVOLUTIONS DU CAPITAL
Période
Volume et montants en fin de période Parts en attente de retrait en fin de période
Souscriptions Retraits
T1 2026 2 615 339 392 301 652 010 - 529 709 903
T2 2026 3 147 773 472 166 786 943 - 533 731 1297

Évolution de l'état locatif Au 31.03.2026 Entrées Sorties Au 30.06.2026
Actifs 34 6(6) - 40
Locataires 94 21 - 115
`;

  const result = extractFromText(text);

  assert.equal(result.chiffres_cles.capitalisation, 786_900_000);
  assert.equal(result.chiffres_cles.taux_occupation_financier, 0.996);
  assert.equal(result.chiffres_cles.prix_part, 250);
  assert.equal(result.chiffres_cles.nombre_parts, 3_147_773);

  assert.equal(result.indicateurs_locatifs.walt, 10.5);
  assert.equal(result.indicateurs_locatifs.walb, 8.3);

  assert.equal(result.valorisation_risque.prix_reconstitution, 254.73);
  assert.equal(result.maximus_indicators.valeur_realisation, 217.17);
  assert.equal(result.maximus_indicators.prix_retrait, 225);
  assert.equal(result.maximus_indicators.endettement, 0);
  assert.equal(result.maximus_indicators.collecte_nette, 133_100_000);
  assert.equal(result.maximus_indicators.nombre_locataires, 115);
  assert.equal(result.maximus_indicators.nombre_immeubles, 40);
  assert.equal(result.maximus_indicators.distribution_par_part, 5.56);
  assert.equal(result.maximus_indicators.parts_attente_retrait, 0);
});


test('CORUM T2 2026 : reconnaît la durée d’engagement locatif sans inventer de WALT', () => {
  for (const [nom, duree] of [
    ['CORUM Origin', 6.05],
    ['CORUM XL', 7.45],
    ['CORUM Eurion', 6.36],
    ['CORUM USA', 8.88],
  ] as const) {
    const extrait = [
      nom,
      'Le profil du patrimoine',
      'Durée moyenne pendant laquelle les locataires',
      'sont engagés à payer leur loyer',
      duree.toFixed(2).replace('.', ',') + ' ANNÉES',
      'SOIT JUSQU’EN NOVEMBRE 2032',
    ].join('\n');
    const donnees = extractFromText(extrait);
    assert.equal(donnees.indicateurs_locatifs.walb, duree, nom);
    assert.equal(donnees.indicateurs_locatifs.duree_bail_restante, duree, nom);
    assert.equal(donnees.indicateurs_locatifs.walt, undefined, nom);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Liaison libellé ↔ montant (régression Kyaneos Pierre T3 2026)
//
// Le bloc réel du bulletin 3T 2026 de Kyaneos Pierre, tel que produit par
// pdf-parse (une valeur par ligne, libellé d'abord) :
//
//   Valeurs de part au 30/06/2026
//   Prix de souscription
//   224 €
//   Valeur IFI*
//   184,42 €
//   Valeur de réalisation*
//   186,49 €
//   Valeur de reconstitution*
//   225,02 €
//   Valeur de retrait*
//   199,36 €
//
// Avant correction, `prix_retrait` recevait 225,02 € (la valeur de
// reconstitution), `valeur_realisation` recevait 184,42 € (la valeur IFI) et
// `prix_reconstitution` recevait 186,49 € (la valeur de réalisation). Chaque
// montant était décalé d'une ligne, avec des valeurs plausibles : aucun test ne
// pouvait le voir sans le PDF officiel.
// ─────────────────────────────────────────────────────────────────────────────

const KYANEOS_T3_BLOC_VALEURS_DE_PART = `
Effet de levier*
1,34
Valeurs de part
au 30/06/2026
Prix de souscription
224 €
Valeur IFI*
184,42 €
Valeur de réalisation*
186,49 €
Valeur de reconstitution*
225,02 €
Valeur de retrait*
199,36 €
Ratio de dettes
25%
`;

test('valeurs de part : chaque montant reste rattaché à son propre libellé', () => {
  const r = extractFromText(KYANEOS_T3_BLOC_VALEURS_DE_PART);

  assert.equal(r.chiffres_cles.prix_part, 224);
  assert.equal(r.maximus_indicators.valeur_realisation, 186.49);
  assert.equal(r.valorisation_risque.prix_reconstitution, 225.02);
  assert.equal(r.maximus_indicators.prix_retrait, 199.36);
});

test('valeurs de part : la valeur IFI n’est jamais publiée comme une autre grandeur', () => {
  const r = extractFromText(KYANEOS_T3_BLOC_VALEURS_DE_PART);

  // 184,42 € est la valeur IFI : elle ne doit apparaître nulle part ailleurs.
  assert.notEqual(r.maximus_indicators.valeur_realisation, 184.42);
  assert.notEqual(r.maximus_indicators.prix_retrait, 184.42);
  assert.notEqual(r.valorisation_risque.prix_reconstitution, 184.42);
});

test('valeurs de part : la forme « montant puis libellé » reste reconnue', () => {
  const r = extractFromText(`
217,17€
valeur de réalisation(1)
254,73€
valeur de reconstitution (1)
225€
valeur de retrait
`);

  assert.equal(r.maximus_indicators.valeur_realisation, 217.17);
  assert.equal(r.valorisation_risque.prix_reconstitution, 254.73);
  assert.equal(r.maximus_indicators.prix_retrait, 225);
});

test('capitalisation : le prix de part voisin n’est pas pris pour la capitalisation', () => {
  const r = extractFromText(`
L'essentiel du trimestre
Collecte brute
+7,7 M €
Prix de part 224 € Capitalisation 458 M€
`);

  assert.equal(r.chiffres_cles.capitalisation, 458_000_000);
});

test('nombre de parts : plusieurs colonnes non alignables ne produisent pas un entier concaténé', () => {
  // Série de quatre trimestres sans séparateur de colonne : aucun alignement
  // n'est démontrable, donc aucune valeur ne doit être publiée.
  const r = extractFromText(`
Évolution du capital
4T 20251T 20262T 20263T 2026
  Nombre de parts
1 965 8671 989 709
2 022 7382 045 350
`);

  assert.equal(r.chiffres_cles.nombre_parts, undefined);
});

test('nombre de parts : une série alignable retient la colonne la plus récente', () => {
  const r = extractFromText(`
Évolution du capital
4T 2025 1T 2026 2T 2026 3T 2026
  Nombre de parts
1 965 867 1 989 709 2 022 738 2 045 350
`);

  assert.equal(r.chiffres_cles.nombre_parts, 2_045_350);
});

test('capitalisation : un montant déjà revendiqué par un autre libellé n’est pas réutilisé', () => {
  // Disposition réelle du bulletin Kyaneos 3T 2026 : chaque montant est sur sa
  // propre ligne, après son libellé. Un motif « montant puis libellé » traversant
  // les sauts de ligne rendrait 224 € comme capitalisation.
  const r = extractFromText(`
Associés
11 276
Prix de part
224 €
Capitalisation
458 M€
`);

  assert.equal(r.chiffres_cles.prix_part, 224);
  assert.equal(r.chiffres_cles.capitalisation, 458_000_000);
});

test('taux de distribution : la mesure voisine du graphique n’est pas retenue', () => {
  // `4,35 %` mesure les loyers encaissés ; le TD publié est `4,28 %`.
  const r = extractFromText(`
Loyers encaissés
sur la période
8 102 549 €
4,35%
Taux de distribution*
4,28%
`);

  // 4,28 % doit valoir 0,0428 ; la décimale binaire n'est exacte à 1e-15.
  const td = r.chiffres_cles.taux_distribution;
  assert.ok(typeof td === 'number' && Math.abs(td - 0.0428) < 1e-9);
});

test('TOF : un libellé coupé et suivi d’un astérisque reste reconnu', () => {
  const r = extractFromText(`
Taux d’occupation
financier*
88,5%
88,5%
5,3%
6,2%
`);

  assert.equal(r.chiffres_cles.taux_occupation_financier, 0.885);
});
