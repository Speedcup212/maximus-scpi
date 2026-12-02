import { selectProvenFee } from '../src/utils/scpiFeeEvidence.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { buildScpiEditorialNews } from '../src/utils/scpiNewsRecord.mjs';
import { aggregateCountryGeography } from '../src/utils/scpiGeography';
import { certifiedScpiCatalogDiscount } from '../src/utils/certifiedScpiCatalogDiscount';
import { applyPublicCohortGate } from './catalog/publicCohortGate.mjs';

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.warn('[SCPI catalog] Supabase non configuré : catalogue local conservé.');
  process.exit(0);
}

const catalogPath = path.resolve(process.cwd(), 'src/data/scpi_complet.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as Record<string, any>[];
const certifiedAnnualPath = path.resolve(process.cwd(), 'src/data/pga_certified_2025.json');
type AnnualProof = { slug: string; year: number; td: number; pga: number; sourceUrl: string; sourcePage: number | null; sourceSha256?: string; verificationStatus: string; verificationMethod: string };
const annualProofs = JSON.parse(fs.readFileSync(certifiedAnnualPath, 'utf-8')) as AnnualProof[];
const annualProofBySlug = new Map(annualProofs.map(proof => [proof.slug, proof]));
const cohortPath = path.resolve(process.cwd(), 'src/data/certified_scpi_cohort.json');
const displayedCohort = new Set<string>((JSON.parse(fs.readFileSync(cohortPath, 'utf-8')) as { slugs: string[] }).slugs);
const cohortGate = { gated: 0, released: 0, held: 0 };

const slugify = (value: string) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const client = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});


const historyKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const historyClient = historyKey
  ? createClient(supabaseUrl, historyKey, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const [{ data, error }, { data: analysisData, error: analysisError }, { data: bulletinData, error: bulletinError }, { data: retraitProofs, error: retraitError }] = await Promise.all([
  client.from('scpi_indicators').select('*').limit(5000),
  client
    .from('scpi_bulletin_analysis')
    .select('scpi_slug,certification_status,current_source_certified,structural_event_detected,current_period,current_snapshot,certified_source_url')
    .limit(5000),
  client.from('scpi_bulletins').select('id,scpi_slug,period,source_url,extraction_json').limit(5000),
  historyClient
    ? historyClient.from('scpi_metric_certifications')
        .select('scpi_slug,source_period,metric,value_numeric,source_url,source_page,verification_status')
        .eq('metric','prix_retrait')
        .eq('verification_status','manual_verified_official').limit(5000)
    : Promise.resolve({ data: [], error: null }),
]);

if (error) {
  console.error('[SCPI catalog] Lecture Supabase impossible :', error.message);
  process.exit(1);
}
if (analysisError) {
  console.error('[SCPI catalog] Lecture certification impossible :', analysisError.message);
  process.exit(1);
}
if (bulletinError) {
  console.error('[SCPI catalog] Lecture des preuves éditoriales impossible :', bulletinError.message);
  process.exit(1);
}
if (retraitError) {
  console.error('[SCPI catalog] Lecture des certifications de retrait impossible :', retraitError.message);
  process.exit(1);
}

const bySlug = new Map((data || []).map((row: any) => [row.scpi_slug, row]));
const certificationBySlug = new Map((analysisData || []).map((row: any) => [row.scpi_slug, row]));
const bulletinById = new Map((bulletinData || []).map((row: any) => [row.id, row]));
const retraitBySlug = new Map((retraitProofs || []).map((row: any) => [`${row.scpi_slug}|${row.source_period}`,row]));
// Le registre historique est privé : le consulter uniquement avec la clé serveur.
// Ne JAMAIS assimiler une QA courante à une certification depuis la création.

const historyRead = historyClient
  ? await historyClient.from('scpi_history_readiness_v1')
    .select('scpi_slug,start_year_status,years_expected,years_fully_verified,years_documented,metrics_missing,historical_status,core_historical_ready')
    .limit(5000)
  : null;
if (historyRead?.error && process.env.REQUIRE_HISTORY_READINESS === 'true') {
  console.error('[SCPI history] Registre de complétude inaccessible :', historyRead.error.message);
  process.exit(1);
}
if (!historyClient && process.env.REQUIRE_HISTORY_READINESS === 'true') {
  console.error('[SCPI history] Clé serveur absente : aucun statut historique ne peut être certifié.');
  process.exit(1);
}
const historyBySlug = new Map((historyRead?.data || []).map((row: any) => [row.scpi_slug, row]));
let editorialSummaries = 0;

const assign = (target: Record<string, any>, key: string, value: unknown) => {
  if (value !== null && value !== undefined && value !== '') target[key] = value;
};

const isSourceReviewed = (status: unknown) => /^manual_verified/i.test(String(status || '')) ||
  status === 'approved_official_pdf_delegated_review' || status === 'approved_official_pdf_verified_review' ||
  status === 'source_verified_approved_release';

for (const scpi of catalog) {
  const slug = slugify(scpi['Nom SCPI']);
  const row: any = bySlug.get(slug);
  const certification: any = certificationBySlug.get(slug);
  const bulletin = bulletinById.get(certification?.current_snapshot?.bulletin_id);
  // Replace the whole editorial record together; never combine legacy text with
  // the current metrics' period, source or technical update timestamp.
  scpi.maximus_editorial_news = buildScpiEditorialNews(certification, bulletin);
  if (scpi.maximus_editorial_news) editorialSummaries++;
  // Publier un statut séparé, jamais PASS_100 par propagation des données courantes.
  const h: any = historyBySlug.get(slug);
  scpi.maximus_history_status = h?.historical_status || 'NOT_ASSESSED';
  scpi.maximus_history_start_year_status = h?.start_year_status || 'missing';
  scpi.maximus_history_years_expected = h?.years_expected ?? null;
  scpi.maximus_history_years_verified = h?.years_fully_verified ?? null;
  scpi.maximus_history_years_documented = h?.years_documented ?? null;
  scpi.maximus_history_metrics_missing = h?.metrics_missing ?? null;
  scpi.maximus_history_core_ready = h?.core_historical_ready === true;
  // #512 : la lecture anon ne renvoie que la cohorte publique (#311). Une fiche affichée mais absente
  // de cette lecture garde ses chiffres prouvés datés, sous le régime « publication avec réserves ».
  if (displayedCohort.has(slug)) {
    const outcome = applyPublicCohortGate(scpi, Boolean(row));
    if (outcome === 'gated') cohortGate.gated++;
    else if (outcome === 'released') cohortGate.released++;
    if (scpi.maximus_cohort_gate === true) cohortGate.held++;
  }
  if (!row) continue;

  const annual = annualProofBySlug.get(slug);
  const annualVerified = annual?.year === row.td_annee &&
    annual?.year === 2025 && typeof annual?.sourceUrl === 'string' &&
    /^https:\/\//.test(annual.sourceUrl) &&
    Number.isFinite(annual.pga) && Number.isFinite(annual.td) &&
    ['manual_verified_official','source_verified_official_crosschecked'].includes(annual.verificationStatus);
  // A reviewed issuer annual TD takes priority over a bulletin-extraction TRI error.
  assign(scpi, 'Taux de distribution (%)', annualVerified ? annual!.td : row.td);
  // TD et PGA : toujours utiliser l'année effective des indicateurs annuels,
  // jamais la période du dernier bulletin trimestriel.
  const tdYear = Number(row.td_annee);
  const tdYearValid = Number.isInteger(tdYear) && tdYear >= 2020 && tdYear <= new Date().getFullYear();
  const tdPeriod = typeof row.td_reference_period === 'string' &&
    /^20\d{2}-RA$/.test(row.td_reference_period) ? row.td_reference_period
    : tdYearValid ? `${tdYear}-RA` : null;
  if (annualVerified) scpi.td_reference_period = '2025-RA';
  else if (tdPeriod) scpi.td_reference_period = tdPeriod;
  else delete scpi.td_reference_period;
  const tdUrl = annualVerified ? annual!.sourceUrl : (row.td_reference_url || row.metric_provenance?.td?.source_url);
  if (typeof tdUrl === 'string' && /^https:\/\//.test(tdUrl)) scpi.td_reference_url = tdUrl;
  else delete scpi.td_reference_url;

  // La preuve officielle contrôlée se trouve dans metric_provenance.pga,
  // incluant value_numeric, source_period, source_url et qa_status.
  // Le calcul d'un prix à l'autre sans documentation annuelle est interdit.
  const pgaProof = annualVerified ? {
    value_numeric: annual!.pga,
    source_period: '2025-RA',
    source_url: annual!.sourceUrl,
    source_page: annual!.sourcePage,
    pdf_sha256: annual!.sourceSha256,
    qa_status: 'qa_pass',
    verification_method: annual!.verificationMethod
  } : row.metric_provenance?.pga;
  const pgaSourcePeriod = String(pgaProof?.source_period || '');
  const pgaProofYear = /^20\d{2}(?:-RA)?$/.test(pgaSourcePeriod)
    ? Number(pgaSourcePeriod.slice(0, 4)) : null;
  const pgaValue = Number(pgaProof?.value_numeric);
  const pgaVerified = pgaProof?.value_numeric !== null &&
    pgaProof?.value_numeric !== undefined &&
    Number.isFinite(pgaValue) &&
    (pgaProof?.qa_status === 'qa_pass' || pgaProof?.qa_status === 'qa_pass_delegated_source_review') &&
    typeof pgaProof?.source_url === 'string' && /^https:\/\//.test(pgaProof.source_url) &&
    tdYearValid && pgaProofYear === tdYear &&
    tdPeriod === `${tdYear}-RA`;
  if (pgaVerified) {
    scpi['PGA (%)'] = pgaValue;
    scpi.pga_reference_year = pgaProofYear;
    scpi.pga_reference_url = pgaProof.source_url;
  } else {
    // N'exposer aucune ancienne PGA en cas de perte de provenance ou de discordance.
    delete scpi['PGA (%)'];
    delete scpi.pga_reference_year;
    delete scpi.pga_reference_url;
  }

  assign(scpi, 'TOF (%)', row.tof);
  assign(scpi, 'TOP (%)', row.top);
  assign(scpi, 'Capitalisation (M€)', row.capitalisation);
  assign(scpi, 'Prix de souscription (€)', row.prix_souscription);
  assign(scpi, 'Valeur de reconstitution par part (€)', row.prix_reconstitution);
  assign(scpi, 'Valeur de retrait (€)', row.prix_retrait);
  // Documentation du prix de retrait, à la source et période qui lui sont propres.
  // La présence de frais de souscription ne suffit pas à certifier une valeur de retrait.
  const fieldProof = row.metric_provenance?.prix_retrait;
  // A still-identical officially certified value retains its actual older date.
  // Do not erase the last known proof merely because a newer bulletin exists.
  const lastKnownRetraitProof = row.capital_type === 'variable' &&
    !String(row.metric_provenance?.liquidity_basis || '').startsWith('secondary_market')
    ? (retraitProofs || []).filter((p: any) => p.scpi_slug === slug &&
        /^20\d{2}-T[1-4]$/.test(String(p.source_period)) &&
        String(p.source_period) <= String(row.source_period) &&
        Number(p.value_numeric) === Number(row.prix_retrait))
        .sort((a: any,b: any) => String(b.source_period).localeCompare(String(a.source_period)))[0]
    : null;
  const retraitProof: any = retraitBySlug.get(`${slug}|${row.source_period}`) ||
    (fieldProof && /^qa_pass/.test(String(fieldProof.qa_status || '')) &&
      /^[a-f0-9]{64}$/.test(String(fieldProof.pdf_sha256 || '')) &&
      fieldProof.value_numeric !== null && fieldProof.value_numeric !== undefined
      ? {...fieldProof, source_period: row.source_period} : null) || lastKnownRetraitProof;
  if (row.prix_retrait !== null && row.prix_retrait !== undefined &&
      retraitProof && Number(retraitProof.value_numeric) === Number(row.prix_retrait) &&
      Number(retraitProof.source_page) > 0 && /^https:\/\//.test(String(retraitProof.source_url))) {
    scpi.maximus_prix_retrait_source_url = retraitProof.source_url;
    scpi.maximus_prix_retrait_source_page = retraitProof.source_page;
    scpi.maximus_prix_retrait_reference_period = retraitProof.source_period;
    scpi.maximus_prix_retrait_definition = retraitProof.definition ||
      'Prix de retrait par compensation, sans garantie de délai ni de remboursement ; valeur susceptible de varier selon les conditions contractuelles.';
  } else {
    delete scpi.maximus_prix_retrait_source_url;
    delete scpi.maximus_prix_retrait_source_page;
    delete scpi.maximus_prix_retrait_reference_period;
    delete scpi.maximus_prix_retrait_definition;
  }
  assign(scpi, 'Valeur de réalisation (€)', row.valeur_realisation);
  const previousFeeProvenance = {
    frais_souscription: scpi.maximus_metric_provenance?.frais_souscription,
    frais_gestion: scpi.maximus_metric_provenance?.frais_gestion,
  };
  assign(scpi, 'maximus_metric_provenance', row.metric_provenance);
  if (annualVerified) {
    scpi.maximus_metric_provenance = { ...scpi.maximus_metric_provenance, pga: pgaProof };
  }
  assign(scpi, 'maximus_valeur_realisation_reference_date', row.metric_provenance?.valeur_realisation?.reference_date);
  assign(scpi, 'maximus_valeur_realisation_source_url', row.metric_provenance?.valeur_realisation?.source_url);
  assign(scpi, 'maximus_valeur_realisation_source_page', row.metric_provenance?.valeur_realisation?.source_page);
  assign(scpi, 'maximus_walb_reference_date', row.metric_provenance?.walb?.reference_date);
  assign(scpi, 'maximus_walb_source_url', row.metric_provenance?.walb?.source_url);

  for (const [metric, label, tax] of [
    ['frais_souscription', 'Frais de souscription (TTC/%)', 'TTC'],
    ['frais_gestion', 'Frais de gestion (HT/%)', 'HT'],
  ]) {
    const selected = selectProvenFee(row[metric], row.metric_provenance?.[metric], tax,
      scpi[label], previousFeeProvenance[metric]);
    if (selected.applied) {
      scpi[label] = selected.value;
    }
    scpi.maximus_metric_provenance = { ...scpi.maximus_metric_provenance, [metric]: selected.proof };
  }
  assign(scpi, 'Endettement (%)', row.endettement);
  assign(scpi, 'Délai de jouissance (mois)', row.delai_jouissance);
  assign(scpi, 'WALT', row.walt);
  assign(scpi, 'WALB', row.walb);
  assign(scpi, 'Nombre de locataires', row.nombre_locataires);
  assign(scpi, 'Nombre d’associés', row.nombre_associes);
  assign(scpi, "Nombre d'immeubles", row.nombre_immeubles);
  assign(scpi, 'Nombre de parts', row.nombre_parts);
  assign(scpi, 'Collecte nette trimestre', row.collecte_nette);
  assign(scpi, 'Nombre de cessions trimestre', row.nb_cessions_trimestre);
  assign(scpi, 'Distribution (€/part)', row.distribution_par_part);
  assign(scpi, 'Parts en attente de retrait', row.parts_attente_retrait);
  assign(scpi, 'Période bulletin trimestriel', row.source_period);
  assign(scpi, 'maximus_source_periode', row.source_period);
  assign(scpi, 'maximus_source_document', row.source_document);
  assign(scpi, 'maximus_data_status', row.qa_status);
  assign(scpi, 'maximus_certification_status', certification?.certification_status);
  assign(scpi, 'Date de mise à jour', row.updated_at);

  if (row.repartition_sectorielle && typeof row.repartition_sectorielle === 'object') {
    scpi['Répartition Sectorielle JSON'] = row.repartition_sectorielle;
  }
  if (row.repartition_geographique && typeof row.repartition_geographique === 'object') {
    // Preserve official breakdown for audits, present a consistent country
    // breakdown across public fiche, comparator and portfolio views.
    scpi['maximus_geo_source_details'] = row.repartition_geographique;
    scpi['Répartition Géographique JSON'] = aggregateCountryGeography(row.repartition_geographique);
  }

  const price = Number(row.prix_souscription);
  const reconstitution = Number(row.prix_reconstitution);
  const valuesPresent = Number.isFinite(price) && Number.isFinite(reconstitution) && reconstitution > 0;
  const priceSemanticsCertified =
    valuesPresent &&
    isSourceReviewed(row.qa_status) &&
    certification?.current_source_certified === true &&
    certification?.structural_event_detected !== true &&
    String(row.capital_type || '').toLowerCase() === 'variable';

  // Never overwrite a provisional/null catalog discount with an uncertified
  // cross-date calculation. The public dated indicative fact is derived
  // separately from verified price and valuation provenance.
  scpi['Surcote/décote (%)'] = certifiedScpiCatalogDiscount(
    price,
    reconstitution,
    priceSemanticsCertified,
  );
  scpi['Décote/Surcote QA'] = priceSemanticsCertified ? 'publishable' : 'manual_review';
}

fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n', 'utf-8');
console.log(`[SCPI catalog] Verrou cohorte publique (#512) : ${cohortGate.held} fiche(s) affichée(s) hors cohorte publique, sous réserves (${cohortGate.gated} nouvelle(s), ${cohortGate.released} levée(s)).`);
console.log(`[SCPI catalog] ${bySlug.size} lignes live superposées avant build ; ${editorialSummaries} résumés factuels avec preuve PDF, période et date concordantes ; décote/surcote publiée uniquement après certification sémantique manuelle.`);
