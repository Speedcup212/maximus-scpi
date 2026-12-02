// Porte d'identité des PDF émetteurs (scpi-bulletin-watch), module pur partagé avec
// la sonde scpi-identity-probe et les tests. Aucune dépendance, aucune E/S.
//
// RECOVERY-140 — un lien HTML découvert et une signature %PDF valide ne prouvent pas
// que les octets téléchargés sont LE bon bulletin trimestriel de l'émetteur. Le job
// Edge Buroboutic 2026-T1 avait écrasé un bulletin authentique par une « Note
// d'information et statuts » du même émetteur. On rejette ces confusions avant tout
// dépôt Storage / upsert scpi_bulletins, sans aucune promotion financière.
//
// #311 (02/12/2026) — normalisation : ligatures (œ, æ), formes de compatibilité (O₂, ﬁ)
// et texte espacé lettre par lettre.
//
// #311 (02/12/2026, PR suivante) — fenêtre d'identité alignée sur le lecteur double
// MuPDF/Poppler de la certification (scripts/agents/bulletin_complete_pipeline.py,
// identity_matches / period_matches) : nom officiel ou alias actif, en mot entier, dans
// les pages 1 et 2. Constat vérifié sur PDF archivés : les 1 800 premiers caractères
// extraits par unpdf ne contiennent pas toujours le nom (logo en image, édito en tête :
// Kyaneos Pierre, Perial O2), alors que les deux moteurs confirment l'identité sur les
// mêmes octets. Garde-fous conservés ou ajoutés : type de document et semestriel sur la
// page de garde (inchangés), fonds voisin du même gérant majoritaire => rejet, période
// décidée sur la page de garde dès qu'elle en mentionne une.

export const identityNorm = (s) => String(s || "")
  .replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/æ/g, "ae").replace(/Æ/g, "AE")
  .normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

const ORDINAL_QUARTER = { premier: 1, deuxieme: 2, second: 2, troisieme: 3, quatrieme: 4 };

// Toutes les mentions explicites d'un trimestre (texte normalisé).
export function coverQuarterMentions(x) {
  // « …31/12/20263ÈME TRIMESTRE 2026 » : année collée au rang du trimestre (Epsicap Nano).
  const t = String(x || "").replace(/\b(20\d{2})([1-4])(?=\s*(?:er|e|eme)?\s*trimestre\b)/g, "$1 $2");
  const out = [];
  const push = (q, y) => { if (q >= 1 && q <= 4 && y >= 2000 && y < 2100) out.push(y + "-T" + q); };
  const scan = (re, f) => { let m; while ((m = re.exec(t)) !== null) f(m); };
  // Année suivie d'un autre mot collé (« 3ÈME TRIMESTRE 2026N° 30 », cas NCap Éducation
  // Santé) : on exige seulement qu'aucun chiffre ne suive l'année.
  scan(/\b(?:t|q)\s*([1-4])\s*(20\d{2})(?!\d)/g, (m) => push(+m[1], +m[2]));
  scan(/\b([1-4])\s*(?:er|e|eme)?\s*trimestre\s*(20\d{2})(?!\d)/g, (m) => push(+m[1], +m[2]));
  scan(/\b(premier|deuxieme|second|troisieme|quatrieme)\s+trimestre\s+(20\d{2})(?!\d)/g, (m) => push(ORDINAL_QUARTER[m[1]], +m[2]));
  scan(/\b(20\d{2})\s*(?:t|q)\s*([1-4])\b/g, (m) => push(+m[2], +m[1]));
  scan(/\b([1-4])\s*t\s*(20\d{2})(?!\d)/g, (m) => push(+m[1], +m[2]));
  scan(/\b(20\d{2})\s*([1-4])\s*t\b/g, (m) => push(+m[2], +m[1]));
  return out;
}

// La période attendue doit être mentionnée explicitement et ne doit être dépassée en
// nombre de mentions par aucune autre période (une mention annexe ne fait pas échouer).
export function coverPeriodConfirms(coverText, expected) {
  const mentions = coverQuarterMentions(coverText);
  if (!mentions.includes(expected)) return false;
  const counts = new Map();
  for (const p of mentions) counts.set(p, (counts.get(p) || 0) + 1);
  const own = counts.get(expected) || 0;
  for (const [p, n] of counts) if (p !== expected && n > own) return false;
  return true;
}

// Occurrences en mot entier de chaque fonds ; un nom plus long qui en contient un plus
// court (« Epargne Pierre Europe » / « Epargne Pierre ») est compté et masqué d'abord.
export function fundMentionCounts(normText, funds) {
  const entries = [];
  for (const f of funds) for (const n of new Set(f.names.map(identityNorm))) if (n.length >= 4) entries.push({ id: f.id, n });
  entries.sort((a, b) => b.n.length - a.n.length);
  let t = String(normText || "");
  const counts = {};
  for (const f of funds) counts[f.id] = 0;
  for (const e of entries) {
    t = t.replace(wholeToken(e.n), () => { counts[e.id] += 1; return "#"; });
  }
  return counts;
}

// Bornes par anticipation : deux mentions adjacentes sont toutes deux comptées.
const wholeToken = (n) => new RegExp("(?<![a-z0-9])" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![a-z0-9])", "g");

// Un bulletin renvoie souvent à la note d'information dans ses avertissements de garde
// (« vous pouvez vous référer à la note d'information », cas Remake UK 2025) : ce renvoi
// n'est pas le titre du document. Seules ces constructions de renvoi sont retirées avant
// le contrôle du type de document ; un titre « Note d'information et statuts » reste rejeté.
const DOC = "(?:derniere?\\s+)?(?:note d information|statuts|prospectus|rapport annuel)";
const DET = "(?:la|le|les|l|sa|son|ses|votre|leur|leurs)";
// « … à la note d'information et aux statuts » : les documents coordonnés sont aussi des renvois.
const CHAIN = "(?:\\s+(?:et|ou)\\s+(?:a\\s+|aux?\\s+|dans\\s+)?" + DET + "?\\s*" + DOC + ")*";
const DOCUMENT_REFERENCE = new RegExp(
  "\\b(?:(?:se\\s+)?referer|reporter|consulter|consultez|voir|disponibles?|figurant|prevue?s?|decrite?s?|detaillee?s?|precisee?s?|mentionnee?s?)\\s+(?:a\\s+|dans\\s+|aux?\\s+|en\\s+)?" + DET + "?\\s*" + DOC + CHAIN + "\\b"
  + "|\\bdans\\s+" + DET + "\\s+" + DOC + CHAIN + "\\b", "g");
export function withoutDocumentReferences(t) {
  return String(t || "").replace(DOCUMENT_REFERENCE, " ");
}

/**
 * @param {string} extractedText texte fusionné unpdf (mergePages)
 * @param {string|string[]} scpiName nom officiel + alias actifs
 * @param {string} expectedPeriod AAAA-Tn
 * @param {{pages?: string[], siblings?: string[]}} [opts] pages unpdf et noms officiels
 *   des autres SCPI du même gérant. Sans pages (OCR, anciens appels), la fenêtre
 *   historique de 1 800 caractères s'applique.
 */
export function exactQuarterlyIssuerPdfIdentity(extractedText, scpiName, expectedPeriod, opts = {}) {
  const title = identityNorm(String(extractedText || "").slice(0, 1800));
  const pages = Array.isArray(opts.pages) && opts.pages.length ? opts.pages : null;
  const firstPages = pages ? identityNorm(pages.slice(0, 2).join(" ")) : title;
  const products = [...new Set((Array.isArray(scpiName) ? scpiName : [scpiName]).map(identityNorm))].filter((p) => p.length >= 4);
  if (!/^20\d{2}-T[1-4]$/.test(expectedPeriod)) {
    return { ok: false, code: "INVALID_QUARTER_REFERENCE" };
  }
  if (/\bnote d information\b|\bstatuts\b|\bprospectus\b|\brapport annuel\b/.test(withoutDocumentReferences(title.slice(0, 850)))) {
    return { ok: false, code: "ISSUER_PDF_DOCUMENT_KIND_MISMATCH" };
  }
  if (/\bbulletin semestriel\b|\binformation semestrielle\b/.test(title.slice(0, 850))) {
    return { ok: false, code: "ISSUER_PDF_SEMESTER_NOT_QUARTER" };
  }
  const quarterlyTitle = /\bbulletin\b|\binformation trimestrielle\b|\bfil d actualites\b|\blettre trimestrielle\b/;
  if (!quarterlyTitle.test(title.slice(0, 1100)) && !(pages && quarterlyTitle.test(firstPages))) {
    return { ok: false, code: "ISSUER_PDF_QUARTERLY_TITLE_MISSING" };
  }
  const siblings = [...new Set((opts.siblings || []).map(identityNorm))].filter((n) => n.length >= 4 && !products.includes(n));
  const counts = fundMentionCounts(firstPages, [{ id: "target", names: products }, ...siblings.map((n, i) => ({ id: "s" + i, names: [n] }))]);
  const compact = (v) => v.replace(/\s+/g, "");
  let own = counts.target;
  // Repli « texte espacé lettre par lettre », sur le texte privé des noms de fonds voisins
  // (« Epargne Pierre Europe » ne vaut jamais mention d'« Epargne Pierre »).
  const rest = [...siblings].sort((a, b) => b.length - a.length).reduce((t, n) => t.replace(wholeToken(n), "#"), firstPages);
  if (!own && products.some((p) => compact(p).length >= 6 && compact(rest).includes(compact(p)))) own = 1;
  if (!own) {
    return { ok: false, code: "ISSUER_PDF_FUND_IDENTITY_MISMATCH" };
  }
  for (const [id, n] of Object.entries(counts)) {
    if (id !== "target" && n > own) return { ok: false, code: "ISSUER_PDF_SIBLING_FUND_DOMINANT" };
  }
  // Jamais la période d'une ancre HTML, d'une URL ou d'une date de tableau lointain :
  // la page de garde décide dès qu'elle mentionne un trimestre ; sinon pages 1 et 2.
  const cover = title.slice(0, 1500);
  const periodText = coverQuarterMentions(cover).length || !pages ? cover : firstPages;
  if (!coverPeriodConfirms(periodText, expectedPeriod)) {
    return { ok: false, code: "ISSUER_PDF_COVER_PERIOD_MISMATCH" };
  }
  return { ok: true, code: "ISSUER_PDF_QUARTERLY_IDENTITY_CONFIRMED" };
}
