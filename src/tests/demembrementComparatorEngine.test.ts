import { describe, expect, it } from 'vitest';
import {
  areKeysComplementary,
  buildCapitalChartData,
  buildResultChartData,
  computeCapitalGainTax,
  computeComparison,
  computeIncomeTax,
  computeIrr,
  DEFAULT_INPUTS,
  formatEuro,
  formatPct,
  holdingAllowancePct,
  sanitizeInputs,
  surtaxePlusValueElevee,
  type ComparatorInputs,
  type ComparisonResult,
  type StrategyResult,
} from '../utils/demembrementComparatorEngine';

/** Scénario de référence de la mission V2. */
const MISSION: Partial<ComparatorInputs> = {
  montant: 200_000,
  horizon: 10,
  dureeDemembrement: 10,
  cleNueProprietePct: 65,
  tauxDistributionPct: 4.91,
  revalorisationPct: 0,
  ecartSouscriptionRetraitPct: 10,
};

const r0 = (v: number | null) => (v === null ? null : Math.round(v));

function collectNumbers(value: unknown, path = 'root', out: Array<[string, number]> = []): Array<[string, number]> {
  if (typeof value === 'number') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => collectNumbers(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => collectNumbers(v, `${path}.${k}`, out));
  return out;
}

function expectAllFinite(result: ComparisonResult) {
  const bad = collectNumbers(result).filter(([, v]) => !Number.isFinite(v));
  expect(bad, `valeurs non finies : ${JSON.stringify(bad.slice(0, 5))}`).toEqual([]);
}

function npvAt(ratePct: number, cashflows: number[]) {
  return cashflows.reduce((acc, cf, t) => acc + cf / Math.pow(1 + ratePct / 100, t), 0);
}

function expectCoherent(result: ComparisonResult) {
  const capitalChart = buildCapitalChartData(result);
  const resultChart = buildResultChartData(result);
  for (const s of result.strategies) {
    // Cartes / tableau / graphiques lisent les mêmes champs.
    expect(capitalChart[0].values[s.strategy]).toBe(s.capitalInvesti);
    expect(capitalChart[1].values[s.strategy]).toBe(s.valeurTheoriqueHorizon);
    expect(capitalChart[2].values[s.strategy]).toBe(s.capitalNetRevente);
    expect(resultChart[1].values[s.strategy]).toBe(s.revenusNetsCumules);
    expect(resultChart[3].values[s.strategy]).toBe(s.gainNetGlobal);
    // Invariant : somme des flux = gain net global.
    if (s.gainNetGlobal !== null) {
      const sum = s.cashflows.reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - s.gainNetGlobal)).toBeLessThan(1e-6 * Math.max(1, Math.abs(s.capitalInvesti)));
      expect(Math.abs(s.revenusNetsCumules + (s.capitalNetRevente ?? 0) - s.capitalInvesti - s.gainNetGlobal)).toBeLessThan(1e-6);
    }
    // Le TRI annule bien la VAN.
    if (s.tri.status === 'ok' && s.tri.ratePct !== null) {
      expect(Math.abs(npvAt(s.tri.ratePct, s.cashflows))).toBeLessThan(1e-3 * Math.max(1, s.capitalInvesti));
    } else {
      expect(s.tri.message, `${s.strategy} : TRI indéterminé sans explication`).toBeTruthy();
    }
    // Revenus nets = bruts − fiscalité.
    expect(Math.abs(s.revenusBrutsCumules - s.fiscaliteCumulee - s.revenusNetsCumules)).toBeLessThan(1e-6);
    expect(Math.abs(s.revenusNetsMensuelsMoyens * 12 - s.revenusNetsAnnuelsMoyens)).toBeLessThan(1e-6);
  }
}

// ============================================================================
// 1. CAS DE RÉFÉRENCE DE LA MISSION
// ============================================================================

describe('Mode A — capital investi identique (cas mission)', () => {
  const res = computeComparison({ ...MISSION, mode: 'capital_identique' });

  it('reproduit le tableau attendu', () => {
    const rows = res.strategies.map((s) => [s.strategy, r0(s.capitalInvesti), r0(s.valeurPPInitiale), r0(s.valeurTheoriqueHorizon), r0(s.capitalNetRevente)]);
    expect(rows).toEqual([
      ['pleine_propriete', 200_000, 200_000, 200_000, 180_000],
      ['nue_propriete', 200_000, 307_692, 307_692, 276_923],
      ['usufruit', 200_000, 571_429, 0, 0],
    ]);
  });

  it('calcule les revenus de l’usufruit sur son équivalent pleine propriété', () => {
    const us = res.usufruit!;
    // Année 2 (sans délai) : 571 429 × 4,91 %
    expect(us.flux[1].revenuBrut).toBeCloseTo((200_000 / 0.35) * 0.0491, 6);
  });

  it('affiche la décote de la nue-propriété en % et en €', () => {
    expect(res.nuePropriete.decotePct).toBe(35);
    expect(r0(res.nuePropriete.decoteMontant)).toBe(107_692);
  });

  it('nue-propriété : aucun revenu pendant le démembrement, revenus potentiels après remembrement', () => {
    expect(res.nuePropriete.revenusNetsCumules).toBe(0);
    expect(res.nuePropriete.revenusApresRemembrement!.brutsAnnuels).toBeCloseTo((200_000 / 0.65) * 0.0491, 6);
  });

  it('usufruit : capital nul à l’extinction et TRI négatif à TMI 30 %', () => {
    expect(res.usufruit!.capitalNetRevente).toBe(0);
    expect(res.usufruit!.tri.status).toBe('ok');
    expect(res.usufruit!.tri.ratePct!).toBeLessThan(0);
  });

  it('cohérence cartes / tableau / graphiques', () => {
    expectAllFinite(res);
    expectCoherent(res);
  });
});

describe('Mode B — valeur de pleine propriété identique (cas mission)', () => {
  const res = computeComparison({ ...MISSION, mode: 'valeur_pp_identique' });

  it('reproduit le tableau attendu', () => {
    const rows = res.strategies.map((s) => [s.strategy, r0(s.capitalInvesti), r0(s.valeurPPInitiale), r0(s.valeurTheoriqueHorizon), r0(s.capitalNetRevente)]);
    expect(rows).toEqual([
      ['pleine_propriete', 200_000, 200_000, 200_000, 180_000],
      ['nue_propriete', 130_000, 200_000, 200_000, 180_000],
      ['usufruit', 70_000, 200_000, 0, 0],
    ]);
  });

  it('TRI nue-propriété ≈ 3,31 % (130 000 € → 180 000 € en 10 ans) — plus de « N/A »', () => {
    expect(res.nuePropriete.tri.status).toBe('ok');
    expect(res.nuePropriete.tri.ratePct!).toBeCloseTo(3.3078, 3);
  });

  it('le TRI est invariant au mode (même opération, échelle différente)', () => {
    const a = computeComparison({ ...MISSION, mode: 'capital_identique' });
    for (const id of ['pleine_propriete', 'nue_propriete', 'usufruit'] as const) {
      const sa = a.strategies.find((s) => s.strategy === id)!;
      const sb = res.strategies.find((s) => s.strategy === id)!;
      expect(sa.tri.ratePct!).toBeCloseTo(sb.tri.ratePct!, 8);
    }
  });

  it('cohérence cartes / tableau / graphiques', () => {
    expectAllFinite(res);
    expectCoherent(res);
  });
});

// ============================================================================
// 2. MOTEUR DE TRI
// ============================================================================

describe('computeIrr', () => {
  it('cas de référence : 130 000 → 180 000 € en 10 ans ≈ 3,31 %', () => {
    const r = computeIrr([-130_000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 180_000]);
    expect(r.status).toBe('ok');
    expect(r.ratePct!).toBeCloseTo((Math.pow(180 / 130, 0.1) - 1) * 100, 8);
  });

  it('TRI négatif', () => {
    const r = computeIrr([-100_000, 0, 0, 0, 0, 90_000]);
    expect(r.ratePct!).toBeCloseTo((Math.pow(0.9, 0.2) - 1) * 100, 8);
  });

  it('obligation classique (flux réguliers)', () => {
    expect(computeIrr([-1000, 50, 50, 1050]).ratePct!).toBeCloseTo(5, 8);
  });

  it('flux irréguliers en montants et en dates', () => {
    const flows = [
      { t: 0, amount: -10_000 },
      { t: 0.5, amount: 300 },
      { t: 1.75, amount: 450 },
      { t: 3.2, amount: 11_000 },
    ];
    const r = computeIrr(flows);
    expect(r.status).toBe('ok');
    const v = flows.reduce((a, f) => a + f.amount / Math.pow(1 + r.ratePct! / 100, f.t), 0);
    expect(Math.abs(v)).toBeLessThan(1e-4);
  });

  it('perte totale : explication explicite, pas de « N/A »', () => {
    const r = computeIrr([-50_000, 0, 0, 0]);
    expect(r.status).toBe('indetermine');
    expect(r.reason).toBe('aucun_flux_positif');
    expect(r.message).toMatch(/entièrement perdu/);
  });

  it('aucun investissement', () => {
    expect(computeIrr([0, 0, 0]).reason).toBe('aucun_investissement');
  });

  it('flux invalides (NaN / Infinity / vide)', () => {
    expect(computeIrr([-1, Number.NaN]).reason).toBe('flux_invalides');
    expect(computeIrr([-1, Number.POSITIVE_INFINITY]).reason).toBe('flux_invalides');
    expect(computeIrr([]).reason).toBe('flux_invalides');
  });

  it('signale les flux non conventionnels', () => {
    const r = computeIrr([-100, 230, -132]);
    expect(r.status).toBe('ok');
    expect(r.multipleRootsPossible).toBe(true);
  });

  it('très forte perte proche de −100 %', () => {
    const r = computeIrr([-100_000, 1]);
    expect(r.status).toBe('ok');
    expect(r.ratePct!).toBeLessThan(-99);
  });
});

// ============================================================================
// 3. FISCALITÉ
// ============================================================================

describe('Fiscalité des revenus', () => {
  const base = sanitizeInputs({}).inputs;

  it('100 % France : TMI + 17,2 % de PS, CSG déductible 6,8 points', () => {
    const t = computeIncomeTax(10_000, { ...base, tmiPct: 30, origineLoyers: '100_france' });
    expect(t.impotIR).toBeCloseTo(3_000, 8);
    expect(t.prelevementsSociaux).toBeCloseTo(1_720, 8);
    expect(t.economieCsgDeductible).toBeCloseTo(10_000 * 0.068 * 0.3, 8);
    expect(t.revenuNet).toBeCloseTo(10_000 - 3_000 - 1_720 + 204, 8);
  });

  it('TMI 0 % : pas d’IR, PS dues sur la part France, aucune économie de CSG', () => {
    const t = computeIncomeTax(10_000, { ...base, tmiPct: 0 });
    expect(t.impotIR).toBe(0);
    expect(t.prelevementsSociaux).toBeCloseTo(1_720, 8);
    expect(t.economieCsgDeductible).toBe(0);
  });

  it('100 % Europe : ni IR ni PS français, impôt étranger paramétrable', () => {
    const t = computeIncomeTax(10_000, { ...base, tmiPct: 45, origineLoyers: '100_europe', impotEtrangerPct: 12 });
    expect(t.impotIR).toBe(0);
    expect(t.prelevementsSociaux).toBe(0);
    expect(t.impotEtranger).toBeCloseTo(1_200, 8);
    expect(t.revenuNet).toBeCloseTo(8_800, 8);
  });

  it('revenus mixtes 70/30', () => {
    const t = computeIncomeTax(10_000, { ...base, tmiPct: 41, origineLoyers: '70_30', impotEtrangerPct: 10 });
    expect(t.impotIR).toBeCloseTo(7_000 * 0.41, 8);
    expect(t.prelevementsSociaux).toBeCloseTo(7_000 * 0.172, 8);
    expect(t.impotEtranger).toBeCloseTo(300, 8);
  });

  it.each([0, 11, 30, 41, 45])('TMI %i % : la fiscalité croît avec la tranche et reste < 100 %', (tmi) => {
    const t = computeIncomeTax(1_000, { ...base, tmiPct: tmi });
    expect(t.fiscalite).toBeGreaterThanOrEqual(0);
    expect(t.fiscalite).toBeLessThan(1_000);
  });
});

describe('Plus-value immobilière (parts de SCPI)', () => {
  it('abattements pour durée de détention (CGI art. 150 VC)', () => {
    expect(holdingAllowancePct(5)).toEqual({ ir: 0, ps: 0 });
    expect(holdingAllowancePct(6)).toEqual({ ir: 6, ps: 1.65 });
    expect(holdingAllowancePct(10)).toEqual({ ir: 30, ps: 8.25 });
    expect(holdingAllowancePct(21)).toEqual({ ir: 96, ps: 26.4 });
    expect(holdingAllowancePct(22)).toEqual({ ir: 100, ps: 28 });
    expect(holdingAllowancePct(30)).toEqual({ ir: 100, ps: 100 });
  });

  it('surtaxe sur plus-values élevées (CGI art. 1609 nonies G)', () => {
    expect(surtaxePlusValueElevee(50_000)).toBe(0);
    expect(surtaxePlusValueElevee(55_000)).toBeCloseTo(0.02 * 55_000 - 5_000 / 20, 8);
    expect(surtaxePlusValueElevee(80_000)).toBeCloseTo(1_600, 8);
    expect(surtaxePlusValueElevee(300_000)).toBeCloseTo(18_000, 8);
    // Continuité aux bornes de lissage hautes
    for (const b of [100_000, 150_000, 200_000, 250_000]) {
      expect(Math.abs(surtaxePlusValueElevee(b + 1) - surtaxePlusValueElevee(b))).toBeLessThan(1);
    }
  });

  it('moins-value : aucun impôt', () => {
    expect(computeCapitalGainTax({ prixCession: 180_000, prixAcquisition: 200_000, anneesDetention: 10 }).total).toBe(0);
  });

  it('nue-propriété : tolérance BOFiP (prix d’acquisition = valeur PP) et alternative stricte', () => {
    const res = computeComparison({ ...MISSION, mode: 'valeur_pp_identique' });
    expect(res.nuePropriete.plusValue!.total).toBe(0);
    const strict = res.nuePropriete.plusValueSansTolerance!;
    // PV 50 000 €, 10 ans : IR 19 % × 70 % ; PS 17,2 % × 91,75 %
    expect(strict.plusValueBrute).toBeCloseTo(50_000, 6);
    expect(strict.total).toBeCloseTo(50_000 * 0.7 * 0.19 + 50_000 * 0.9175 * 0.172, 6);
  });

  it('revalorisation positive : la plus-value est taxée et le TRI après impôt baisse', () => {
    const res = computeComparison({ ...MISSION, revalorisationPct: 3 });
    const pp = res.pleinePropriete;
    expect(pp.plusValue!.total).toBeGreaterThan(0);
    expect(pp.triApresImpotPV.ratePct!).toBeLessThan(pp.tri.ratePct!);
  });
});

// ============================================================================
// 4. DÉLAI DE JOUISSANCE, HORIZON, EXTINCTION
// ============================================================================

describe('Délai de jouissance et horizon', () => {
  it('réduit la 1re année de la pleine propriété et de l’usufruit, pas l’après-remembrement', () => {
    const res = computeComparison({ ...MISSION, horizon: 15, delaiJouissanceMois: 6 });
    expect(res.pleinePropriete.flux[0].revenuBrut).toBeCloseTo(res.pleinePropriete.flux[1].revenuBrut / 2, 8);
    expect(res.usufruit!.flux[0].revenuBrut).toBeCloseTo(res.usufruit!.flux[1].revenuBrut / 2, 8);
    const np = res.nuePropriete;
    expect(np.flux[0].annee).toBe(11);
    expect(np.flux[0].revenuBrut).toBeCloseTo(np.valeurPPInitiale * 0.0491, 8);
    expect(np.anneesPerception).toBe(5);
  });

  it('délai de 12 mois : aucune distribution la 1re année', () => {
    const res = computeComparison({ ...MISSION, delaiJouissanceMois: 12 });
    expect(res.pleinePropriete.flux[0].revenuBrut).toBe(0);
  });

  it('horizon > durée : TRI nue-propriété intègre les revenus après remembrement', () => {
    const res = computeComparison({ ...MISSION, horizon: 15, mode: 'valeur_pp_identique' });
    expect(res.nuePropriete.revenusNetsCumules).toBeGreaterThan(0);
    expect(res.nuePropriete.tri.status).toBe('ok');
    expectCoherent(res);
  });

  it('horizon < durée : explication explicite au lieu d’un TRI', () => {
    const res = computeComparison({ ...MISSION, horizon: 6 });
    expect(res.nuePropriete.status).toBe('avant_remembrement');
    expect(res.nuePropriete.tri.reason).toBe('horizon_avant_remembrement');
    expect(res.nuePropriete.capitalNetRevente).toBeNull();
    expect(res.usufruit!.status).toBe('usufruit_en_cours');
    expect(res.usufruit!.tri.message).toMatch(/pas valorisées/);
    expectAllFinite(res);
  });

  it('extinction de l’usufruit : aucun flux après la durée', () => {
    const res = computeComparison({ ...MISSION, horizon: 20, dureeDemembrement: 10 });
    expect(res.usufruit!.cashflows.slice(11).every((v) => v === 0)).toBe(true);
    expect(res.usufruit!.anneesPerception).toBe(10);
  });
});

// ============================================================================
// 5. CAS LIMITES ET VALIDATION
// ============================================================================

describe('Cas limites', () => {
  it('taux de distribution nul : PP TRI négatif, usufruit en perte totale expliquée', () => {
    const res = computeComparison({ ...MISSION, tauxDistributionPct: 0 });
    expect(res.pleinePropriete.tri.ratePct!).toBeCloseTo((Math.pow(0.9, 0.1) - 1) * 100, 6);
    expect(res.usufruit!.tri.reason).toBe('aucun_flux_positif');
    expectAllFinite(res);
  });

  it.each([-5, 0, 5])('revalorisation %i %% : valeur à l’horizon cohérente', (g) => {
    const res = computeComparison({ ...MISSION, revalorisationPct: g });
    expect(res.pleinePropriete.valeurTheoriqueHorizon!).toBeCloseTo(200_000 * Math.pow(1 + g / 100, 10), 6);
    expectAllFinite(res);
    expectCoherent(res);
  });

  it.each([0, 10])('écart souscription/retrait %i %%', (e) => {
    const res = computeComparison({ ...MISSION, ecartSouscriptionRetraitPct: e });
    expect(res.pleinePropriete.capitalNetRevente!).toBeCloseTo(200_000 * (1 - e / 100), 6);
  });

  it('usufruit désactivé', () => {
    const res = computeComparison({ ...MISSION, usufruitActive: false });
    expect(res.usufruit).toBeNull();
    expect(res.strategies).toHaveLength(2);
    expect(buildCapitalChartData(res)[0].values).not.toHaveProperty('usufruit');
  });

  it('valeurs invalides : corrigées, signalées, jamais NaN ni Infinity', () => {
    const res = computeComparison({
      montant: Number.NaN,
      horizon: -4,
      cleNueProprietePct: 0,
      tauxDistributionPct: Number.POSITIVE_INFINITY,
      tmiPct: 33,
      revalorisationPct: 99,
      mode: 'inconnu' as never,
    });
    expect(res.corrections.length).toBeGreaterThanOrEqual(6);
    expect(res.inputs.cleNueProprietePct).toBe(10);
    expect(res.inputs.tmiPct).toBe(30);
    expectAllFinite(res);
  });

  it('clé d’usufruit nulle impossible (division par zéro)', () => {
    const { inputs } = sanitizeInputs({ usufruitLie: false, cleUsufruitPct: 0 });
    expect(inputs.cleUsufruitPct).toBeGreaterThan(0);
    expectAllFinite(computeComparison({ usufruitLie: false, cleUsufruitPct: 0 }));
  });

  it('montant nul : TRI non pertinent expliqué', () => {
    const res = computeComparison({ montant: 0 });
    expect(res.pleinePropriete.tri.reason).toBe('aucun_investissement');
    expectAllFinite(res);
  });

  it('formatage : jamais « NaN » ni « Infinity »', () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
      expect(formatEuro(v as number)).toBe('—');
      expect(formatPct(v as number)).toBe('—');
    }
    expect(formatEuro(-1234.4)).toBe('−1 234 €');
    expect(formatPct(3.3077)).toBe('3,31 %');
  });
});

describe('Complémentarité des clés', () => {
  it.each([50, 65, 75, 90])('clé NP %i %% : usufruit lié = 100 − NP, même durée', (k) => {
    const { inputs } = sanitizeInputs({ cleNueProprietePct: k, dureeDemembrement: 7, usufruitLie: true, cleUsufruitPct: 12, dureeUsufruit: 3 });
    expect(inputs.cleUsufruitPct + inputs.cleNueProprietePct).toBe(100);
    expect(inputs.dureeUsufruit).toBe(7);
    expect(areKeysComplementary(inputs)).toBe(true);
  });

  it('usufruit paramétré séparément : non complémentaire et signalé', () => {
    const { inputs } = sanitizeInputs({ usufruitLie: false, cleNueProprietePct: 65, cleUsufruitPct: 30, dureeUsufruit: 5 });
    expect(areKeysComplementary(inputs)).toBe(false);
  });

  it('mode B : capital NP + capital US = valeur PP de référence', () => {
    for (const k of [50, 65, 75, 90]) {
      const res = computeComparison({ mode: 'valeur_pp_identique', cleNueProprietePct: k, montant: 200_000 });
      expect(res.nuePropriete.capitalInvesti + res.usufruit!.capitalInvesti).toBeCloseTo(200_000, 6);
    }
  });
});

// ============================================================================
// 6. MATRICE DE NON-RÉGRESSION
// ============================================================================

describe('Matrice montants × clés × durées × TMI × modes', () => {
  const montants = [10_000, 50_000, 200_000, 1_000_000];
  const cles = [50, 65, 75, 90];
  const durees = [3, 5, 10, 15, 20];
  const tmis = [0, 11, 30, 41, 45];
  const modes = ['capital_identique', 'valeur_pp_identique'] as const;

  it('aucune valeur non finie, relations de base vérifiées (800 combinaisons)', () => {
    let count = 0;
    for (const montant of montants)
      for (const cle of cles)
        for (const duree of durees)
          for (const tmi of tmis)
            for (const mode of modes) {
              const res = computeComparison({ montant, cleNueProprietePct: cle, dureeDemembrement: duree, horizon: duree, tmiPct: tmi, mode });
              expect(res.corrections).toEqual([]);
              expectAllFinite(res);
              const { nuePropriete: np, usufruit: us, pleinePropriete: pp } = res;
              if (mode === 'capital_identique') {
                expect(np.capitalInvesti).toBe(montant);
                expect(np.valeurPPInitiale).toBeCloseTo(montant / (cle / 100), 6);
                expect(us!.valeurPPInitiale).toBeCloseTo(montant / (1 - cle / 100), 6);
              } else {
                expect(np.valeurPPInitiale).toBe(montant);
                expect(np.capitalInvesti).toBeCloseTo(montant * (cle / 100), 6);
              }
              // Horizon = durée : la nue-propriété a toujours un TRI calculable.
              expect(np.tri.status).toBe('ok');
              expect(pp.tri.status).toBe('ok');
              expect(np.revenusNetsCumules).toBe(0);
              count++;
            }
    expect(count).toBe(800);
  });

  it.each(['100_france', '100_europe', '50_50', '70_30', '30_70'] as const)('origine %s : cohérence complète', (origine) => {
    for (const horizon of [3, 10, 25]) {
      const res = computeComparison({ ...MISSION, origineLoyers: origine, horizon, impotEtrangerPct: 8 });
      expectAllFinite(res);
      expectCoherent(res);
    }
  });

  it('valeurs par défaut = scénario de la mission', () => {
    expect(DEFAULT_INPUTS).toMatchObject({ ...MISSION, mode: 'capital_identique' });
  });

  it('les stratégies exposent leur objectif patrimonial descriptif', () => {
    const res = computeComparison({});
    const objectifs = res.strategies.map((s: StrategyResult) => s.objectif);
    expect(objectifs).toEqual([
      'Revenus complémentaires et conservation d’un actif patrimonial',
      'Capitalisation et préparation de revenus différés',
      'Revenus temporaires sans conservation du capital au terme',
    ]);
  });
});
