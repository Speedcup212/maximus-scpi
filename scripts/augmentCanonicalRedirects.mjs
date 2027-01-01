import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const redirectsPath = path.join(__dirname, '../public/_redirects');

const canonicalRootSlugs = [
  'amf-scpi',
  'orias-scpi',
  'dic-scpi',
  'note-information-scpi',
  'tof-scpi',
  'capitalisation-scpi',
  'decote-valeur-reconstitution-scpi',
  'endettement-scpi',
  'rendement-net-scpi',
  'frais-scpi',
  'risques-scpi',
  'delai-jouissance-scpi',
  'scpi-demembrement',
  'scpi-ifi',
  'scpi-expatrie-fiscalite',
  'scpi-sci-is-fiscalite',
  'societes-de-gestion-scpi',
  'gestionnaire-scpi',
  'choisir-scpi',
  'combien-investir-scpi',
  'scpi-commerce',
  'scpi-hotellerie-tourisme',
  'scpi-revenus-etrangers'
];

if (!fs.existsSync(redirectsPath)) {
  console.error('❌ public/_redirects introuvable. Exécuter generateRedirectsSSG.js avant ce script.');
  process.exit(1);
}

// Sociétés de gestion : une seule adresse publique, /societe-gestion/{slug}/.
const managerRoutes = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/data/managerCanonicalRoutes.json'), 'utf-8'));
const managerConfigSource = fs.readFileSync(path.join(__dirname, '../src/data/managementCompanyArticlesConfig.ts'), 'utf-8');
const managerSlugs = [...managerConfigSource.matchAll(/^    slug: '([a-z0-9-]+)',/gm)].map((match) => match[1]);
const orphanTargets = Object.values(managerRoutes.managers).filter((slug) => !managerSlugs.includes(slug));
if (managerSlugs.length === 0 || orphanTargets.length > 0) {
  console.error(`❌ Redirections gestionnaires sans page cible : ${orphanTargets.join(', ') || 'configuration vide'}`);
  process.exit(1);
}
const managerRedirects = [
  ...Object.entries(managerRoutes.managers).map(([from, slug]) => [`/${from}`, `/societe-gestion/${slug}/`]),
  ...managerSlugs.map((slug) => [`/articles/${slug}`, `/societe-gestion/${slug}/`]),
  ...Object.entries(managerRoutes.hubs).map(([from, to]) => [`/${from}`, to])
];

let redirects = fs.readFileSync(redirectsPath, 'utf-8');
const marker = '# Redirections 301 aliases pédagogiques → URL racine canonique';
const rules = [
  ...canonicalRootSlugs.flatMap((slug) => [
    `/articles/${slug} /${slug}/ 301!`,
    `/articles/${slug}/ /${slug}/ 301!`
  ]),
  ...managerRedirects.flatMap(([from, to]) => [`${from} ${to} 301!`, `${from}/ ${to} 301!`])
];
const block = `\n${marker}\n${rules.join('\n')}\n`;

// Idempotence pour les builds locaux successifs.
if (!redirects.includes(marker)) {
  const fallbackMarker = '# Fallback pour toutes les autres routes vers la SPA';
  if (redirects.includes(fallbackMarker)) {
    redirects = redirects.replace(fallbackMarker, `${block}\n${fallbackMarker}`);
  } else {
    redirects += block;
  }
  fs.writeFileSync(redirectsPath, redirects, 'utf-8');
}

console.log(`✅ Redirections canoniques : ${rules.length} règles, dont ${managerRedirects.length} adresses gestionnaires en double.`);
