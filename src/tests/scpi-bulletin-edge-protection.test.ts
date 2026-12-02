import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { preserveIndependentIssuerProof } from '../../supabase/functions/scpi-bulletin-watch/sourceProvenance.mjs';
import { readServiceKey } from '../../supabase/functions/_shared/serviceKey';
import { exactQuarterlyIssuerPdfIdentity, fundMentionCounts, identityNorm, withoutDocumentReferences } from '../../supabase/functions/scpi-bulletin-watch/identityGate.mjs';

// Run the real Edge handler without remote dependencies, storage or credentials.
const source = readFileSync('supabase/functions/scpi-bulletin-watch/index.ts', 'utf8')
  .replace(/^import .*;\s*$/gm, '');
const executable = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

async function runFixture(incoming = '2026-T2', rejected: string[] = [], allowedHosts = ['official.example'], pdfText?: string, scpiName = 'Novapierre Residentiel', aliases: string[] = [],
  gate: { pages?: string[]; siblings?: string[] } = {}) {
  const writes: string[] = [], events: any[] = [];
  const current = { source_period: '2026-T2', source_type: 'bulletin_edge_automated', qa_status: 'manual_verified_official', tof: 89.8 };
  let handler: (request: Request) => Promise<Response>;
  const db: any = {
    storage: { from: () => ({ upload: async () => { writes.push('storage'); return {}; } }) },
    from(table: string) {
      let writing = false;
      const query: any = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: table === 'scpi_bulletin_runtime_config' ? { value: 'mock-hash' }
          : table === 'scpi_source_registry' ? { scpi_slug: 'novapierre-residentiel', scpi_name: scpiName, management_company: gate.siblings ? 'Gerant Test' : undefined }
          : table === 'scpi_source_connectors' ? { allowed_hosts: allowedHosts }
          : table === 'scpi_indicators' ? current : null }),
        upsert: () => { writes.push(table); writing = true; return query; },
        update: () => { writes.push(table); writing = true; return query; },
        single: async () => ({ data: { id: 'mock-bulletin' } }),
        then: (resolve: any) => resolve({ error: null, data: writing ? {} : table === 'scpi_name_aliases' ? aliases.map((alias) => ({ alias }))
          : table === 'scpi_source_registry' ? [{ scpi_slug: 'novapierre-residentiel', scpi_name: scpiName }, ...(gate.siblings || []).map((n, i) => ({ scpi_slug: 'sibling-' + i, scpi_name: n }))]
          : null }),
      };
      return query;
    },
  };
  const context = vm.createContext({ Request, Response, TextEncoder, TextDecoder, URL, console,
    fixture: { incoming, rejected, pdfText, pages: gate.pages }, writes, events, db, createClient: () => db,
    preserveIndependentIssuerProof, readServiceKey, exactQuarterlyIssuerPdfIdentity, fundMentionCounts, identityNorm,
    Deno: { env: { get: () => 'test-only' }, serve: (fn: any) => { handler = fn; } } });
  vm.runInContext(executable, context);
  vm.runInContext(`
    shaText=async()=>"mock-hash"; shaBytes=async()=>"mock-pdf-hash";
    findBulletin=async()=>({html:false,p:fixture.incoming,k:period(fixture.incoming).k,pdf:"https://official.example/bulletin.pdf",page:"https://official.example",label:""});
    getPdf=async()=>new Uint8Array(1200);
    extractPdfText=async()=>fixture.pdfText || (
      "SCPI Novapierre Residentiel Bulletin Trimestriel d Information N  " +
      fixture.incoming.replace("-", " ") + " | Période analysée " +
      fixture.incoming.replace("-", " ") + " . "
    ).repeat(20);
    extractPdfPages=async()=>({text:await extractPdfText(),pages:fixture.pages});
    parseMetrics=()=>({tof:89.8,capitalisation:100,prix_souscription:200,td:5,nombre_parts:500000,nombre_associes:1000,nombre_immeubles:30,endettement:10,prix_retrait:180,prix_reconstitution:210});
    validate=(raw)=>({r:raw,bad:fixture.rejected});
    startEvent=async()=>"mock-event"; reg=async()=>{}; finish=async(db,id,event)=>events.push(event);
  `, context);
  const response = await handler!(new Request('https://test.example', { method: 'POST', headers: { 'x-cron-token': 'test-token' }, body: JSON.stringify({ slug: 'novapierre-residentiel' }) }));
  return { body: await response.json(), writes, events };
}

describe('same-quarter manual snapshot protection in the real Edge handler', () => {
  it('rejects an unregistered issuer before extraction or writes', async () => {
    const result = await runFixture('2026-T2', [], []);
    expect(result.body.status).toBe('issuer_bulletin_host_rejected');
    expect(result.writes).toEqual([]);
    expect(result.events[0].step).toBe('issuer_host_gate');
  });
  it('preserves both live indicators and the associated bulletin without storage writes', async () => {
    const result = await runFixture();
    expect(result.body.status).toBe('protected_snapshot');
    expect(result.writes).toEqual([]);
    expect(result.events[0].step).toBe('edge_protected_snapshot');
    expect(result.events[0].status).toBe('unchanged');
  });
  it('keeps genuine extraction anomalies visible instead of declaring a clean success', async () => {
    const result = await runFixture('2026-T2', ['nombre_parts: incohérent avec la capitalisation']);
    expect(result.body.review_required).toBe(true);
    expect(result.events[0].status).toBe('needs_review');
    expect(result.body.rejected).toHaveLength(1);
    expect(result.writes).toEqual([]);
  });
  it('rejects an issuer statutes document even when the HTML link says T1 2026', async () => {
    const pdfText = (
      "SCPI Novapierre Residentiel Note d information et statuts "
      + "Actualisation 02.01.2026. Bilan du 1er trimestre 2026. "
    ).repeat(22);
    const result = await runFixture('2026-T1', [], ['official.example'], pdfText);
    expect(result.body.status).toBe('issuer_pdf_document_identity_rejected');
    expect(result.body.reason).toBe('ISSUER_PDF_DOCUMENT_KIND_MISMATCH');
    expect(result.events[0].step).toBe('edge_pdf_cover_identity_gate');
    expect(result.writes).toEqual([]);
  });

  it('rejects a genuine bulletin for a different quarter before Storage writes', async () => {
    const pdfText = (
      "SCPI Novapierre Residentiel Bulletin trimestriel d Information "
      + "N 2026 T1. Période analysée 1er trimestre 2026. "
    ).repeat(20);
    const result = await runFixture('2026-T2', [], ['official.example'], pdfText);
    expect(result.body.reason).toBe('ISSUER_PDF_COVER_PERIOD_MISMATCH');
    expect(result.writes).toEqual([]);
  });

  it('rejects an unrelated fund despite an apparently matching quarter', async () => {
    const pdfText = (
      "SCPI Autre Fonds Bulletin trimestriel d Information "
      + "N 2026 T2. Période analysée 2e trimestre 2026. "
    ).repeat(20);
    const result = await runFixture('2026-T2', [], ['official.example'], pdfText);
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
    expect(result.writes).toEqual([]);
  });

  it('rejects a semestrial bulletin labelled quarterly by an external index', async () => {
    const pdfText = (
      "SCPI Novapierre Residentiel Bulletin semestriel d Information "
      + "Premier semestre 2026. Période analysée S1 2026. "
    ).repeat(20);
    const result = await runFixture('2026-T2', [], ['official.example'], pdfText);
    expect(result.body.reason).toBe('ISSUER_PDF_SEMESTER_NOT_QUARTER');
    expect(result.writes).toEqual([]);
  });

  it('keeps an ASPIM-labelled issuer TOF candidate but requires independent QA', async () => {
    const pdfText = (
      "SCPI Novapierre Residentiel Bulletin trimestriel d Information " +
      "N 2026 T3. Période analysée 3e trimestre 2026. " +
      "TOF ASPIM 89,8 % ; locaux vacants 10,2 %. "
    ).repeat(20);
    const result = await runFixture('2026-T3', [], ['official.example'], pdfText);
    expect(result.body.status).toBe('needs_review');
    expect(result.body.verification).toBe('incomplete');
    expect(result.body.rejected).toContain(
      'TOF ASPIM: candidat officiel à valider par preuve PDF/page et QA indépendante'
    );
    expect(result.writes).not.toContain('scpi_indicators');
    expect(result.writes).toContain('scpi_bulletins');
  });

  it('stages a newer quarter for source-page QA without publishing it', async () => {
    const result = await runFixture('2026-T3');
    expect(result.body.status).toBe('needs_review');
    expect(result.body.verification).toBe('verified');
    expect(result.events[0].step).toBe('edge_staged_independent_qa');
    expect(result.writes).not.toContain('scpi_indicators');
    expect(result.writes).toContain('storage');
    expect(result.writes).toContain('scpi_bulletins');
  });
});

describe('#311 identité d\'un bulletin authentique (normalisation, 02/12/2026)', () => {
  const t3 = (cover: string) => cover.repeat(20);
  it('accepte la ligature Œ du nom officiel (cas Sogenial « Cœur de Ville »)', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI CŒUR DE VILLE Bulletin trimestriel d information 3e trimestre 2026. '), 'Coeur de ville');
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0].step).not.toBe('edge_pdf_cover_identity_gate');
  });
  it('accepte un nom de fonds espacé lettre par lettre en page de garde', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('K Y A N E O S P I E R R E Bulletin trimestriel T3 2026. '), 'Kyaneos Pierre');
    expect(result.body.reason).toBeUndefined();
  });
  it('accepte un indice O₂ (forme de compatibilité Unicode)', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('PERIAL O\u2082 Bulletin trimestriel d information T3 2026. '), 'Perial O2');
    expect(result.body.reason).toBeUndefined();
  });
  it('accepte un trimestre écrit en toutes lettres', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI Novapierre Residentiel Bulletin d information Troisième trimestre 2026. '));
    expect(result.body.reason).toBeUndefined();
  });
  it('accepte une mention annexe d\'un autre trimestre si la période attendue domine', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI Novapierre Residentiel Bulletin trimestriel 3e trimestre 2026. Rappel T2 2026. 3T2026. '));
    expect(result.body.reason).toBeUndefined();
  });
  it('rejette toujours un bulletin dont un autre trimestre domine la page de garde', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI Novapierre Residentiel Bulletin trimestriel 2e trimestre 2026. T2 2026. Prochain T3 2026. '));
    expect(result.body.reason).toBe('ISSUER_PDF_COVER_PERIOD_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('rejette toujours le bulletin d\'un fonds voisin (Novapierre 1 pour Novapierre Résidentiel)', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI Novapierre 1 Bulletin trimestriel 3e trimestre 2026. '));
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('accepte un alias actif de scpi_name_aliases (ancien nom du fonds)', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI INTERPIERRE FRANCE Bulletin trimestriel 3e trimestre 2026. '), 'Paref Hexa', ['Interpierre France']);
    expect(result.body.reason).toBeUndefined();
  });
  it('ignore un alias trop court (moins de 4 caractères)', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI PFO Bulletin trimestriel 3e trimestre 2026. '), 'Perial Opportunites Europe', ['PFO']);
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
  });
  it('n\'utilise pas la comparaison sans espaces pour un nom court', async () => {
    const result = await runFixture('2026-T3', [], ['official.example'],
      t3('SCPI L O G I N Bulletin trimestriel 3e trimestre 2026. '), 'Log In');
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
  });
});

describe('#311 porte d\'identité alignée sur le lecteur double (pages 1-2, 02/12/2026)', () => {
  const edito = 'Chères associées, chers associés, ce trimestre la société de gestion a poursuivi ses travaux. '.repeat(25);
  it('accepte le nom présent en page 1 au-delà des 1 800 premiers caractères (cas Kyaneos Pierre)', async () => {
    const page1 = 'Bulletin trimestriel d information T3 2026 ' + edito + ' La SCPI Kyaneos Pierre vise 10 ans.';
    expect(page1.indexOf('Kyaneos Pierre')).toBeGreaterThan(1800);
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Kyaneos Pierre', [], { pages: [page1] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('garde la fenêtre historique de 1 800 caractères quand les pages sont inconnues (OCR)', async () => {
    const page1 = 'Bulletin trimestriel d information T3 2026 ' + edito + ' La SCPI Kyaneos Pierre vise 10 ans.';
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Kyaneos Pierre');
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('accepte le nom présent seulement en page 2 (logo en image, cas Perial O2)', async () => {
    const page1 = 'Bulletin d information 3 e TRIMESTRE 2026 Avertissements PERIAL AM ' + edito;
    const page2 = 'Chiffres clés de votre SCPI PERIAL O₂ au 30 septembre 2026.';
    const result = await runFixture('2026-T3', [], ['official.example'], page1 + ' ' + page2, 'Perial O2', ['PFO2'], { pages: [page1, page2] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('rejette un nom absent des pages 1 et 2 (présent seulement en page 3)', async () => {
    const page1 = 'Bulletin d information 3e trimestre 2026 ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Perial O2', [], { pages: [page1, edito, 'PERIAL O2 annexe'] });
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('rejette le bulletin d\'un fonds voisin du même gérant qui domine les pages 1-2', async () => {
    const page1 = 'Bulletin trimestriel 3e trimestre 2026 SCPI Paref Hexa. Paref Hexa a acquis. Paref Hexa distribue. Nos autres fonds : Novapierre 1. ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Novapierre 1', [], { pages: [page1], siblings: ['Paref Hexa', 'Novapierre Allemagne 2'] });
    expect(result.body.reason).toBe('ISSUER_PDF_SIBLING_FUND_DOMINANT');
    expect(result.writes).toEqual([]);
  });
  it('accepte le fonds cible quand un fonds voisin est seulement cité', async () => {
    const page1 = 'Bulletin trimestriel 3e trimestre 2026 SCPI Novapierre 1. Novapierre 1 a cédé un actif. Voir aussi Paref Hexa. ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Novapierre 1', [], { pages: [page1], siblings: ['Paref Hexa'] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('ne compte pas « Epargne Pierre Europe » comme une mention d\'« Epargne Pierre »', async () => {
    const page1 = 'Bulletin trimestriel 3e trimestre 2026 SCPI Epargne Pierre Europe. Epargne Pierre Europe investit en Europe. ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Epargne Pierre', [], { pages: [page1], siblings: ['Epargne Pierre Europe'] });
    expect(result.body.reason).toBe('ISSUER_PDF_FUND_IDENTITY_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('accepte une année collée au rang du trimestre (cas Epsicap Nano « 20263ÈME TRIMESTRE 2026 »)', async () => {
    const page1 = 'Bulletin trimestriel d information EPSICAP NANO, VISA AMF VALIDITÉ DU 01/10/2026 AU 31/12/20263ÈME TRIMESTRE 2026 L immobilier ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Epsicap Nano', [], { pages: [page1] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('accepte un titre « bulletin » situé en page 2 (couverture en image, cas Comète)', async () => {
    const page1 = '1 Chères associées, chers associés, votre SCPI Comète au 3e trimestre 2026. ' + edito;
    const page2 = 'Bulletin trimestriel d information n 12 Comète';
    const result = await runFixture('2026-T3', [], ['official.example'], page1 + ' ' + page2, 'Comete', [], { pages: [page1, page2] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('rejette toujours un document sans titre de bulletin dans les pages 1-2', async () => {
    const page1 = 'Document d informations clés SCPI Comète 3e trimestre 2026 ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Comete', [], { pages: [page1, edito] });
    expect(result.body.reason).toBe('ISSUER_PDF_QUARTERLY_TITLE_MISSING');
    expect(result.writes).toEqual([]);
  });
  it('la page de garde décide de la période même si la page 2 cite davantage le trimestre attendu', async () => {
    const page1 = 'SCPI Novapierre Residentiel Bulletin trimestriel 2e trimestre 2026. ' + edito;
    const page2 = 'Perspectives T3 2026. Objectif T3 2026. Calendrier T3 2026.';
    const result = await runFixture('2026-T3', [], ['official.example'], page1 + ' ' + page2, 'Novapierre Residentiel', [], { pages: [page1, page2] });
    expect(result.body.reason).toBe('ISSUER_PDF_COVER_PERIOD_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('sans période sur la page de garde, les pages 1-2 décident (même règle de majorité)', async () => {
    const page1 = 'SCPI Novapierre Residentiel Bulletin trimestriel d information ' + edito;
    const page2 = 'Activité du 3e trimestre 2026 ; rappel 2e trimestre 2026 ; T3 2026.';
    const result = await runFixture('2026-T3', [], ['official.example'], page1 + ' ' + page2, 'Novapierre Residentiel', [], { pages: [page1, page2] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('accepte une année suivie d\'un mot collé (cas NCap Éducation Santé « 2026N° 30 »)', async () => {
    const page1 = 'VALIDE DU 1ER OCTOBRE AU 31 DÉCEMBRE 2026 BULLETIN TRIMESTRIEL D INFORMATION Source Norma Capital 3ÈME TRIMESTRE 2026N° 30 Votre SCPI NCap Education Santé ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'NCap Education Santé', [], { pages: [page1] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('ne lit jamais un nombre à 5 chiffres comme une année', () => {
    expect(exactQuarterlyIssuerPdfIdentity('Bulletin trimestriel SCPI Optimale 3e trimestre 20265 ' + 'x '.repeat(50), 'Optimale', '2026-T3').code).toBe('ISSUER_PDF_COVER_PERIOD_MISMATCH');
  });
  it('accepte un renvoi à la note d\'information dans les avertissements (cas Remake UK 2025)', async () => {
    const page1 = 'N° 4 3ème trimestre 2026 Valable du 1er octobre 2026 au 31 décembre 2026 Bulletin d information Comme tout placement immobilier REMAKE UK 2025 comporte des risques. Pour plus d informations vous pouvez vous référer à la Note d information et aux statuts. ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Remake UK 2025', [], { pages: [page1] });
    expect(result.body.reason).toBeUndefined();
    expect(result.events[0]?.step).toBe('edge_staged_independent_qa');
  });
  it('rejette toujours un document intitulé « Note d\'information et statuts » (RECOVERY-140)', async () => {
    const page1 = 'NOTE D INFORMATION ET STATUTS SCPI Remake UK 2025 mise à jour 3ème trimestre 2026. Bulletin de souscription en annexe. ' + edito;
    const result = await runFixture('2026-T3', [], ['official.example'], page1, 'Remake UK 2025', [], { pages: [page1] });
    expect(result.body.reason).toBe('ISSUER_PDF_DOCUMENT_KIND_MISMATCH');
    expect(result.writes).toEqual([]);
  });
  it('withoutDocumentReferences ne retire que les constructions de renvoi', () => {
    expect(withoutDocumentReferences(identityNorm('Consultez la note d’information. Les frais figurant dans la note d’information.'))).not.toMatch(/note d information/);
    expect(withoutDocumentReferences(identityNorm('Rapport annuel 2025 de la SCPI'))).toMatch(/rapport annuel/);
  });
  it('fundMentionCounts compte en mot entier et masque les noms plus longs', () => {
    const counts = fundMentionCounts(identityNorm('Optimale. SCPI Optimales. Epargne Pierre Europe, Epargne Pierre.'),
      [{ id: 'opt', names: ['Optimale'] }, { id: 'ep', names: ['Epargne Pierre'] }, { id: 'epe', names: ['Epargne Pierre Europe'] }]);
    expect(counts).toEqual({ opt: 1, ep: 1, epe: 1 });
  });
  it('exactQuarterlyIssuerPdfIdentity reste pur et refuse une période mal formée', () => {
    expect(exactQuarterlyIssuerPdfIdentity('Bulletin SCPI Optimale T3 2026', 'Optimale', '2026-Q3').code).toBe('INVALID_QUARTER_REFERENCE');
  });
});
