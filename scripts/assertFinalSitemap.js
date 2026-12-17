/**
 * assertFinalSitemap.js
 *
 * Valide dist/sitemap.xml par sa structure, un volume minimal d'URLs et la
 * présence d'URL stratégiques canoniques. La taille en octets n'est pas un
 * signal fiable : un sitemap sans faux <lastmod> peut être plus léger et meilleur.
 */
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const sitemapPath = join(__dirname, '..', 'dist', 'sitemap.xml');

const REQUIRED_URLS = [
  'https://maximusscpi.com/simulateur-immobilier-locatif-vs-scpi/',
  'https://maximusscpi.com/articles/construire-portefeuille-scpi/',
  'https://maximusscpi.com/scpi-expatrie-fiscalite/',
  'https://maximusscpi.com/articles/declaration-revenus-scpi-erreurs/',
  'https://maximusscpi.com/amf-scpi/',
  'https://maximusscpi.com/comparateur-scpi/',
];
const FORBIDDEN_ALIAS_URLS = [
  'https://maximusscpi.com/articles/amf-scpi/',
  'https://maximusscpi.com/articles/scpi-expatrie-fiscalite/',
  'https://maximusscpi.com/articles/tof-scpi/',
];
const MIN_URL_COUNT = 200;

if (!existsSync(sitemapPath)) {
  console.error('❌ dist/sitemap.xml introuvable. Build arrêté.');
  process.exit(1);
}

const content = readFileSync(sitemapPath, 'utf-8');
const urls = [...content.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
const uniqueUrls = new Set(urls);

if (urls.length < MIN_URL_COUNT) {
  console.error(`❌ dist/sitemap.xml trop peu fourni : ${urls.length} URLs (< ${MIN_URL_COUNT}). Build arrêté.`);
  process.exit(1);
}

if (uniqueUrls.size !== urls.length) {
  console.error(`❌ dist/sitemap.xml contient ${urls.length - uniqueUrls.size} URL(s) dupliquée(s). Build arrêté.`);
  process.exit(1);
}

for (const url of REQUIRED_URLS) {
  if (!uniqueUrls.has(url)) {
    console.error(`❌ dist/sitemap.xml ne contient pas : ${url}`);
    process.exit(1);
  }
}

for (const url of FORBIDDEN_ALIAS_URLS) {
  if (uniqueUrls.has(url)) {
    console.error(`❌ Alias non canonique encore présent dans le sitemap : ${url}`);
    process.exit(1);
  }
}

console.log(`✅ DIST SITEMAP FINAL OK : ${urls.length} URLs uniques et politique canonique respectée.`);

const locatifSlug = 'simulateur-immobilier-locatif-vs-scpi';
const readPage = slug => readFileSync(join(__dirname,'..','dist',slug,'index.html'),'utf8');
if (!readPage('simulateurs').includes('href="/' + locatifSlug + '/"')) throw new Error('Lien locatif absent du hub statique');
const page = readPage(locatifSlug);
const canonical = 'https://maximusscpi.com/' + locatifSlug + '/';
if (!page.includes('rel="canonical" href="' + canonical + '"') || /<meta[^>]+name="robots"[^>]+noindex/i.test(page) || (page.match(/<h1\b/gi)||[]).length !== 1) throw new Error('Indexabilité locatif');
const graph = [...page.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m => { const data=JSON.parse(m[1]); return data['@graph'] || [data]; });
for (const type of ['WebApplication','FAQPage','BreadcrumbList']) if (!graph.some(n=>n['@type']===type)) throw new Error('Schéma locatif manquant '+type);

const llms = readFileSync(join(__dirname, '..', 'dist', 'llms.txt'), 'utf8');
if (!llms.includes('](' + canonical + ')') || !llms.includes('## Index des articles éditoriaux') || !llms.includes('| https://maximusscpi.com/articles/')) {
  throw new Error('llms.txt incomplet : outil locatif ou index éditorial absent');
}


/** P0 — vérifier les ressources GEO après l'ensemble des générateurs. */
const robots = readFileSync(join(__dirname, '..', 'dist', 'robots.txt'), 'utf8');
for (const route of ['/llms.txt','/.well-known/ard.json','/.well-known/ai-catalog.json','/.well-known/skills/']) {
  if (!robots.split(/\r?\n/).some(line => line.trim() === 'Allow: ' + route)) {
    throw new Error('robots.txt : autorisation GEO perdue pour ' + route);
  }
}
for (const route of ['/simulateurs/','/simulateur-revenus-nets-scpi/','/simulateur-credit-scpi/','/comparateur-demembrement-scpi/','/simulateur-marche-secondaire-scpi/','/analyses/','/surveillance/']) {
  if (!llms.includes('](https://maximusscpi.com' + route + ')')) {
    throw new Error('llms.txt : lien outil GEO perdu pour ' + route);
  }
}


/** Legacy WordPress: fail if the non-forced 404 is missing or shadowed by SPA fallback. */
const routingRules = readFileSync(join(__dirname, '..', 'dist', '_redirects'), 'utf8');
const legacyRule = routingRules.indexOf('/wp-content/* /404.html 404');
const spaRule = routingRules.indexOf('/* /index.html 200');
if (legacyRule < 0 || spaRule < 0 || legacyRule >= spaRule || routingRules.includes('/wp-content/* /404.html 404!')) {
  throw new Error('Legacy WordPress: non-forced 404 must precede SPA fallback');
}
if (!existsSync(join(__dirname, '..', 'dist', '404.html'))) {
  throw new Error('Legacy WordPress: missing static 404 page');
}
