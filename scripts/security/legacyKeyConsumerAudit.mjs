/**
 * Audit des consommateurs de clé sur les bundles déployés — collecte des faits.
 *
 * Deux usages :
 *
 *   node scripts/security/legacyKeyConsumerAudit.mjs --report <dir>
 *       Lit un dossier de captures déjà obtenues (`<sha256_du_slug>.bin` + `.hdr`) et écrit
 *       un constat JSON. **Aucun appel réseau** : le dossier vient d'une capture fournisseur
 *       faite par `collectReadback.mjs --capture` ou par une session autorisée.
 *
 *   node scripts/security/legacyKeyConsumerAudit.mjs --compare <report.json>
 *       Compare le constat au registre du manifeste et sort en 1 si le registre sous-estime
 *       un consommateur ou ignore une fonction déployée.
 *
 * Ce script ne déploie rien, n'écrit aucun secret et ne modifie aucune fonction. Un rapport
 * ne contient que des noms, des versions, des verdicts et des empreintes : jamais une valeur
 * de clé, ni un contenu de module.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { parseMultipartFunctionBody } from './collectReadback.mjs';
import {
  classifyBundleKeyConsumption,
  diffRegistryAgainstEvidence,
  partitionByRepoPresence,
  verdictBlocksRevocation,
} from './legacyKeyConsumerEvidence.mjs';
import { buildManifest, FUNCTIONS_DIR } from './edgeFunctionDeploymentManifest.mjs';

const HERE = new URL('.', import.meta.url).pathname;

/** Lit l'en-tête `content-type` d'un fichier `.hdr` au format `curl -D`. */
function contentTypeFromHeaderFile(path) {
  const text = readFileSync(path, 'latin1');
  for (const line of text.split('\n')) {
    if (line.toLowerCase().startsWith('content-type:')) return line.slice('content-type:'.length).trim();
  }
  return '';
}

/**
 * Lit le fichier d'accompagnement d'une capture.
 *
 * Le corps multipart ne porte **ni slug ni version** — seulement un `deployment_id`
 * `<projet>_<uuid>_<version>`. L'identité d'une capture vient donc de la requête qui l'a
 * produite, consignée ici, et le `deployment_id` lu dans le corps sert à la contrôler.
 */
function readCaptureIndex(dir) {
  const path = join(dir, 'captures.json');
  if (!existsSync(path)) return null;
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(parsed.captures)) throw new Error('AUDIT_CAPTURE_INDEX_MALFORMED');
  return new Map(parsed.captures.map((c) => [c.key, c]));
}

/** Préfixe de `deployment_id` : identité du projet, contrôlée avant tout constat. */
function deploymentProjectRef(raw, contentType) {
  const { metadata } = parseMultipartFunctionBody(raw, contentType);
  const id = typeof metadata?.deployment_id === 'string' ? metadata.deployment_id : '';
  return id.split('_')[0] || null;
}

/**
 * Construit le constat depuis un dossier de captures.
 *
 * Le nom de fichier ne fait pas foi : il est un SHA tronqué, utile au rangement seulement.
 * Une capture sans identité lisible est refusée plutôt que rangée sous un nom deviné.
 */
export function collectEvidenceFromCaptureDir(dir) {
  const absolute = resolve(dir);
  if (!existsSync(absolute)) throw new Error(`AUDIT_CAPTURE_DIR_ABSENT:${absolute}`);
  const index = readCaptureIndex(absolute);
  const bins = readdirSync(absolute).filter((f) => f.endsWith('.bin')).sort();
  if (bins.length === 0) throw new Error('AUDIT_CAPTURE_DIR_EMPTY');

  const evidence = [];
  const refused = [];
  for (const bin of bins) {
    const key = bin.slice(0, -'.bin'.length);
    const hdr = join(absolute, `${key}.hdr`);
    if (!existsSync(hdr)) {
      refused.push({ key, reason: 'HEADER_MISSING' });
      continue;
    }
    const contentType = contentTypeFromHeaderFile(hdr);
    const raw = readFileSync(join(absolute, bin));
    let parsed;
    try {
      parsed = parseMultipartFunctionBody(raw, contentType);
    } catch (error) {
      refused.push({ key, reason: String(error?.message ?? error) });
      continue;
    }

    const declared = index?.get(key) ?? null;
    // Repli : un bundle arborescent nomme sa fonction dans son point d'entrée.
    const entry = typeof parsed.metadata?.deno2_entrypoint_path === 'string'
      ? parsed.metadata.deno2_entrypoint_path
      : '';
    const fromEntrypoint = /^source\/([^/]+)\//.exec(entry)?.[1] ?? null;
    const slug = declared?.slug ?? fromEntrypoint;
    if (!slug) {
      refused.push({ key, reason: 'SLUG_UNREADABLE' });
      continue;
    }
    if (fromEntrypoint && declared?.slug && fromEntrypoint !== declared.slug) {
      refused.push({ key, reason: 'SLUG_CONTRADICTS_ENTRYPOINT' });
      continue;
    }

    const projectRef = deploymentProjectRef(raw, contentType);
    if (declared?.projectRef && projectRef && declared.projectRef !== projectRef) {
      refused.push({ key, reason: 'PROJECT_MISMATCH' });
      continue;
    }

    const classification = classifyBundleKeyConsumption(parsed.files);
    evidence.push({
      name: slug,
      verdict: classification.verdict,
      bodySha256: createHash('sha256').update(raw).digest('hex'),
      moduleCount: parsed.files.length,
      directLegacy: classification.directLegacy,
      directAnon: classification.directAnon,
      directDbUrl: classification.directDbUrl,
      guardedHelper: classification.guardedHelper,
    });
  }

  evidence.sort((a, b) => a.name.localeCompare(b.name));
  return {
    schema: 'legacy-key-consumer-audit-v1',
    captured: evidence.length,
    refused,
    blocking: evidence.filter((e) => verdictBlocksRevocation(e.verdict)).map((e) => e.name),
    evidence,
  };
}

const SOURCE_EXISTS = (name) => existsSync(join(FUNCTIONS_DIR, name, 'index.ts'));

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const mode = process.argv[2];
  const target = process.argv[3];

  if (mode === '--report') {
    if (!target) {
      console.error('Usage : --report <dossier de captures>');
      process.exit(2);
    }
    const report = collectEvidenceFromCaptureDir(target);
    const partition = partitionByRepoPresence(report.evidence, SOURCE_EXISTS);
    report.patchableFromRepo = partition.patchableFromRepo;
    report.sourceAbsent = partition.sourceAbsent;
    const out = join(target, 'audit.json');
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Captures analysées : ${report.captured} (refusées : ${report.refused.length})`);
    console.log(`Bloquants de révocation mesurés : ${report.blocking.length}`);
    console.log(`  patchables depuis le dépôt : ${report.patchableFromRepo.length}`);
    console.log(`  sources absentes du dépôt  : ${report.sourceAbsent.length}`);
    console.log(`Rapport : ${out}`);
    process.exit(report.refused.length === 0 ? 0 : 1);
  }

  if (mode === '--compare') {
    if (!target) {
      console.error('Usage : --compare <audit.json>');
      process.exit(2);
    }
    const report = JSON.parse(readFileSync(resolve(target), 'utf8'));
    const manifest = buildManifest();
    const divergences = diffRegistryAgainstEvidence(manifest, report.evidence);
    const blocking = divergences.filter((d) => d.blocksRevocation);
    for (const d of divergences) console.log(` - ${d.code}: ${d.name} — ${d.detail}`);
    console.log(`Divergences : ${divergences.length} (bloquantes : ${blocking.length})`);
    process.exit(blocking.length === 0 ? 0 : 1);
  }

  console.error('Modes : --report <dossier> | --compare <audit.json>');
  process.exit(2);
}
