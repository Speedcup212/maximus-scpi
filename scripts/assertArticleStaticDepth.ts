import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { articleTemplates } from '../src/data/articleTemplatesConfig';
import pilots from '../src/data/premiumEditorialPilots.json';
import { renderPilotMarkdown } from '../src/utils/pilotEditorialRender.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distArticlesDir = path.join(__dirname, '../dist/articles');
const manifestPath = path.join(distArticlesDir, 'react-prerender-manifest.json');
const auditDir = path.join(distArticlesDir, '.prerender-audit');
// Article React ↔ published static HTML parity is mandatory, never advisory.
const strictPrerender = true;

const stripText = (html: string) => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/\s+/g, ' ')
  .trim();

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

const extractRoot = (html: string) => {
  const rootStart = html.search(/<div\s+id=["']root["'][^>]*>/i);
  if (rootStart === -1) throw new Error('div#root absent');
  const openEnd = html.indexOf('>', rootStart);
  if (openEnd === -1) throw new Error('ouverture #root invalide');

  const divTag = /<div\b[^>]*>|<\/div>/gi;
  divTag.lastIndex = openEnd + 1;
  let depth = 1;
  let match: RegExpExecArray | null;
  let closeStart = -1;
  while ((match = divTag.exec(html))) {
    if (/^<div\b/i.test(match[0])) depth += 1;
    else depth -= 1;
    if (depth === 0) {
      closeStart = match.index;
      break;
    }
  }
  if (closeStart === -1) throw new Error('fermeture #root absente');

  return {
    opening: html.slice(rootStart, openEnd + 1),
    inner: html.slice(openEnd + 1, closeStart)
  };
};

const finishWithFailures = (failures: string[]) => {
  console.error(`❌ Parité React ↔ HTML statique rompue : ${failures.length} anomalie(s)`);
  failures.slice(0, 60).forEach((failure) => console.error(`   - ${failure}`));

  if (strictPrerender) {
    process.exit(1);
  }

  console.warn('⚠️ Contrôle SEO statique non bloquant : déploiement poursuivi. Définir SEO_PRERENDER_STRICT=1 pour rendre ces anomalies bloquantes.');
  process.exit(0);
};

if (!fs.existsSync(manifestPath)) {
  const message = 'Manifest de pré-rendu React absent.';
  if (strictPrerender) {
    console.error(`❌ ${message}`);
    process.exit(1);
  }

  console.warn(`⚠️ ${message} Contrôle SEO statique ignoré car le pré-rendu est configuré comme non bloquant.`);
  process.exit(0);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
const manifestMap = new Map((manifest.articles || []).map((entry: any) => [entry.slug, entry]));
const templates = articleTemplates.filter((entry) => entry.indexable !== false);
const failures: string[] = [];
let minChars = Number.POSITIVE_INFINITY;
let minH2 = Number.POSITIVE_INFINITY;

if (manifest.count !== templates.length) {
  failures.push(`manifest : ${manifest.count} articles au lieu de ${templates.length}`);
}

for (const article of templates) {
  const filePath = path.join(distArticlesDir, article.slug, 'index.html');
  if (!fs.existsSync(filePath)) {
    failures.push(`${article.slug}: HTML absent`);
    continue;
  }

  const pilot = pilots.articles.find(entry => entry.slug === article.slug);
  // Le Markdown accessible aux agents doit provenir du même rendu React.
  // Il ne peut pas conserver un titre Supabase historique divergent.
  const markdownPath = path.join(distArticlesDir, article.slug, 'index.md');
  if (!fs.existsSync(markdownPath)) {
    failures.push(`${article.slug}: version Markdown absente`);
  } else {
    const markdown = fs.readFileSync(markdownPath, 'utf8');
    const expectedStart = `# ${article.title}\n\n${article.metaDescription}\n\n`;
    if (!markdown.startsWith(expectedStart)) {
      failures.push(`${article.slug}: Markdown non aligné avec la source éditoriale React`);
    }
    if (pilot && markdown !== renderPilotMarkdown(pilot)) {
      failures.push(`${article.slug}: Markdown pilote divergent (texte, tableaux ou sources)`);
    }
    if (markdown.length < 1200) {
      failures.push(`${article.slug}: Markdown trop court pour restituer l'article React`);
    }
  }

  // Certaines pages possèdent des overrides SEO validés après le pré-rendu.
  // Le contrôle strict title React/HTML est activé sur l'article corrigé,
  // sans bloquer les autres overrides historiques de la chaîne existante.
  if (article.slug === 'rendement-scpi-2025-tdvm-taux-distribution') {
    const htmlTitle = fs.readFileSync(filePath, 'utf8').match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    if (htmlTitle !== article.title) {
      failures.push(`${article.slug}: title HTML différent du SEOHead React`);
    }
  }

  // Les anciens tableaux de « TDVM 2026 » sont obsolètes depuis la réforme ASPIM.
  if (article.slug === 'rendement-scpi-2025-tdvm-taux-distribution') {
    const published = fs.readFileSync(filePath, 'utf8');
    if (/TDVM\s+(?:moyen|202[2-9]|brut)|TDVM\s+2026\s+réaliste/i.test(published)) {
      failures.push(`${article.slug}: ancienne définition TDVM présentée comme actuelle`);
    }
  }

  const html = fs.readFileSync(filePath, 'utf-8');
  let root;
  try {
    root = extractRoot(html);
  } catch (error: any) {
    failures.push(`${article.slug}: ${error.message}`);
    continue;
  }

  if (!root.opening.includes('data-react-prerender="true"')) {
    failures.push(`${article.slug}: marqueur de pré-rendu React absent`);
  }
  if (!root.opening.includes(`data-react-prerender-slug="${article.slug}"`)) {
    failures.push(`${article.slug}: slug de pré-rendu incohérent`);
  }
  if (root.inner.includes('article-seo-shell') || root.inner.includes('data-seo-depth="enhanced"')) {
    failures.push(`${article.slug}: ancien contenu SEO parallèle encore présent`);
  }

  if (pilot) {
    for (const section of pilot.sections) {
      if (!root.inner.includes(`data-pilot-section-content="${section.id}"`)) failures.push(`${article.slug}: section pilote absente : ${section.id}`);
    }
    if (!root.inner.includes(`data-pilot-article="${pilot.slug}"`)) failures.push(`${article.slug}: source pilote absente du rendu final`);
    if (pilot.sections[0].id !== 'reponse') failures.push(`${article.slug}: réponse directe absente`);
  }
  const textLength = stripText(root.inner).length;
  const h1Count = (root.inner.match(/<h1\b/gi) || []).length;
  const h2Count = (root.inner.match(/<h2\b/gi) || []).length;
  minChars = Math.min(minChars, textLength);
  minH2 = Math.min(minH2, h2Count);

  if (textLength < 2200) failures.push(`${article.slug}: contenu React statique trop court (${textLength} caractères)`);
  if (h1Count < 1) failures.push(`${article.slug}: H1 absent du rendu React`);
  if (h2Count < 5) failures.push(`${article.slug}: profondeur insuffisante (${h2Count} H2)`);

  const manifestEntry: any = manifestMap.get(article.slug);
  if (!manifestEntry) {
    failures.push(`${article.slug}: absent du manifest React`);
  } else if (manifestEntry.rootHash !== hash(root.inner.trim())) {
    const snapshot = path.join(auditDir, article.slug + '.baseline');
    if (fs.existsSync(snapshot)) {
      const initial = fs.readFileSync(snapshot, 'utf8').trim();
      const actual = root.inner.trim();
      let index = 0;
      while (index < initial.length && index < actual.length && initial[index] === actual[index]) index++;
      if (initial === actual) {
        failures.push(`${article.slug}: HTML identique au snapshot, mais manifest.rootHash=${manifestEntry.rootHash}, hash réel=${hash(actual)}`);
        continue;
      }
      const before = initial.slice(index, index + 130).replace(/\\s+/g, ' ');
      const after = actual.slice(index, index + 130).replace(/\\s+/g, ' ');
      failures.push(`${article.slug}: différentiel à ${index} — AVANT=${JSON.stringify(before)} APRÈS=${JSON.stringify(after)}`);
    } else failures.push(`${article.slug}: le HTML final diverge du rendu React capturé (baseline indisponible)`);
  }
}

// Les captures de comparaison ne font jamais partie de la production.
if (fs.existsSync(auditDir)) fs.rmSync(auditDir, { recursive: true, force: true });

if (failures.length) {
  finishWithFailures(failures);
}

console.log(`✅ Parité React ↔ HTML certifiée : ${templates.length}/${templates.length} articles · minimum ${minChars} caractères · minimum ${minH2} H2.`);
