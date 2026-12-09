/**
 * Moteur de calcul — Comparateur SCPI Pleine propriété / Nue-propriété / Usufruit (V2)
 *
 * Module pur (aucune dépendance React) : toutes les surfaces du comparateur
 * (cartes, tableau, graphiques) lisent le même objet `ComparisonResult`.
 * Tests : src/tests/demembrementComparatorEngine.test.ts
 *
 * Conventions retenues (documentées dans docs/simulateurs/comparateur-demembrement-v2.md) :
 * - Flux annuels en fin d'année, t = 0 à la souscription.
 * - Le taux de distribution s'applique à la valeur de part au 1er janvier de l'année
 *   (valeur revalorisée) : revenu brut(t) = valeur PP × (1 + g)^(t-1) × taux.
 * - Le délai de jouissance réduit la première année de revenus de la pleine propriété
 *   et de l'usufruit (supporté par l'usufruitier). Aucun délai après le remembrement :
 *   les parts sont déjà en jouissance.
 * - Valeur théorique à l'horizon = équivalent pleine propriété × (1 + g)^H (base prix de souscription).
 * - Capital net estimé en cas de revente = valeur théorique × (1 − écart souscription/retrait),
 *   sous réserve de liquidité, avant impôt sur la plus-value.
 * - Fiscalité : personne physique résidente fiscale de France, détention en direct.
 */

// ============================================================================
// TYPES
// ============================================================================

export type ComparisonMode = 'capital_identique' | 'valeur_pp_identique';
export type IncomeOrigin = '100_france' | '100_europe' | '50_50' | '70_30' | '30_70';
export type StrategyId = 'pleine_propriete' | 'nue_propriete' | 'usufruit';

export interface ComparatorInputs {
  mode: ComparisonMode;
  /** Mode A : capital disponible à investir. Mode B : valeur de référence en pleine propriété. */
  montant: number;
  /** Horizon d'analyse en années. */
  horizon: number;
  /** Durée du démembrement temporaire (années). */
  dureeDemembrement: number;
  /** Clé de nue-propriété (%). */
  cleNueProprietePct: number;
  /** true : usufruit = contrepartie de la même opération (même durée, clé = 100 − clé NP). */
  usufruitLie: boolean;
  /** Utilisés seulement si usufruitLie = false. */
  dureeUsufruit: number;
  cleUsufruitPct: number;
  usufruitActive: boolean;
  tauxDistributionPct: number;
  revalorisationPct: number;
  ecartSouscriptionRetraitPct: number;
  delaiJouissanceMois: number;
  tmiPct: number;
  prelevementsSociauxPct: number;
  origineLoyers: IncomeOrigin;
  /** Impôt prélevé à l'étranger, en % des revenus de source étrangère (varie selon pays et SCPI). */
  impotEtrangerPct: number;
}

export type IrrReason =
  | 'flux_invalides'
  | 'aucun_investissement'
  | 'aucun_flux_positif'
  | 'non_convergence'
  | 'horizon_avant_remembrement'
  | 'droits_non_valorises';

export interface IrrResult {
  status: 'ok' | 'indetermine';
  /** TRI annualisé en %, null si indéterminable. */
  ratePct: number | null;
  reason?: IrrReason;
  message?: string;
  /** Flux non conventionnels : plusieurs TRI mathématiques possibles. */
  multipleRootsPossible?: boolean;
}

export interface CapitalGainTax {
  prixCession: number;
  prixAcquisition: number;
  anneesDetention: number;
  plusValueBrute: number;
  abattementIRPct: number;
  abattementPSPct: number;
  baseIR: number;
  basePS: number;
  impotIR: number;
  prelevementsSociaux: number;
  surtaxe: number;
  total: number;
}

export type StrategyStatus = 'ok' | 'avant_remembrement' | 'usufruit_en_cours';

export interface YearFlow {
  annee: number;
  revenuBrut: number;
  impotIR: number;
  prelevementsSociaux: number;
  impotEtranger: number;
  economieCsgDeductible: number;
  fiscalite: number;
  revenuNet: number;
}

export interface StrategyResult {
  strategy: StrategyId;
  label: string;
  objectif: string;
  status: StrategyStatus;
  capitalInvesti: number;
  valeurPPInitiale: number;
  /** Clé de la stratégie en % (100 pour la pleine propriété). */
  clePct: number;
  /** Décote à l'acquisition vs valeur PP (nue-propriété uniquement). */
  decotePct: number | null;
  decoteMontant: number | null;
  dureeDemembrement: number | null;
  anneesPerception: number;
  revenusBrutsCumules: number;
  impotIRCumule: number;
  prelevementsSociauxCumules: number;
  impotEtrangerCumule: number;
  economieCsgDeductibleCumulee: number;
  fiscaliteCumulee: number;
  revenusNetsCumules: number;
  revenusBrutsAnnuelsMoyens: number;
  fiscaliteAnnuelleMoyenne: number;
  revenusNetsAnnuelsMoyens: number;
  revenusNetsMensuelsMoyens: number;
  /** Nue-propriété : revenus potentiels la 1re année après remembrement (hypothèses de distribution). */
  revenusApresRemembrement: { brutsAnnuels: number; netsAnnuels: number; netsMensuels: number } | null;
  valeurTheoriqueHorizon: number | null;
  capitalNetRevente: number | null;
  plusValue: CapitalGainTax | null;
  /** Nue-propriété : impôt de plus-value si seul le prix payé pour la nue-propriété était retenu. */
  plusValueSansTolerance: CapitalGainTax | null;
  capitalNetApresImpotPV: number | null;
  gainNetGlobal: number | null;
  gainNetApresImpotPV: number | null;
  tri: IrrResult;
  triApresImpotPV: IrrResult;
  flux: YearFlow[];
  cashflows: number[];
  notes: string[];
}

export interface ComparisonResult {
  inputs: ComparatorInputs;
  corrections: string[];
  strategies: StrategyResult[];
  pleinePropriete: StrategyResult;
  nuePropriete: StrategyResult;
  usufruit: StrategyResult | null;
}

// ============================================================================
// CONSTANTES FISCALES (vérifiées au 9 décembre 2026 — voir docs)
// ============================================================================

export const FISCAL_REFERENCE_DATE = '2026-12-09';

export const FISCAL_CONSTANTS = {
  /** Prélèvements sociaux sur revenus fonciers et plus-values immobilières : 17,2 % (exclus de la hausse LFSS 2026). */
  psDefautPct: 17.2,
  /** Fraction de CSG déductible du revenu global (CGI art. 154 quinquies). */
  csgDeductiblePct: 6.8,
  /** Taux d'IR sur plus-values immobilières des particuliers (CGI art. 200 B). */
  irPlusValuePct: 19,
  /** Taux de PS sur plus-values immobilières des particuliers. */
  psPlusValuePct: 17.2,
} as const;

export const TMI_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: '0 % — non imposable / tranche à 0 %' },
  { value: 11, label: '11 %' },
  { value: 30, label: '30 %' },
  { value: 41, label: '41 %' },
  { value: 45, label: '45 %' },
];

export const INCOME_ORIGIN_FRANCE_SHARE: Record<IncomeOrigin, number> = {
  '100_france': 1,
  '100_europe': 0,
  '50_50': 0.5,
  '70_30': 0.7,
  '30_70': 0.3,
};

export const INCOME_ORIGIN_LABELS: Record<IncomeOrigin, string> = {
  '100_france': '100 % France',
  '100_europe': '100 % Europe (hors France)',
  '50_50': '50 % France / 50 % Europe',
  '70_30': '70 % France / 30 % Europe',
  '30_70': '30 % France / 70 % Europe',
};

export const STRATEGY_LABELS: Record<StrategyId, string> = {
  pleine_propriete: 'Pleine propriété',
  nue_propriete: 'Nue-propriété',
  usufruit: 'Usufruit temporaire',
};

export const STRATEGY_OBJECTIVES: Record<StrategyId, string> = {
  pleine_propriete: 'Revenus complémentaires et conservation d’un actif patrimonial',
  nue_propriete: 'Capitalisation et préparation de revenus différés',
  usufruit: 'Revenus temporaires sans conservation du capital au terme',
};

export const DEFAULT_INPUTS: ComparatorInputs = {
  mode: 'capital_identique',
  montant: 200_000,
  horizon: 10,
  dureeDemembrement: 10,
  cleNueProprietePct: 65,
  usufruitLie: true,
  dureeUsufruit: 10,
  cleUsufruitPct: 35,
  usufruitActive: true,
  tauxDistributionPct: 4.91,
  revalorisationPct: 0,
  ecartSouscriptionRetraitPct: 10,
  delaiJouissanceMois: 6,
  tmiPct: 30,
  prelevementsSociauxPct: FISCAL_CONSTANTS.psDefautPct,
  origineLoyers: '100_france',
  impotEtrangerPct: 0,
};

type NumericField = Exclude<keyof ComparatorInputs, 'mode' | 'usufruitLie' | 'usufruitActive' | 'origineLoyers'>;

export const INPUT_BOUNDS: Record<NumericField, { min: number; max: number; integer?: boolean; label: string }> = {
  montant: { min: 0, max: 100_000_000, label: 'Montant' },
  horizon: { min: 1, max: 30, integer: true, label: 'Horizon' },
  dureeDemembrement: { min: 3, max: 20, integer: true, label: 'Durée du démembrement' },
  cleNueProprietePct: { min: 10, max: 95, label: 'Clé de nue-propriété' },
  dureeUsufruit: { min: 3, max: 20, integer: true, label: 'Durée de l’usufruit' },
  cleUsufruitPct: { min: 5, max: 90, label: 'Clé d’usufruit' },
  tauxDistributionPct: { min: 0, max: 15, label: 'Taux de distribution' },
  revalorisationPct: { min: -10, max: 10, label: 'Revalorisation annuelle' },
  ecartSouscriptionRetraitPct: { min: 0, max: 30, label: 'Écart souscription/retrait' },
  delaiJouissanceMois: { min: 0, max: 12, integer: true, label: 'Délai de jouissance' },
  tmiPct: { min: 0, max: 45, label: 'TMI' },
  prelevementsSociauxPct: { min: 0, max: 30, label: 'Prélèvements sociaux' },
  impotEtrangerPct: { min: 0, max: 50, label: 'Impôt étranger' },
};

const VALID_TMI = new Set(TMI_OPTIONS.map((o) => o.value));
const VALID_ORIGINS = new Set(Object.keys(INCOME_ORIGIN_FRANCE_SHARE));

// ============================================================================
// VALIDATION DES ENTRÉES
// ============================================================================

/**
 * Normalise les entrées : remplace les valeurs non finies, borne les montants,
 * impose la complémentarité des clés lorsque l'usufruit est la contrepartie
 * de la même opération. Aucune valeur saisie n'est modifiée silencieusement :
 * chaque correction est listée.
 */
export function sanitizeInputs(raw: Partial<ComparatorInputs>): { inputs: ComparatorInputs; corrections: string[] } {
  const corrections: string[] = [];
  const merged: ComparatorInputs = { ...DEFAULT_INPUTS, ...raw };

  if (merged.mode !== 'capital_identique' && merged.mode !== 'valeur_pp_identique') {
    merged.mode = DEFAULT_INPUTS.mode;
    corrections.push('Mode de comparaison inconnu : mode « capital investi identique » appliqué.');
  }
  if (!VALID_ORIGINS.has(merged.origineLoyers)) {
    merged.origineLoyers = DEFAULT_INPUTS.origineLoyers;
    corrections.push('Origine des loyers inconnue : 100 % France appliqué.');
  }
  merged.usufruitLie = Boolean(merged.usufruitLie);
  merged.usufruitActive = Boolean(merged.usufruitActive);

  (Object.keys(INPUT_BOUNDS) as NumericField[]).forEach((field) => {
    const bounds = INPUT_BOUNDS[field];
    let value = Number(merged[field]);
    if (!Number.isFinite(value)) {
      corrections.push(`${bounds.label} invalide : valeur par défaut (${DEFAULT_INPUTS[field]}) appliquée.`);
      value = DEFAULT_INPUTS[field];
    }
    if (bounds.integer) value = Math.round(value);
    if (value < bounds.min) {
      corrections.push(`${bounds.label} ramené au minimum autorisé (${bounds.min}).`);
      value = bounds.min;
    } else if (value > bounds.max) {
      corrections.push(`${bounds.label} ramené au maximum autorisé (${bounds.max}).`);
      value = bounds.max;
    }
    merged[field] = value;
  });

  if (!VALID_TMI.has(merged.tmiPct)) {
    const nearest = TMI_OPTIONS.reduce((best, o) =>
      Math.abs(o.value - merged.tmiPct) < Math.abs(best - merged.tmiPct) ? o.value : best, 0);
    corrections.push(`TMI ${merged.tmiPct} % hors barème : tranche ${nearest} % retenue.`);
    merged.tmiPct = nearest;
  }

  if (merged.usufruitLie) {
    merged.dureeUsufruit = merged.dureeDemembrement;
    merged.cleUsufruitPct = round2(100 - merged.cleNueProprietePct);
  }

  return { inputs: merged, corrections };
}

/** Clés complémentaires : vrai si NP + US = 100 % pour la même durée. */
export function areKeysComplementary(inputs: ComparatorInputs): boolean {
  return (
    inputs.dureeUsufruit === inputs.dureeDemembrement &&
    Math.abs(inputs.cleNueProprietePct + inputs.cleUsufruitPct - 100) < 1e-9
  );
}

// ============================================================================
// TRI (taux de rendement interne)
// ============================================================================

export interface DatedFlow {
  /** Temps en années depuis l'investissement (peut être fractionnaire). */
  t: number;
  amount: number;
}

function toDatedFlows(flows: number[] | DatedFlow[]): DatedFlow[] {
  if (flows.length === 0) return [];
  if (typeof flows[0] === 'number') return (flows as number[]).map((amount, t) => ({ t, amount }));
  return flows as DatedFlow[];
}

function npv(rate: number, flows: DatedFlow[]): number {
  let total = 0;
  for (const f of flows) total += f.amount / Math.pow(1 + rate, f.t);
  return total;
}

/**
 * TRI annualisé par recherche d'encadrement + bissection (robuste, sans dépendance au point de départ).
 * Gère les TRI négatifs, l'absence de revenus intermédiaires et les flux irréguliers (montants et dates).
 * Retourne une explication explicite lorsque le TRI n'existe pas mathématiquement.
 */
export function computeIrr(input: number[] | DatedFlow[]): IrrResult {
  const flows = toDatedFlows(input);
  if (flows.length < 2 || flows.some((f) => !Number.isFinite(f.amount) || !Number.isFinite(f.t) || f.t < 0)) {
    return {
      status: 'indetermine',
      ratePct: null,
      reason: 'flux_invalides',
      message: 'Flux incomplets ou invalides : le TRI ne peut pas être calculé.',
    };
  }
  const EPS = 1e-9;
  const hasNegative = flows.some((f) => f.amount < -EPS);
  const hasPositive = flows.some((f) => f.amount > EPS);
  if (!hasNegative) {
    return {
      status: 'indetermine',
      ratePct: null,
      reason: 'aucun_investissement',
      message: 'Aucun capital investi : le TRI n’a pas de sens pour ce scénario.',
    };
  }
  if (!hasPositive) {
    return {
      status: 'indetermine',
      ratePct: null,
      reason: 'aucun_flux_positif',
      message: 'Aucun flux positif : le capital investi est entièrement perdu. Le TRI n’est pas défini (il tend vers −100 %).',
    };
  }

  // Détection de flux non conventionnels (plus d'un changement de signe).
  const signs = flows.filter((f) => Math.abs(f.amount) > EPS).map((f) => Math.sign(f.amount));
  let signChanges = 0;
  for (let i = 1; i < signs.length; i++) if (signs[i] !== signs[i - 1]) signChanges++;

  // Grille d'encadrement de −99,99 % à +1 000 %.
  const grid: number[] = [-0.999999, -0.99999, -0.9999, -0.999, -0.99, -0.95, -0.9];
  for (let r = -0.8; r <= 1.0001; r += 0.05) grid.push(Math.round(r * 1e6) / 1e6);
  grid.push(1.5, 2, 3, 5, 10);

  const brackets: Array<[number, number]> = [];
  let prevRate = grid[0];
  let prevNpv = npv(prevRate, flows);
  if (Math.abs(prevNpv) < 1e-9) return okIrr(prevRate, signChanges);
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i];
    const v = npv(r, flows);
    if (!Number.isFinite(v)) { prevRate = r; prevNpv = v; continue; }
    if (Math.abs(v) < 1e-9) return okIrr(r, signChanges);
    if (Number.isFinite(prevNpv) && Math.sign(v) !== Math.sign(prevNpv)) brackets.push([prevRate, r]);
    prevRate = r;
    prevNpv = v;
  }

  if (brackets.length === 0) {
    return {
      status: 'indetermine',
      ratePct: null,
      reason: 'non_convergence',
      message: 'Aucun taux compris entre −99,9999 % et +1 000 % n’annule la valeur actuelle des flux : TRI non déterminable.',
    };
  }

  // Racine la plus proche de 0 si plusieurs.
  brackets.sort((a, b) => Math.min(Math.abs(a[0]), Math.abs(a[1])) - Math.min(Math.abs(b[0]), Math.abs(b[1])));
  let [lo, hi] = brackets[0];
  let fLo = npv(lo, flows);
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid, flows);
    if (Math.abs(fMid) < 1e-10 || hi - lo < 1e-13) {
      lo = hi = mid;
      break;
    }
    if (Math.sign(fMid) === Math.sign(fLo)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  return okIrr((lo + hi) / 2, signChanges);
}

function okIrr(rate: number, signChanges: number): IrrResult {
  return {
    status: 'ok',
    ratePct: rate * 100,
    multipleRootsPossible: signChanges > 1 ? true : undefined,
  };
}

// ============================================================================
// FISCALITÉ
// ============================================================================

/** Fiscalité annuelle d'un revenu brut distribué (personne physique, régime réel). */
export function computeIncomeTax(revenuBrut: number, inputs: ComparatorInputs): Omit<YearFlow, 'annee'> {
  const partFrance = INCOME_ORIGIN_FRANCE_SHARE[inputs.origineLoyers];
  const brutFrance = revenuBrut * partFrance;
  const brutEtranger = revenuBrut - brutFrance;
  const impotIR = brutFrance * (inputs.tmiPct / 100);
  const prelevementsSociaux = brutFrance * (inputs.prelevementsSociauxPct / 100);
  const impotEtranger = brutEtranger * (inputs.impotEtrangerPct / 100);
  const csgDeductible = Math.min(inputs.prelevementsSociauxPct, FISCAL_CONSTANTS.csgDeductiblePct) / 100;
  const economieCsgDeductible = brutFrance * csgDeductible * (inputs.tmiPct / 100);
  const fiscalite = impotIR + prelevementsSociaux + impotEtranger - economieCsgDeductible;
  return {
    revenuBrut,
    impotIR,
    prelevementsSociaux,
    impotEtranger,
    economieCsgDeductible,
    fiscalite,
    revenuNet: revenuBrut - fiscalite,
  };
}

/** Abattements pour durée de détention (CGI art. 150 VC), en %. */
export function holdingAllowancePct(anneesDetention: number): { ir: number; ps: number } {
  const n = Math.max(0, Math.floor(anneesDetention));
  let ir = 0;
  let ps = 0;
  for (let year = 6; year <= n; year++) {
    if (year <= 21) {
      ir += 6;
      ps += 1.65;
    } else if (year === 22) {
      ir += 4;
      ps += 1.6;
    } else if (year <= 30) {
      ps += 9;
    }
  }
  return { ir: Math.min(100, round2(ir)), ps: Math.min(100, round2(ps)) };
}

/** Taxe sur les plus-values immobilières élevées (CGI art. 1609 nonies G), assise sur la PV nette imposable à l'IR. */
export function surtaxePlusValueElevee(pv: number): number {
  if (!(pv > 50_000)) return 0;
  if (pv <= 60_000) return Math.max(0, 0.02 * pv - (60_000 - pv) / 20);
  if (pv <= 100_000) return 0.02 * pv;
  if (pv <= 110_000) return 0.03 * pv - (110_000 - pv) / 10;
  if (pv <= 150_000) return 0.03 * pv;
  if (pv <= 160_000) return 0.04 * pv - (160_000 - pv) * 0.15;
  if (pv <= 200_000) return 0.04 * pv;
  if (pv <= 210_000) return 0.05 * pv - (210_000 - pv) * 0.2;
  if (pv <= 250_000) return 0.05 * pv;
  if (pv <= 260_000) return 0.06 * pv - (260_000 - pv) * 0.25;
  return 0.06 * pv;
}

/** Impôt sur la plus-value immobilière d'un particulier (parts de SCPI, CGI art. 150 UB, 150 V à 150 VD). */
export function computeCapitalGainTax(params: {
  prixCession: number;
  prixAcquisition: number;
  anneesDetention: number;
}): CapitalGainTax {
  const { prixCession, prixAcquisition, anneesDetention } = params;
  const plusValueBrute = prixCession - prixAcquisition;
  const allowance = holdingAllowancePct(anneesDetention);
  if (!(plusValueBrute > 0)) {
    return {
      prixCession,
      prixAcquisition,
      anneesDetention,
      plusValueBrute,
      abattementIRPct: allowance.ir,
      abattementPSPct: allowance.ps,
      baseIR: 0,
      basePS: 0,
      impotIR: 0,
      prelevementsSociaux: 0,
      surtaxe: 0,
      total: 0,
    };
  }
  const baseIR = plusValueBrute * (1 - allowance.ir / 100);
  const basePS = plusValueBrute * (1 - allowance.ps / 100);
  const impotIR = baseIR * (FISCAL_CONSTANTS.irPlusValuePct / 100);
  const prelevementsSociaux = basePS * (FISCAL_CONSTANTS.psPlusValuePct / 100);
  const surtaxe = surtaxePlusValueElevee(baseIR);
  return {
    prixCession,
    prixAcquisition,
    anneesDetention,
    plusValueBrute,
    abattementIRPct: allowance.ir,
    abattementPSPct: allowance.ps,
    baseIR,
    basePS,
    impotIR,
    prelevementsSociaux,
    surtaxe,
    total: impotIR + prelevementsSociaux + surtaxe,
  };
}

// ============================================================================
// MONTANTS DE DÉPART PAR MODE
// ============================================================================

export function computeStartingAmounts(inputs: ComparatorInputs): Record<StrategyId, { capitalInvesti: number; valeurPPInitiale: number; clePct: number }> {
  const kNP = inputs.cleNueProprietePct / 100;
  const kUS = inputs.cleUsufruitPct / 100;
  if (inputs.mode === 'capital_identique') {
    return {
      pleine_propriete: { capitalInvesti: inputs.montant, valeurPPInitiale: inputs.montant, clePct: 100 },
      nue_propriete: { capitalInvesti: inputs.montant, valeurPPInitiale: inputs.montant / kNP, clePct: inputs.cleNueProprietePct },
      usufruit: { capitalInvesti: inputs.montant, valeurPPInitiale: inputs.montant / kUS, clePct: inputs.cleUsufruitPct },
    };
  }
  return {
    pleine_propriete: { capitalInvesti: inputs.montant, valeurPPInitiale: inputs.montant, clePct: 100 },
    nue_propriete: { capitalInvesti: inputs.montant * kNP, valeurPPInitiale: inputs.montant, clePct: inputs.cleNueProprietePct },
    usufruit: { capitalInvesti: inputs.montant * kUS, valeurPPInitiale: inputs.montant, clePct: inputs.cleUsufruitPct },
  };
}

// ============================================================================
// SCÉNARIOS
// ============================================================================

interface Accumulator {
  flux: YearFlow[];
  revenusBrutsCumules: number;
  impotIRCumule: number;
  prelevementsSociauxCumules: number;
  impotEtrangerCumule: number;
  economieCsgDeductibleCumulee: number;
  fiscaliteCumulee: number;
  revenusNetsCumules: number;
}

function emptyAccumulator(): Accumulator {
  return {
    flux: [],
    revenusBrutsCumules: 0,
    impotIRCumule: 0,
    prelevementsSociauxCumules: 0,
    impotEtrangerCumule: 0,
    economieCsgDeductibleCumulee: 0,
    fiscaliteCumulee: 0,
    revenusNetsCumules: 0,
  };
}

function addYear(acc: Accumulator, annee: number, revenuBrut: number, inputs: ComparatorInputs): void {
  const tax = computeIncomeTax(revenuBrut, inputs);
  acc.flux.push({ annee, ...tax });
  acc.revenusBrutsCumules += tax.revenuBrut;
  acc.impotIRCumule += tax.impotIR;
  acc.prelevementsSociauxCumules += tax.prelevementsSociaux;
  acc.impotEtrangerCumule += tax.impotEtranger;
  acc.economieCsgDeductibleCumulee += tax.economieCsgDeductible;
  acc.fiscaliteCumulee += tax.fiscalite;
  acc.revenusNetsCumules += tax.revenuNet;
}

function partValue(valeurPPInitiale: number, inputs: ComparatorInputs, years: number): number {
  return valeurPPInitiale * Math.pow(1 + inputs.revalorisationPct / 100, years);
}

function averages(acc: Accumulator, anneesPerception: number) {
  if (anneesPerception <= 0) {
    return { revenusBrutsAnnuelsMoyens: 0, fiscaliteAnnuelleMoyenne: 0, revenusNetsAnnuelsMoyens: 0, revenusNetsMensuelsMoyens: 0 };
  }
  const revenusNetsAnnuelsMoyens = acc.revenusNetsCumules / anneesPerception;
  return {
    revenusBrutsAnnuelsMoyens: acc.revenusBrutsCumules / anneesPerception,
    fiscaliteAnnuelleMoyenne: acc.fiscaliteCumulee / anneesPerception,
    revenusNetsAnnuelsMoyens,
    revenusNetsMensuelsMoyens: revenusNetsAnnuelsMoyens / 12,
  };
}

function buildCashflows(capitalInvesti: number, flux: YearFlow[], horizon: number, exitAmount: number): number[] {
  const cashflows = new Array<number>(horizon + 1).fill(0);
  cashflows[0] = -capitalInvesti;
  for (const f of flux) if (f.annee >= 1 && f.annee <= horizon) cashflows[f.annee] += f.revenuNet;
  cashflows[horizon] += exitAmount;
  return cashflows;
}

function undetermined(reason: IrrReason, message: string): IrrResult {
  return { status: 'indetermine', ratePct: null, reason, message };
}

function computePleinePropriete(inputs: ComparatorInputs): StrategyResult {
  const { capitalInvesti, valeurPPInitiale } = computeStartingAmounts(inputs).pleine_propriete;
  const H = inputs.horizon;
  const acc = emptyAccumulator();
  for (let t = 1; t <= H; t++) {
    const facteurDelai = t === 1 ? 1 - inputs.delaiJouissanceMois / 12 : 1;
    addYear(acc, t, partValue(valeurPPInitiale, inputs, t - 1) * (inputs.tauxDistributionPct / 100) * facteurDelai, inputs);
  }
  const valeurTheoriqueHorizon = partValue(valeurPPInitiale, inputs, H);
  const capitalNetRevente = valeurTheoriqueHorizon * (1 - inputs.ecartSouscriptionRetraitPct / 100);
  const plusValue = computeCapitalGainTax({ prixCession: capitalNetRevente, prixAcquisition: capitalInvesti, anneesDetention: H });
  const cashflows = buildCashflows(capitalInvesti, acc.flux, H, capitalNetRevente);
  const cashflowsApresPV = buildCashflows(capitalInvesti, acc.flux, H, capitalNetRevente - plusValue.total);

  return {
    strategy: 'pleine_propriete',
    label: STRATEGY_LABELS.pleine_propriete,
    objectif: STRATEGY_OBJECTIVES.pleine_propriete,
    status: 'ok',
    capitalInvesti,
    valeurPPInitiale,
    clePct: 100,
    decotePct: null,
    decoteMontant: null,
    dureeDemembrement: null,
    anneesPerception: H,
    ...accumulatorTotals(acc),
    ...averages(acc, H),
    revenusApresRemembrement: null,
    valeurTheoriqueHorizon,
    capitalNetRevente,
    plusValue,
    plusValueSansTolerance: null,
    capitalNetApresImpotPV: capitalNetRevente - plusValue.total,
    gainNetGlobal: acc.revenusNetsCumules + capitalNetRevente - capitalInvesti,
    gainNetApresImpotPV: acc.revenusNetsCumules + capitalNetRevente - plusValue.total - capitalInvesti,
    tri: computeIrr(cashflows),
    triApresImpotPV: computeIrr(cashflowsApresPV),
    flux: acc.flux,
    cashflows,
    notes: [],
  };
}

function computeNuePropriete(inputs: ComparatorInputs): StrategyResult {
  const { capitalInvesti, valeurPPInitiale, clePct } = computeStartingAmounts(inputs).nue_propriete;
  const H = inputs.horizon;
  const D = inputs.dureeDemembrement;
  const acc = emptyAccumulator();
  const decotePct = round2(100 - clePct);
  const decoteMontant = valeurPPInitiale - capitalInvesti;

  // Revenus potentiels la 1re année après remembrement (affichés même si l'horizon s'arrête au terme).
  const brutApres = partValue(valeurPPInitiale, inputs, D) * (inputs.tauxDistributionPct / 100);
  const taxApres = computeIncomeTax(brutApres, inputs);
  const revenusApresRemembrement = {
    brutsAnnuels: brutApres,
    netsAnnuels: taxApres.revenuNet,
    netsMensuels: taxApres.revenuNet / 12,
  };

  const base = {
    strategy: 'nue_propriete' as const,
    label: STRATEGY_LABELS.nue_propriete,
    objectif: STRATEGY_OBJECTIVES.nue_propriete,
    capitalInvesti,
    valeurPPInitiale,
    clePct,
    decotePct,
    decoteMontant,
    dureeDemembrement: D,
    revenusApresRemembrement,
  };

  if (H < D) {
    const msg = `Horizon (${H} an${H > 1 ? 's' : ''}) antérieur au remembrement (${D} ans) : la nue-propriété n’est pas encore reconstituée et n’a pas de prix de revente observable. Allongez l’horizon jusqu’au terme du démembrement.`;
    return {
      ...base,
      status: 'avant_remembrement',
      anneesPerception: 0,
      ...accumulatorTotals(acc),
      ...averages(acc, 0),
      valeurTheoriqueHorizon: null,
      capitalNetRevente: null,
      plusValue: null,
      plusValueSansTolerance: null,
      capitalNetApresImpotPV: null,
      gainNetGlobal: null,
      gainNetApresImpotPV: null,
      tri: undetermined('horizon_avant_remembrement', msg),
      triApresImpotPV: undetermined('horizon_avant_remembrement', msg),
      flux: acc.flux,
      cashflows: buildCashflows(capitalInvesti, [], H, 0),
      notes: [msg],
    };
  }

  // Aucun revenu pendant le démembrement, puis revenus sans délai de jouissance après remembrement.
  for (let t = D + 1; t <= H; t++) {
    addYear(acc, t, partValue(valeurPPInitiale, inputs, t - 1) * (inputs.tauxDistributionPct / 100), inputs);
  }
  const anneesPerception = H - D;
  const valeurTheoriqueHorizon = partValue(valeurPPInitiale, inputs, H);
  const capitalNetRevente = valeurTheoriqueHorizon * (1 - inputs.ecartSouscriptionRetraitPct / 100);
  // Tolérance BOFiP (BOI-RFPI-PVI-20-10-20-10 § 220) : prix d'acquisition = valeur de la pleine propriété
  // à la date d'entrée de la nue-propriété dans le patrimoine, l'usufruit s'étant éteint.
  const plusValue = computeCapitalGainTax({ prixCession: capitalNetRevente, prixAcquisition: valeurPPInitiale, anneesDetention: H });
  const plusValueSansTolerance = computeCapitalGainTax({ prixCession: capitalNetRevente, prixAcquisition: capitalInvesti, anneesDetention: H });
  const cashflows = buildCashflows(capitalInvesti, acc.flux, H, capitalNetRevente);
  const cashflowsApresPV = buildCashflows(capitalInvesti, acc.flux, H, capitalNetRevente - plusValue.total);

  return {
    ...base,
    status: 'ok',
    anneesPerception,
    ...accumulatorTotals(acc),
    ...averages(acc, anneesPerception),
    valeurTheoriqueHorizon,
    capitalNetRevente,
    plusValue,
    plusValueSansTolerance,
    capitalNetApresImpotPV: capitalNetRevente - plusValue.total,
    gainNetGlobal: acc.revenusNetsCumules + capitalNetRevente - capitalInvesti,
    gainNetApresImpotPV: acc.revenusNetsCumules + capitalNetRevente - plusValue.total - capitalInvesti,
    tri: computeIrr(cashflows),
    triApresImpotPV: computeIrr(cashflowsApresPV),
    flux: acc.flux,
    cashflows,
    notes: [],
  };
}

function computeUsufruit(inputs: ComparatorInputs): StrategyResult {
  const { capitalInvesti, valeurPPInitiale, clePct } = computeStartingAmounts(inputs).usufruit;
  const H = inputs.horizon;
  const Du = inputs.dureeUsufruit;
  const acc = emptyAccumulator();
  const lastYear = Math.min(H, Du);
  for (let t = 1; t <= lastYear; t++) {
    const facteurDelai = t === 1 ? 1 - inputs.delaiJouissanceMois / 12 : 1;
    addYear(acc, t, partValue(valeurPPInitiale, inputs, t - 1) * (inputs.tauxDistributionPct / 100) * facteurDelai, inputs);
  }
  const base = {
    strategy: 'usufruit' as const,
    label: STRATEGY_LABELS.usufruit,
    objectif: STRATEGY_OBJECTIVES.usufruit,
    capitalInvesti,
    valeurPPInitiale,
    clePct,
    decotePct: null,
    decoteMontant: null,
    dureeDemembrement: Du,
    anneesPerception: lastYear,
    revenusApresRemembrement: null,
    plusValue: null,
    plusValueSansTolerance: null,
    flux: acc.flux,
    ...accumulatorTotals(acc),
    ...averages(acc, lastYear),
  };

  if (H < Du) {
    const msg = `Horizon (${H} an${H > 1 ? 's' : ''}) antérieur à l’extinction de l’usufruit (${Du} ans) : les ${Du - H} années de revenus restantes ne sont pas valorisées. Le TRI se lit sur la durée complète de l’usufruit.`;
    return {
      ...base,
      status: 'usufruit_en_cours',
      valeurTheoriqueHorizon: null,
      capitalNetRevente: null,
      capitalNetApresImpotPV: null,
      gainNetGlobal: null,
      gainNetApresImpotPV: null,
      tri: undetermined('droits_non_valorises', msg),
      triApresImpotPV: undetermined('droits_non_valorises', msg),
      cashflows: buildCashflows(capitalInvesti, acc.flux, H, 0),
      notes: [msg],
    };
  }

  const cashflows = buildCashflows(capitalInvesti, acc.flux, H, 0);
  const tri = computeIrr(cashflows);
  return {
    ...base,
    status: 'ok',
    valeurTheoriqueHorizon: 0,
    capitalNetRevente: 0,
    capitalNetApresImpotPV: 0,
    gainNetGlobal: acc.revenusNetsCumules - capitalInvesti,
    gainNetApresImpotPV: acc.revenusNetsCumules - capitalInvesti,
    tri,
    triApresImpotPV: tri,
    cashflows,
    notes: [],
  };
}

function accumulatorTotals(acc: Accumulator) {
  return {
    revenusBrutsCumules: acc.revenusBrutsCumules,
    impotIRCumule: acc.impotIRCumule,
    prelevementsSociauxCumules: acc.prelevementsSociauxCumules,
    impotEtrangerCumule: acc.impotEtrangerCumule,
    economieCsgDeductibleCumulee: acc.economieCsgDeductibleCumulee,
    fiscaliteCumulee: acc.fiscaliteCumulee,
    revenusNetsCumules: acc.revenusNetsCumules,
  };
}

// ============================================================================
// POINT D'ENTRÉE
// ============================================================================

export function computeComparison(raw: Partial<ComparatorInputs>): ComparisonResult {
  const { inputs, corrections } = sanitizeInputs(raw);
  const pleinePropriete = computePleinePropriete(inputs);
  const nuePropriete = computeNuePropriete(inputs);
  const usufruit = inputs.usufruitActive ? computeUsufruit(inputs) : null;
  const strategies = [pleinePropriete, nuePropriete, ...(usufruit ? [usufruit] : [])];
  return { inputs, corrections, strategies, pleinePropriete, nuePropriete, usufruit };
}

// ============================================================================
// DONNÉES DÉRIVÉES POUR LES GRAPHIQUES (même source que cartes et tableau)
// ============================================================================

export interface ChartDatum {
  key: string;
  label: string;
  /** Valeur par stratégie ; null = non modélisé (aucune barre, mention explicite). */
  values: Partial<Record<StrategyId, number | null>>;
}

export function buildCapitalChartData(result: ComparisonResult): ChartDatum[] {
  const pick = (fn: (s: StrategyResult) => number | null) =>
    Object.fromEntries(result.strategies.map((s) => [s.strategy, fn(s)])) as Partial<Record<StrategyId, number | null>>;
  return [
    { key: 'capitalInvesti', label: 'Capital investi', values: pick((s) => s.capitalInvesti) },
    { key: 'valeurTheoriqueHorizon', label: 'Valeur théorique des droits à l’horizon', values: pick((s) => s.valeurTheoriqueHorizon) },
    { key: 'capitalNetRevente', label: 'Capital net estimé si revente', values: pick((s) => s.capitalNetRevente) },
  ];
}

export function buildResultChartData(result: ComparisonResult): ChartDatum[] {
  const pick = (fn: (s: StrategyResult) => number | null) =>
    Object.fromEntries(result.strategies.map((s) => [s.strategy, fn(s)])) as Partial<Record<StrategyId, number | null>>;
  return [
    { key: 'capitalInvesti', label: 'Capital initial investi', values: pick((s) => s.capitalInvesti) },
    { key: 'revenusNetsCumules', label: 'Revenus nets cumulés', values: pick((s) => s.revenusNetsCumules) },
    { key: 'capitalNetRevente', label: 'Capital net final estimé', values: pick((s) => s.capitalNetRevente) },
    { key: 'gainNetGlobal', label: 'Gain ou perte nette', values: pick((s) => s.gainNetGlobal) },
  ];
}

// ============================================================================
// FORMATAGE (aucune sortie « NaN » ou « Infinity »)
// ============================================================================

const NBSP = ' ';

export function formatEuro(value: number | null | undefined, options: { signed?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  const abs = Math.abs(rounded).toLocaleString('fr-FR', { maximumFractionDigits: 0 });
  const sign = rounded < 0 ? '−' : options.signed && rounded > 0 ? '+' : '';
  return `${sign}${abs}${NBSP}€`;
}

export function formatPct(value: number | null | undefined, digits = 2, options: { signed?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const fixed = Math.abs(value).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const isZero = Number(Math.abs(value).toFixed(digits)) === 0;
  const sign = !isZero && value < 0 ? '−' : options.signed && !isZero && value > 0 ? '+' : '';
  return `${sign}${fixed}${NBSP}%`;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
