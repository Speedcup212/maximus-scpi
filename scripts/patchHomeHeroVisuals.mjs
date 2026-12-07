import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.join(__dirname, '..');

const operations = [];
const replaceOrVerify = (filePath, before, after, label) => {
  operations.push({filePath, before, after, label});
};

const removeOrVerify = (filePath, target, label) => {
  operations.push({filePath, before: target, after: '', label, optional: true});
};

const homeAppPath = path.join(projectRoot, 'src', 'HomeApp.tsx');
const indexPath = path.join(projectRoot, 'index.html');

replaceOrVerify(homeAppPath,`                <h1 className="mt-5 mb-5 overflow-visible md:mb-6">\n                  <span className="block text-4xl font-bold leading-tight text-slate-100 sm:text-5xl lg:whitespace-nowrap lg:text-5xl">\n                    Analysez. Comparez.\n                  </span>\n                  <span className="mt-2 block bg-gradient-to-r from-pink-400 via-pink-300 to-rose-200 bg-clip-text pb-1 text-3xl font-bold leading-tight text-transparent sm:text-4xl lg:text-5xl">\n                    Investissez sur\n                  </span>\n                  <span className="block bg-gradient-to-r from-pink-400 via-pink-300 to-rose-200 bg-clip-text pb-1 text-3xl font-bold leading-tight text-transparent sm:text-4xl lg:text-5xl">\n                    MaximusSCPI.\n                  </span>\n                </h1>`,`                <h1 className="mt-4 mb-4 overflow-visible sm:mt-5 sm:mb-5 md:mb-6">\n                  <span className="block text-[clamp(2rem,4.1vw,3rem)] font-bold leading-[1.12] text-slate-100">\n                    Analysez et comparez\n                  </span>\n                  <span className="mt-2 block text-[clamp(1.8rem,3.4vw,2.6rem)] font-bold leading-[1.14] text-slate-100">\n                    les <span className="text-emerald-400">SCPI</span> avant d'investir.\n                  </span>\n                </h1>`,'Hero React : positionnement analyse et comparaison');
replaceOrVerify(homeAppPath,`                <p className="max-w-xl text-lg font-semibold leading-relaxed text-slate-200 sm:text-xl">`,`                <p className="max-w-xl text-base font-medium leading-relaxed text-slate-200 sm:text-lg">`,'Sous-titre React allégé');
// Les quatre blocs outils (Comparateur, Analyse, Évolution & signaux, Simulateurs)
// vivent désormais dans src/components/home/HomeToolsShowcase.tsx, avec les classes
// finales du dashboard autrefois appliquées ici au prebuild : plus aucun patch requis.
replaceOrVerify(indexPath,`.initial-title-main{display:block;font-size:clamp(50px,5.4vw,72px);line-height:1;font-weight:800;color:#f1f5f9}`,`.initial-title-main{display:block;font-size:clamp(29px,4.4vw,46px);line-height:1.12;font-weight:800;color:#f1f5f9}`,'H1 statique principal redimensionné');
replaceOrVerify(indexPath,`.initial-title-accent{display:block;font-size:clamp(40px,4.5vw,60px);line-height:1.12;font-weight:800;color:#f9a8d4}`,`.initial-title-accent{display:block;font-size:clamp(27px,3.8vw,42px);line-height:1.14;font-weight:800;color:#f1f5f9}\n        .initial-title-brand{color:#34d399}`,'H1 statique blanc avec accent de marque vert');
replaceOrVerify(indexPath,`.initial-lead{max-width:620px;font-size:18px;line-height:1.6;color:#cbd5e1;margin:0 0 28px}`,`.initial-lead{max-width:620px;font-size:clamp(16px,2vw,18px);line-height:1.6;font-weight:500;color:#cbd5e1;margin:0 0 28px}`,'Sous-titre statique allégé');
// Validate the complete chain before writing; repeated builds must recognize
// terminal states instead of demanding an intermediate layout already replaced.
const contents = new Map();
for (const [index, op] of operations.entries()) {
  let content = contents.get(op.filePath) ?? fs.readFileSync(op.filePath, 'utf8');
  let terminal = op.after;
  for (const later of operations.slice(index + 1)) {
    if (later.filePath === op.filePath && terminal === later.before) terminal = later.after;
  }
  if (content.includes(op.before)) content = content.replaceAll(op.before, op.after);
  else if (!op.optional && !content.includes(op.after) && !content.includes(terminal)) {
    throw new Error(`${op.label}: motif source ou résultat final introuvable dans ${path.relative(projectRoot, op.filePath)}`);
  }
  contents.set(op.filePath, content);
}
for (const [file, content] of contents) fs.writeFileSync(file, content, 'utf8');
console.log('✅ Patch visuel du hero de la home vérifié (positionnement analyse et comparaison).');
