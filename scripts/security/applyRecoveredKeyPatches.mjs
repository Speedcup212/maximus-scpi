/**
 * Écrit le patch clé nommée sur les dix sources récupérées, puis rend un rapport par fichier.
 *
 * Ce script est volontairement **explicite** : il refuse une source déjà patchée, il exige
 * que l'inverse du patch restitue l'empreinte établie avant la récupération, et il imprime
 * l'écart de lignes de chaque fichier. Il n'invente aucune forme : tout ce qui n'est pas
 * reconnu par `applyKeyOnlyPatch` échoue ici, avant d'écrire quoi que ce soit.
 *
 * Usage :
 *   node scripts/security/applyRecoveredKeyPatches.mjs --dry-run
 *   node scripts/security/applyRecoveredKeyPatches.mjs --write [--report <json>]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

import { applyKeyOnlyPatch, assertOnlyKeyChanges } from './applyKeyOnlyPatch.mjs';
import {
  readRecoveredProvenance,
  REPO_ROOT,
} from './edgeFunctionDeploymentManifest.mjs';
import { inverseKeyOnlyPatch } from './recoveredSourcePatchProvenance.mjs';

/** Les dix sources récupérées qui lisent encore directement la clé legacy. */
export const LEGACY_SOURCES = Object.freeze([
  'clever-endpoint',
  'scpi-annual-external-discover',
  'scpi-annual-novaxia-lite',
  'scpi-annual-source-validate',
  'scpi-backfill-discover-cron',
  'scpi-backfill-extract',
  'scpi-historical-backfill',
  'scpi-product-page-discover',
  'scpi-quarterly-certify',
  'scpi-strict-tof-repair',
]);

const KEY_NAME = 'scpi_agents';

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function planPatches(io = {}) {
  const readFileImpl = io.readFileImpl ?? ((p) => readFileSync(p, 'utf8'));
  const recovery = readRecoveredProvenance();
  const rows = [];
  for (const name of LEGACY_SOURCES) {
    const rec = recovery.entries.get(name);
    if (!rec) throw new Error(`SOURCE_NOT_IN_PROVENANCE:${name}`);
    const abs = join(REPO_ROOT, rec.destination);
    const source = readFileImpl(abs);
    const { patched, changes } = applyKeyOnlyPatch(source, { name: KEY_NAME });
    assertOnlyKeyChanges(source, patched);

    // Le seul contrôle qui compte : l'inverse doit rendre le corps récupéré, à l'octet près.
    const inverse = inverseKeyOnlyPatch(patched, KEY_NAME);
    const matches = inverse.filter(({ text }) => sha256(text) === rec.expectedSha256);
    if (matches.length !== 1) {
      throw new Error(`INVERSE_NOT_UNIQUE:${name}:${matches.length}`);
    }

    rows.push({
      name,
      path: rec.destination,
      form: changes.find((c) => c.kind === 'KEY_RESOLUTION_REPLACED').form,
      keyLine: changes.find((c) => c.kind === 'KEY_RESOLUTION_REPLACED').line,
      before: changes.find((c) => c.kind === 'KEY_RESOLUTION_REPLACED').before,
      after: changes.find((c) => c.kind === 'KEY_RESOLUTION_REPLACED').after,
      originalSha256: rec.expectedSha256,
      originalBytes: rec.declaredBytes,
      patchedSha256: sha256(patched),
      patchedBytes: Buffer.byteLength(patched, 'utf8'),
      lineDelta: patched.split('\n').length - source.split('\n').length,
      inverseForm: matches[0].kind,
      patched,
    });
  }
  return rows;
}

function main(argv) {
  const write = argv.includes('--write');
  const reportAt = argv.indexOf('--report');
  const rows = planPatches();
  for (const r of rows) {
    const status = write ? 'écrit' : 'prévu';
    console.log(`${status.padEnd(6)} ${r.name.padEnd(32)} form=${r.form.padEnd(9)} `
      + `ligne=${String(r.keyLine).padEnd(4)} delta=${r.lineDelta} inverse=${r.inverseForm}`);
  }
  const badDelta = rows.filter((r) => r.lineDelta !== 1);
  if (badDelta.length > 0) {
    console.error(`Écart de lignes inattendu : ${badDelta.map((r) => r.name).join(', ')}`);
    return 1;
  }
  if (write) {
    for (const r of rows) writeFileSync(join(REPO_ROOT, r.path), r.patched);
    console.log(`\n${rows.length} source(s) patchée(s).`);
  }
  if (reportAt !== -1) {
    const out = resolve(argv[reportAt + 1]);
    const report = rows.map(({ patched, ...rest }) => rest);
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Rapport écrit : ${out}`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  process.exit(main(process.argv.slice(2)));
}
