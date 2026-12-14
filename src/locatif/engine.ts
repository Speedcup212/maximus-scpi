import { law, Losses, sale } from "./fiscal.ts";
export const defaults = {
  capital: 50000,
  total: 200000,
  credit: 1,
  years: 15,
  tmi: 30,
  rate: 3.5,
  term: 20,
  insurance: 0.25,
  file: 500,
  guarantee: 1500,
  equal: 0,
  budget: 600,
  alternative: 2,
  bare: 5,
  furnished: 6,
  distribution: 5,
  notary: 7.5,
  agency: 0,
  works: 0,
  deduct: 0,
  energy: 0,
  otherRent: 0,
  global: 30000,
  vacancy: 4,
  unpaid: 1,
  pno: 120,
  gli: 2,
  tax: 1100,
  housingBare: 0,
  housingFurnished: 0,
  housingRecurring: 0,
  condo: 600,
  maintenance: 400,
  reserve: 300,
  management: 6,
  growth: 1,
  appreciation: 1,
  exit: 4,
  furniture: 5000,
  renew: 3500,
  life: 8,
  cfe: 350,
  accountant: 500,
  extra: 0,
  land: 15,
  structure: 70,
  long: 50,
  short: 20,
  workLife: 15,
  otherBic: 0,
  professional: 45000,
  prior: 0,
  previous: 0,
  priceGrowth: 0,
  divGrowth: 0,
  spread: 9,
  fee: 0,
  wait: 4,
  france: 60,
  local: 15,
  creditShare: 60,
  residual: 10,
  effective: 8,
  bareMicro: 0,
  bicMicro: 0,
};
export type Inputs = typeof defaults;
export type Fund = {
  name: string;
  price: number;
  withdraw: number;
  delay: number;
  france: number;
  minimum: number;
  weight: number;
};
export const names = ["Location nue", "LMNP", "SCPI"];
export function irr(flows: number[]) {
  // En cas de changements multiples du signe des flux, ne pas annoncer un TRI unique.
  const nonzero = flows.filter((x) => Math.abs(x) > 1e-8);
  if (nonzero.filter((x, i) => i > 0 && x * nonzero[i - 1] < 0).length !== 1)
    return null;
  let lo = -0.9999,
    hi = 1;
  const npv = (r: number) =>
    flows.reduceRight((sum, x) => sum / (1 + r) + x, 0);
  while (npv(hi) > 0 && hi < 1024) hi *= 2;
  if (npv(lo) < 0 || npv(hi) > 0) return null;
  for (let i = 0; i < 90; i++) {
    const m = (lo + hi) / 2;
    if (npv(m) > 0) lo = m;
    else hi = m;
  }
  return 50 * (lo + hi);
}
export function finance(p: Inputs, k: number) {
  const total = p.credit ? p.total : p.capital;
  const debt = total - p.capital;
  const fees = p.credit ? p.file + p.guarantee : 0;
  const price =
    k === 2
      ? total - fees
      : (total - fees - p.agency - p.works - (k === 1 ? p.furniture : 0)) /
        (1 + p.notary / 100);
  return { price, debt, fees };
}
export function project(
  p: Inputs,
  k: number,
  funds: Fund[] = [],
  stress = false,
) {
  // Chocs de niveau uniques maintenus sur tout l’horizon, sans cumul annuel.
  const marketFactor = stress ? 0.85 : 1;
  const vacancy = stress ? Math.min(100, p.vacancy * 2) : p.vacancy;
  const lm = k === 1,
    sc = k === 2,
    micro = lm ? p.bicMicro : !sc && p.bareMicro;
  const { price, debt, fees } = finance(p, k);
  if (price <= 0 || debt < 0 || (p.credit && debt === 0))
    throw Error("Vérifiez le coût du projet, les frais et l’apport.");
  if (!sc && (p.deduct > p.works || p.energy > p.deduct))
    throw Error(
      "Les travaux énergétiques doivent être inclus dans les dépenses déductibles, elles-mêmes comprises dans les travaux.",
    );
  const rate = p.rate / 1200,
    months = p.term * 12;
  const installment = rate
    ? (debt * rate) / (1 - (1 + rate) ** -months)
    : debt / months;
  const lots = sc
    ? funds.map((f) => {
        const units = Math.floor((price * f.weight) / 100 / f.price);
        if (!units || units * f.price < f.minimum)
          throw Error("Minimum non atteint pour " + f.name);
        return { ...f, amount: units * f.price, units };
      })
    : [];
  if (
    lots.length &&
    Math.abs(lots.reduce((a, f) => a + f.weight, 0) - 100) > 0.001
  )
    throw Error("La somme des pondérations doit atteindre 100 %.");
  const invested = lots.length ? lots.reduce((a, f) => a + f.amount, 0) : price;
  const unused = price - invested;
  const frenchShare = lots.length
    ? lots.reduce((a, f) => a + (f.amount * f.france) / 100, 0) / invested
    : p.france / 100;
  const withdrawal = lots.length
    ? lots.reduce((a, f) => a + f.withdraw * f.units, 0)
    : invested * (1 - p.spread / 100);
  const building =
    (price * (1 + p.notary / 100) + p.agency) * (1 - p.land / 100);
  let balance = debt,
    amortProperty = 0,
    amortFurniture = 0,
    usedProperty = 0,
    netSum = 0,
    effort = 0,
    taxes = 0,
    side = 0,
    cashSum = 0,
    held = 0;
  const losses = new Losses(),
    rows = [],
    history = [p.prior, p.previous],
    flows = [-p.capital];
  const reliefs: number[] = [];
  for (let y = 1; y <= p.years; y++) {
    let interest = 0,
      principal = 0,
      insurance = 0;
    for (let i = 1; i <= 12 && balance > 0; i++) {
      const due = balance * rate;
      const paid =
        (y - 1) * 12 + i >= months
          ? balance
          : Math.min(balance, installment - due);
      balance -= paid;
      interest += due;
      principal += paid;
      insurance += (debt * p.insurance) / 1200;
    }
    const payment = interest + principal + insurance;
    const rent =
      ((price * (lm ? p.furnished : p.bare)) / 100) *
      (1 + p.growth / 100) ** (y - 1);
    const collected =
      rent * (stress ? 0.9 : 1) * (1 - vacancy / 100) * (1 - p.unpaid / 100);
    const dist =
      (stress ? 0.8 : 1) *
      (p.distribution / 100) *
      (1 + p.divGrowth / 100) ** (y - 1);
    const active = (delay: number) => Math.max(0, Math.min(1, y - delay / 12));
    const payout = lots.length
      ? lots.reduce((a, f) => a + f.amount * active(f.delay) * dist, 0)
      : invested * dist * active(p.wait);
    const gross = sc ? payout : collected;
    const foreign = sc
      ? lots.length
        ? lots.reduce(
            (a, f) =>
              a + f.amount * active(f.delay) * dist * (1 - f.france / 100),
            0,
          )
        : gross * (1 - p.france / 100)
      : 0;
    const expenses = sc
      ? 0
      : (stress ? 1.2 : 1) *
        (p.pno +
          p.tax +
          p.condo +
          p.maintenance +
          (gross * (p.management + p.gli)) / 100 +
          (lm ? (y > 1 ? p.cfe : 0) + p.accountant + p.extra : 0));
    const provision = sc ? 0 : p.reserve;
    held += provision;
    const replacement = lm && y % p.life === 0 && y < p.years ? p.renew : 0;
    // Décaissement personnel saisi sur avis, hors charges fiscalement déduites.
    const housingTax =
      sc || (y > 1 && !p.housingRecurring)
        ? 0
        : lm
          ? p.housingFurnished
          : p.housingBare;
    const before = gross - expenses - housingTax;
    const loanCost = interest + insurance + (y === 1 ? fees : 0);
    let base = 0,
      relief = 0,
      amort = 0,
      deductible = 0;
    if (lm) {
      const receipts = gross + p.otherBic;
      if (receipts > law.professional && receipts > p.professional)
        throw Error(
          "Risque de passage en LMP dès l’année " +
            y +
            " • projection LMNP suspendue. Vérifiez les recettes du foyer, charges comprises.",
        );
      if (micro && history.slice(-2).every((x) => x > law.microB))
        throw Error(
          "Micro-BIC hors seuil en année " + y + " • choisissez le réel.",
        );
      history.push(receipts);
      if (micro)
        base = Math.max(
          0,
          gross - Math.max(law.minAllowance, gross * (1 - law.taxableB)),
        );
      else {
        deductible = expenses + loanCost;
        const result = gross - deductible;
        amortProperty +=
          building *
            ((y <= p.long ? p.structure / 100 / p.long : 0) +
              (y <= p.short ? (1 - p.structure / 100) / p.short : 0)) +
          (y <= p.workLife ? p.works / p.workLife : 0);
        amortFurniture += (y <= p.life ? p.furniture : p.renew) / p.life;
        const property = Math.min(amortProperty, Math.max(0, result));
        const movable = Math.min(
          amortFurniture,
          Math.max(0, result - property),
        );
        amort = property + movable;
        amortProperty -= property;
        usedProperty += property;
        amortFurniture -= movable;
        base = losses.apply(y, result - amort);
      }
    } else if (micro) {
      if (gross + p.otherRent > law.microF)
        throw Error(
          "Micro-foncier hors seuil en année " + y + " • choisissez le réel.",
        );
      base = gross * law.taxableF;
    } else {
      const domestic = gross - foreign;
      deductible =
        expenses +
        (sc ? loanCost * (gross ? domestic / gross : frenchShare) : loanCost) +
        (y === 1 && !sc ? p.deduct : 0);
      const deficit = Math.max(0, deductible - domestic);
      relief = sc
        ? 0
        : Math.min(
            p.global,
            deficit,
            Math.max(0, deficit - Math.max(0, loanCost - gross)),
            y === 1
              ? Math.min(law.energy, law.deficit + p.energy)
              : law.deficit,
          );
      base = losses.apply(y, domestic - deductible + relief);
    }
    reliefs.push((relief * p.tmi) / 100);
    const local = (foreign * p.local) / 100;
    const foreignIR =
      (Math.max(0, foreign - (sc && gross ? (loanCost * foreign) / gross : 0)) *
        (p.creditShare * p.residual + (100 - p.creditShare) * p.effective)) /
      10000;
    const ir = ((base - relief) * p.tmi) / 100 + foreignIR;
    const social = base * (lm ? law.bic : law.foncier);
    const net = before - ir - social - local;
    const cash = net - payment - replacement - provision;
    netSum += net;
    effort += Math.max(0, -cash);
    cashSum += cash;
    taxes += ir + social + local + housingTax;
    const budget = p.equal ? p.budget * 12 : 0;
    if (p.equal && cash + budget < -0.005)
      throw Error(
        "Budget insuffisant en année " +
          y +
          " • besoin de " +
          Math.ceil(-cash / 12) +
          " €/mois en moyenne.",
      );
    if (p.equal) side = side * (1 + p.alternative / 100) + cash + budget;
    flows.push(p.equal ? -budget : cash);
    const value =
      invested *
      marketFactor *
      (1 + (sc ? p.priceGrowth : p.appreciation) / 100) ** y;
    const selling = sc
      ? withdrawal * marketFactor * (1 + p.priceGrowth / 100) ** y
      : value;
    const exitCost = value - selling + (selling * (sc ? p.fee : p.exit)) / 100;
    const basis = sc
      ? invested
      : price +
        Math.max(price * law.purchase, (price * p.notary) / 100 + p.agency) +
        (y > 5 ? price * law.works : 0) -
        usedProperty;
    const gainTax = sale(value - exitCost - basis, y);
    // Cession avant la fin de l’engagement de location : reprise indicative des économies récentes.
    const clawback = reliefs.slice(-3).reduce((a, b) => a + b, 0);
    const equity = value - balance + unused + held;
    const liquid = equity - exitCost - gainTax - clawback;
    const final = liquid + side;
    if (p.equal && y === p.years && final < 0)
      throw Error("La sortie exige un apport au-delà du budget disponible.");
    const gain = final - p.capital + (p.equal ? -budget * y : cashSum);
    rows.push({
      Année: y,
      Brut: gross,
      Charges: expenses + housingTax,
      "Dont taxe d’habitation": housingTax,
      Provision: provision,
      Mobilier: replacement,
      AvantIR: before,
      Déductible: deductible,
      Amortissement: amort,
      ReportAmort: amortProperty + amortFurniture,
      Déficits: losses.balance,
      Imputation: relief,
      Base: base,
      IR: ir,
      PS: social,
      Étranger: local,
      Net: net,
      NetCumulé: netSum,
      Intérêts: interest,
      Assurance: insurance,
      Capital: principal,
      Dette: balance,
      Mensualité: payment / 12,
      Flux: cash,
      Mensuel: cash / 12,
      EffortAnnuel: Math.max(0, -cash),
      Effort: effort,
      Fiscalité: taxes,
      Valeur: value,
      Patrimoine: equity,
      Sortie: exitCost,
      ImpôtPV: gainTax,
      Reprise: clawback,
      Récupérable: liquid,
      Placement: side,
      Total: final,
      Gain: gain,
    });
  }
  const last = rows[rows.length - 1];
  flows[flows.length - 1] += last.Total;
  return {
    rows,
    last,
    lots,
    unused,
    invested,
    debt,
    tri: irr(flows),
    roi:
      (last.Gain / (p.capital + (p.equal ? p.budget * 12 * p.years : effort))) *
      100,
  };
}
