// Utilitaire de diagnostic : imprime le texte du bulletin avec les abscisses de
// chaque fragment, pour vérifier un alignement de colonnes à la main.
import { readFile } from 'node:fs/promises';
import { readLayout } from './kyaneosT3LayoutText.mjs';

const path = process.argv[2];
const wanted = new Set((process.argv[3] ?? '').split(',').filter(Boolean).map(Number));

const layout = await readLayout(await readFile(path));

layout.pages.forEach((rows, index) => {
  const pageNo = index + 1;
  if (wanted.size && !wanted.has(pageNo)) return;
  console.log(`\n===== PAGE ${pageNo} =====`);
  for (const row of rows) {
    const cells = row.fragments
      .map((fragment) => `[x=${fragment.x.toFixed(1)}] ${fragment.str.trim()}`)
      .join(' | ');
    console.log(`y=${String(row.y).padStart(7)} | ${cells}`);
  }
});
