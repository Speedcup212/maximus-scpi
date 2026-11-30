/**
 * Régressions mesurées sur le bulletin officiel PERIAL Hospitalité Europe
 * 2026-T3 (PDF émetteur, 12 pages, 692 339 octets).
 *
 * Les textes ci-dessous reproduisent, ligne pour ligne, l'ordre de lecture rendu
 * par `pdf-parse` sur ce document : c'est cet ordre — et non la géométrie de la
 * page — qui a produit les deux défauts corrigés ici.
 *
 * Défaut 1 — répartition : les libellés étaient capturés par un préfixe glouton
 * de ligne, et la section sectorielle retombait sur le document entier faute de
 * tableau lisible. La vue SQL stricte a alors reçu 224 % de secteurs et 259,40 %
 * de géographie, donc `cap_consistency_issues > 0` pour la SCPI.
 *
 * Défaut 2 — prix de souscription : la valeur était `0,181`, c'est-à-dire les
 * 181 € publiés divisés par 1000, lus dans la phrase « moins de 30 € de dette ».
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFromText } from './extractor.js';

/** Page « Patrimoine » du bulletin 2026-T3, telle que rendue par pdf-parse. */
const PATRIMOINE = `Où est investie votre
épargne aujourd’hui ? 
29
Immeubles
29
Baux
15,5 ans
Durée ferme des baux
164 407 m
2
Superficie totale
Répartition sectorielle
Répartition géographique
Pays-Bas
3,9 %
Allemagne
65,9 %
Espagne
18,0 %
Italie
12,2 %
Un patrimoine de 29 immeubles réparti dans 4 pays d’Europe (hors France) qui bénéficie de baux de 
longue durée.
Chiffres au 30 septembre 2026
Alternatifs 
(résidence 
étudiante)
Santé et 
éducation
60,7%
38,9%
Hôtels,
tourisme,
loisirs
0,5%
Portefeuille PERIAL Hospitalité Europe - Clinique « Lindlar »
352 M€
AUM (Assets Under Management) : valeur totale 
des actifs immobiliers gérés par la SCPI.
7
BULLETIN TRIMESTRIEL D’INFORMATION | 3
e
 TRIMESTRE 2026 PERIAL HOSPITALITÉ EUROPE

 
Gestion immobilière 
Chercher à sécuriser les loyers :
un travail du quotidien au service
de votre épargne 
Le patrimoine de la SCPI est occupé à près de 100%, ce qui assure une stabilité locative.
TOP 5
41,9%
3
e
 trim. 2026
5,2 M€
20 suivants
53,9%
2
e
 trim. 2026
5,5 M€
Reste
4,1%
Principaux locataires
Avertissements : les performances passées ne préjugent pas des performances futures. 
Des locataires diversifiés
Le montant des loyers 
encaissés sur la période 
Parmi  nos  29  locataires,  les  5  plus  importants  
en    termes    de    loyers    versés    ce    trimestre        
représentent   41,9%   des   loyers.  Moins   les   
sources  de  revenus  sont  concentrées,  plus  les  
risques  en  cas  d’impayés  sont  lissés. 
`;

/** Page « Chiffres clés » puis page « Souscription », dans l'ordre du PDF. */
const CHIFFRES_ET_SOUSCRIPTION = `Chiffres clés 
Votre SCPI au 30 septembre 2026
1 840 008
Nombre de parts en circulation 
Le  nombre  total  de  parts  détenues  par  
l’ensemble  des  associés.  Avec  le  prix  de  la  
part,  il  détermine  la  taille  réelle  de  votre  
SCPI.
 
62 257
Parts en attente de retrait 
Le capital de la SCPI 
333 041 448 €
Capitalisation 
L’endettement de la SCPI 
28,3 %
Endettement   maximal   autorisé   par   les   
statuts : 40 % 
Taux d’endettement 
Le  rapport  entre  les  dettes  de  la  SCPI  et  la  
valeur  de  son  patrimoine.  
L’occupation financière 
98,2 %
Taux d’Occupation Financier (TOF) 
Le taux d’occupation financier mesure la part 
des  loyers  facturés  par  rapport  au  potentiel 
locatif  total  du  portefeuille  immobilier  de  la 
SCPI. 
À date, il se compose de : 
•  98,2 % de locaux occupés
•    1,8  %  de  locaux  vacants  en  recherche  de  
locataires
140,49 €
au 30/06/2026
Valeur de réalisation 
175,06 €
    au 30/06/2026
Valeur de reconstitution 
Elle encadre le prix de souscription, fixé à plus 
ou moins 10 % de cette valeur.
Souscription 
Investir dans PERIAL 
Hospitalité Europe
Le prix de souscription est fixé par la Société de Gestion dans les conditions légales en vigueur : ce prix doit être compris 
entre plus ou moins 10 % de la valeur de reconstitution de la SCPI.
181 € 
Prix de souscription
165,61 € 
Prix de retrait
Commission de souscription
8,5 % HT
Sur votre prix de souscription de 181 €, environ 
15,39 € HT financent la recherche de nouveaux 
immeubles  pour  la  SCPI. 
`;

const total = (items: { poids: number }[]): number =>
  Math.round(items.reduce((sum, item) => sum + item.poids, 0) * 10_000) / 100;

test('PERIAL Hospitalité Europe 2026-T3 : la géographie est lue comme une partition à 100 %', () => {
  const r = extractFromText(PATRIMOINE);

  assert.deepEqual(
    r.repartition_geographique.map((i) => [i.pays, i.poids]).sort(),
    [
      ['Allemagne', 0.659],
      ['Espagne', 0.18],
      ['Italie', 0.122],
      ['Pays-Bas', 0.039],
    ].sort(),
    'les quatre pays publiés, et eux seuls',
  );
  // 65,9 + 18,0 + 12,2 + 3,9 = 100,0 : la géographie était mesurée à 259,40 %
  // en production avant correction.
  assert.equal(total(r.repartition_geographique), 100, 'total géographique publié = 100 %');
  assert.equal(r._meta.breakdown_issues?.geographique, undefined);
});

test('PERIAL Hospitalité Europe 2026-T3 : aucun agrégat inventé quand le secteur n’est pas lisible', () => {
  const r = extractFromText(PATRIMOINE);

  // Le camembert sectoriel porte trois parts qui totalisent 100,1 %. Le rendu
  // texte les place APRÈS la légende de la géographie, sans séparateur de page
  // exploitable : le lecteur ne peut pas démontrer que 60,7 / 38,9 / 0,5
  // appartiennent au tableau « sectorielle » plutôt qu'au bloc suivant.
  // Publier les 224 % mesurés en production serait le défaut ; rendre quatre
  // pays sous l'étiquette « secteur » en serait un autre. Aucune part n'est
  // donc publiée, et le refus est nommé.
  assert.deepEqual(r.repartition_sectorielle, []);
  assert.equal(r._meta.breakdown_issues?.sectorielle, 'EMPTY');
  assert.equal(total(r.repartition_sectorielle), 0);
});

test('PERIAL Hospitalité Europe 2026-T3 : les pourcentages voisins ne sont pas des secteurs', () => {
  const r = extractFromText(PATRIMOINE);

  const labels = r.repartition_sectorielle.map((i) => i.secteur.toLowerCase());
  for (const parasite of ['indicateurs esg au 30/09/2026', 'top 5', 'reste', 'loisirs']) {
    assert.ok(!labels.includes(parasite), `« ${parasite} » n’est pas un secteur`);
  }
  // La concentration locataires (41,9 % + 53,9 % + 4,1 %) et l'ESG (71 %)
  // appartiennent à d'autres blocs de la page, en dessous du tableau.
  assert.ok(total(r.repartition_sectorielle) < 85, 'aucun total partiel n’est publié');
});

test('PERIAL Hospitalité Europe 2026-T3 : le prix de souscription est 181 €, pas 0,181 €', () => {
  const r = extractFromText(CHIFFRES_ET_SOUSCRIPTION);

  assert.equal(r.chiffres_cles.prix_part, 181);
  // « moins de 30 € de dette » et « plus ou moins 10 % de cette valeur » sont
  // des phrases de la page, pas des prix.
  assert.notEqual(r.chiffres_cles.prix_part, 0.181);
  assert.notEqual(r.chiffres_cles.prix_part, 30);
  assert.notEqual(r.chiffres_cles.prix_part, 10);
});

test('PERIAL Hospitalité Europe 2026-T3 : le nombre de parts ne fusionne pas deux cellules', () => {
  const r = extractFromText(CHIFFRES_ET_SOUSCRIPTION);

  // Avant correction : « 1 840 008 » et « 62 257 » (parts en attente de
  // retrait) étaient concaténés en 20 261 840 008.
  assert.equal(r.chiffres_cles.nombre_parts, 1_840_008);
});

test('le prix publié, le nombre de parts et la capitalisation sont cohérents entre eux', () => {
  const r = extractFromText(CHIFFRES_ET_SOUSCRIPTION);

  const parts = r.chiffres_cles.nombre_parts;
  const capitalisation = r.chiffres_cles.capitalisation;
  const prix = r.chiffres_cles.prix_part;
  assert.ok(parts && capitalisation && prix, 'les trois champs sont lus');

  // Capitalisation = parts × prix : le rapport doit valoir 1. C'est exactement
  // la garde `cap_consistency_issues` de la vue SQL stricte, qui bascule la
  // SCPI en FAIL_STRICT au-delà de 20 % d'écart.
  const ratio = capitalisation / (parts * prix);
  assert.ok(
    Number.isFinite(ratio) && Math.abs(ratio - 1) <= 0.02,
    `ratio capitalisation/(parts × prix) = ${ratio}`,
  );
});

test('un tableau sectoriel lisible reste publié avec ses vrais libellés', () => {
  const texte = `Répartition sectorielle
Bureaux 45,0 %
Commerces 25,0 %
Logistique 20,0 %
Santé 10,0 %
Répartition géographique
France 60,0 %
Allemagne 40,0 %
`;
  const r = extractFromText(texte);

  assert.deepEqual(
    r.repartition_sectorielle.map((i) => [i.secteur, i.poids]),
    [['Bureaux', 0.45], ['Commerces', 0.25], ['Logistique', 0.2], ['Santé', 0.1]],
  );
  assert.deepEqual(
    r.repartition_geographique.map((i) => [i.pays, i.poids]),
    [['France', 0.6], ['Allemagne', 0.4]],
  );
  assert.equal(r._meta.breakdown_issues, undefined);
});

test('un total de répartition au-dessus de 115 % est refusé, jamais publié', () => {
  const texte = `Répartition sectorielle
Bureaux 45,0 %
Commerces 25,0 %
Logistique 20,0 %
Santé 60,0 %
`;
  const r = extractFromText(texte);

  // 45 + 25 + 20 + 60 = 150 % : aucune partition ne peut dépasser 100 %.
  assert.deepEqual(r.repartition_sectorielle, []);
  assert.equal(r._meta.breakdown_issues?.sectorielle, 'IMPLAUSIBLE_TOTAL');
});

test('un total de répartition sous 85 % est refusé, jamais publié', () => {
  const texte = `Répartition sectorielle
Bureaux 45,0 %
Commerces 25,0 %
`;
  const r = extractFromText(texte);

  // 70 % : des lignes manquent, le total ne décrit plus le portefeuille.
  assert.deepEqual(r.repartition_sectorielle, []);
  assert.equal(r._meta.breakdown_issues?.sectorielle, 'IMPLAUSIBLE_TOTAL');
});

test('une légende de camembert repliée sur plusieurs lignes garde son libellé entier', () => {
  const texte = `Répartition sectorielle
Hôtels,
tourisme,
loisirs
60,0%
Bureaux
40,0%
`;
  const r = extractFromText(texte);

  assert.deepEqual(
    r.repartition_sectorielle.map((i) => [i.secteur, i.poids]),
    [['Hôtels, tourisme, loisirs', 0.6], ['Bureaux', 0.4]],
  );
  // Aucune répartition géographique n'est annoncée : le refus est nommé au
  // lieu de laisser croire que la SCPI n'a pas de géographie.
  assert.equal(r._meta.breakdown_issues?.geographique, 'EMPTY');
});
