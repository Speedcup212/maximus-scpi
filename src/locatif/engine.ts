import { law, Losses, sale, ifi, deductibleCSG } from "./fiscal.ts";
import { options, type Monthly, type Line } from "./options.ts";
export const defaults = {
  ...options,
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
  spread: 12,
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
export type Fund = Line & {
  name: string;
  price: number;
  withdraw: number;
  delay: number;
  france: number;
  minimum: number;
  weight: number;
};
export const names = ["Location nue", "LMNP", "SCPI"];
export function headings(p: Inputs) {
  return p.managementView
    ? [
        "Gestion directe",
        p.concierge ? "Conciergerie" : "Agence immobilière",
        "SCPI",
      ]
    : names;
}
export function column(p: Inputs, k: number) {
  return p.managementView && k !== 2 ? p.lease : k;
}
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
  const fees = p.credit ? p.file + p.guarantee : 0;
  const same = p.same && k !== 2;
  // Même logement : le mobilier est financé dans l'enveloppe la plus élevée.
  const cost = total - (same && k === 0 ? p.furniture : 0);
  const requested =
    p.credit && p.distinct ? (k === 1 ? p.downLM : k === 2 ? p.downSC : 0) : 0;
  const down = Math.min(cost, requested || p.capital);
  const debt = cost - down;
  const price =
    k === 2
      ? cost - fees
      : (cost - fees - p.agency - p.works - (k === 1 ? p.furniture : 0)) /
        (1 + p.notary / 100);
  const rate = p.distinct && k !== 0 ? (k === 1 ? p.rateLM : p.rateSC) : p.rate;
  const term = p.distinct && k !== 0 ? (k === 1 ? p.termLM : p.termSC) : p.term;
  const grace = p.credit
    ? p.distinct && k !== 0
      ? k === 1
        ? p.graceLM
        : p.graceSC
      : p.grace
    : 0;
  return {
    price,
    debt,
    fees,
    down,
    rate,
    term,
    grace,
    spare: p.capital - down,
  };
}
export function annualRent(p: Inputs, k: number) {
  return (k === 1 ? p.lockLM : p.lockBare)
    ? 12 * (k === 1 ? p.rentLM : p.rentBare)
    : (finance(p, k).price * (k === 1 ? p.furnished : p.bare)) / 100;
}
// Barème 2026 sur les revenus 2025, hors décote et plafonnement du quotient.
export const rates2026 = [0, 11, 30, 41, 45];
const ceilings = [11600, 29579, 84577, 181917];
export function bracket(income: number, parts: number) {
  return rates2026[ceilings.filter((limit) => income > limit * parts).length];
}
export function exampleIncome(tmi: number) {
  return [0, 20000, 40000, 100000, 200000][rates2026.indexOf(tmi)];
}
export function grossIR(income: number, parts: number) {
  return ceilings.reduce(
    (tax, limit, i) =>
      tax +
      (Math.max(0, income - limit * parts) *
        (rates2026[i + 1] - rates2026[i])) /
        100,
    0,
  );
}
export type Household = { income: number; parts: number };
export function validated(raw: Inputs): Inputs {
  const p = { ...raw };
  if (
    !rates2026.includes(p.tmi) ||
    (p.retire && !rates2026.includes(p.nextTmi))
  )
    throw Error("TMI autorisées : 0, 11, 30, 41 ou 45 %.");

  if (!p.credit)
    for (const key of [
      "total",
      "term",
      "rate",
      "insurance",
      "guarantee",
      "file",
      "ira",
      "grace",
      "distinct",
    ] as const)
      p[key] = defaults[key];
  if (
    ![0, 1].includes(p.lease) ||
    ![0, 1].includes(p.managementView) ||
    p.dpe > 7 ||
    p.inflation < -10
  )
    throw Error("Paramètres hors limites.");
  if (p.managementView && p.concierge) p.management = defaults.management;
  if (p.managementView && !p.lease) {
    p.lockLM = 0;
    p.furnished = defaults.furnished;
  }
  if (p.managementView && p.lease) {
    p.lockBare = 0;
    p.bare = defaults.bare;
  }
  if (!p.adjustVacancy) p.agencyVacancy = defaults.agencyVacancy;
  if (!p.concierge) p.serviceRate = defaults.serviceRate;
  if (!p.managementView) {
    p.serviceRate = defaults.serviceRate;
    p.serviceFixed = 0;
    p.serviceOnce = 0;
    p.agencyVacancy = defaults.agencyVacancy;
    p.delegatedHours = 0;
  }
  if (!p.distinct)
    for (const key of [
      "termLM",
      "termSC",
      "rateLM",
      "rateSC",
      "downLM",
      "downSC",
      "graceLM",
      "graceSC",
    ] as const)
      p[key] = defaults[key];
  if (!p.equal) p.budget = defaults.budget;
  if (!p.ifiOn) {
    p.wealth = 0;
    p.ifiShare = 100;
  }
  if (!p.retire) p.nextTmi = defaults.nextTmi;
  if (!p.useNext) p.globalNext = 0;
  if (!p.reinvest) p.netReinvest = defaults.netReinvest;
  if (p.managementView && !p.lease) p.refactured = 0;
  if (p.managementView && p.lease && !Number.isFinite(p.bare))
    p.bare = defaults.bare;
  if (p.managementView && !p.lease && !Number.isFinite(p.furnished))
    p.furnished = defaults.furnished;
  if (!p.lockLM) p.rentLM = 0;
  if (!p.lockBare) p.rentBare = 0;
  for (const [key, x] of Object.entries(p)) {
    const signed = [
      "growth",
      "appreciation",
      "divGrowth",
      "priceGrowth",
      "alternative",
      "index",
      "netReinvest",
      "inflation",
    ].includes(key);
    if (!Number.isFinite(x) || x > 1e8 || x < (signed ? -50 : 0))
      throw Error("Saisie à corriger • " + key);
    if (
      "bare furnished distribution insurance rate rateLM rateSC notary vacancy unpaid gli management growth appreciation exit land structure priceGrowth divGrowth spread fee france local residual effective creditShare alternative index netReinvest inflation ira ifiShare slippage taxRise tmi nextTmi"
        .split(" ")
        .includes(key) &&
      x > 100
    )
      throw Error("Pourcentage hors limites • " + key);
    if (
      "years term termLM termSC life long short workLife wait grace graceLM graceSC delaySale payEvery priorAge retire event1 event2 shockYear empty missed renovated switchBare switchLM exitYears rotation dpe"
        .split(" ")
        .includes(key) &&
      (!Number.isInteger(x) || x > 120)
    )
      throw Error("Durée ou choix invalide • " + key);
  }
  if (
    p.capital < 1 ||
    p.years < 5 ||
    p.years > 30 ||
    p.area <= 0 ||
    [p.term, p.termLM, p.termSC].some((t) => t < 1 || t > 40) ||
    Math.min(p.life, p.long, p.short, p.workLife, p.priorAge) < 1 ||
    p.priorAge > 10 ||
    p.wait > 36 ||
    p.management + p.gli > 100 ||
    p.agencyVacancy > 100 ||
    p.serviceRate > 100 ||
    p.empty + p.missed > 12 ||
    ![1, 3, 6, 12].includes(p.payEvery) ||
    p.taxRatio > 300 ||
    (p.credit && p.total <= p.capital)
  )
    throw Error("Vérifiez les durées, montants, frais et mois sans loyer.");
  if ([p.downLM, p.downSC].some((x) => x > p.capital))
    throw Error("Apport spécifique supérieur au capital disponible.");
  return p;
}
export function project(
  p: Inputs,
  k: number,
  funds: Fund[] = [],
  stress = false,
  household?: Household,
) {
  // Chocs de niveau uniques maintenus sur tout l’horizon, sans cumul annuel.
  const marketFactor = stress ? 0.85 : 1;
  p = validated(p);
  if (household) {
    const { income, parts } = household;
    if (
      !Number.isFinite(income) ||
      income < 0 ||
      income > 1e8 ||
      !Number.isInteger(4 * parts) ||
      parts < 1 ||
      parts > 30 ||
      bracket(income, parts) !== p.tmi
    )
      throw Error(
        "Vérifiez le revenu imposable, les parts fiscales et la TMI.",
      );
  }
  const direct = p.managementView && k === 0,
    delegated = p.managementView && k === 1;
  const service = delegated
    ? p.concierge
      ? p.serviceRate
      : p.management
    : direct
      ? 0
      : p.management;
  const time = k === 2 ? p.scHours : delegated ? p.delegatedHours : p.hours;
  if (delegated && p.adjustVacancy) p = { ...p, vacancy: p.agencyVacancy };
  k = column(p, k);
  if (![0, 1, 2].includes(k) || service + p.gli > 100)
    throw Error("Frais de gestion incompatibles.");
  const vacancy = stress ? Math.min(100, p.vacancy * 2) : p.vacancy;
  const lm = k === 1,
    sc = k === 2;
  const {
    price,
    debt,
    fees,
    grace,
    term,
    rate: nominal,
    down,
    spare,
  } = finance(p, k);
  if (price <= 0 || debt < 0 || grace >= term * 12)
    throw Error("Projet incompatible avec les frais ou le différé.");
  if (!sc && !lm && (p.deduct > p.works || p.energy > p.deduct))
    throw Error("Vérifiez la ventilation des travaux.");
  if (!lm && !sc && !p.bareMicro && p.switchBare > 0 && p.switchBare <= 3)
    throw Error("Option au réel foncier supposée engagée pour trois ans.");
  if (!sc && p.ceiling > 0 && annualRent(p, k) > p.ceiling * p.area * 12 + 0.01)
    throw Error("Loyer initial supérieur au plafond saisi. Vérifiez le bail.");
  const rate = nominal / 1200,
    months = term * 12;
  const principalAtStart = debt * (p.fullGrace ? (1 + rate) ** grace : 1);
  const installment = rate
    ? (principalAtStart * rate) /
      -Math.expm1(-(months - grace) * Math.log1p(rate))
    : debt / (months - grace);
  function paymentAt(i: number, b: number) {
    const accrued = b * rate,
      capitalized = i <= grace && p.fullGrace ? accrued : 0;
    const interest = accrued - capitalized;
    const principal =
      i <= grace
        ? 0
        : i >= months
          ? b
          : Math.max(0, Math.min(b, installment - interest));
    const insurance = b > 0 ? (debt * p.insurance) / 1200 : 0;
    return {
      interest,
      principal,
      insurance,
      capitalized,
      next: b - principal + capitalized,
      cost: interest + principal + insurance,
    };
  }
  const lots = sc
    ? funds.map((f) => {
        const units = Math.floor((price * f.weight) / 100 / f.price);
        if (
          !Number.isFinite(f.weight) ||
          f.weight <= 0 ||
          f.weight > 100 ||
          !(f.price > 0 && f.withdraw > 0) ||
          !Number.isFinite(f.delay) ||
          f.delay < 0 ||
          f.delay > 36 ||
          (f.yieldRate != null &&
            (!Number.isFinite(f.yieldRate) ||
              f.yieldRate < 0 ||
              f.yieldRate > 100)) ||
          (f.cadence != null && ![1, 3, 6, 12].includes(f.cadence))
        )
          throw Error("Vérifiez les paramètres de " + f.name);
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
  const monthly: Monthly[] = [];
  const globalLoss = new Losses();
  let prevCsg = 0,
    netCash = 0,
    peak = 0,
    worst = 0,
    costLoan = fees,
    realGain = -p.capital,
    sidePocket = 0,
    extraDelayCost = 0;

  let balance = debt,
    amortProperty = lm ? p.priorDep : 0,
    amortFurniture = 0,
    usedProperty = lm ? p.priorUsed : 0,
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
  if (!sc) losses.apply(1 - p.priorAge, -(lm ? p.priorLM : p.priorLand));
  const reliefs: number[] = [];
  for (let y = 1; y <= p.years; y++) {
    losses.apply(y, 0);
    const switchYear = lm ? p.switchLM : p.switchBare;
    const micro =
      !sc &&
      !!(lm ? p.bicMicro : p.bareMicro) !== !!(switchYear && y >= switchYear);
    const tmi = p.retire && y >= p.retire ? p.nextTmi : p.tmi;
    const opening = balance;
    const loan = Array.from({ length: 12 }, (_, m) => {
      const x = paymentAt((y - 1) * 12 + m + 1, balance);
      balance = x.next;
      return x;
    });
    const interest = loan.reduce((a, x) => a + x.interest, 0),
      insurance = loan.reduce((a, x) => a + x.insurance, 0),
      principal = loan.reduce((a, x) => a + x.principal, 0);
    costLoan +=
      interest + insurance + loan.reduce((a, x) => a + x.capitalized, 0);
    const payment = interest + insurance + principal;
    const cut = y === p.shockYear ? p.empty + p.missed : 0;
    const index = (1 + p.index / 100) ** (y - 1);
    const rent = annualRent(p, k) * (1 + p.growth / 100) ** (y - 1);
    const billed = lm
      ? p.refactured *
        (1 - vacancy / 100) *
        (1 - p.unpaid / 100) *
        (1 - cut / 12)
      : 0;
    const collected =
      rent *
      (stress ? 0.9 : 1) *
      (1 - vacancy / 100) *
      (1 - p.unpaid / 100) *
      (1 - cut / 12);
    const dist = (stress ? 0.8 : 1) * (1 + p.divGrowth / 100) ** (y - 1);
    const receiptsByMonth = Array<number>(12).fill(0);
    let creditGross = 0,
      exemptGross = 0,
      exemptTax = 0,
      foreign = 0,
      overseasTax = 0,
      overseasIR = 0;
    if (sc) {
      const lines = lots.length
        ? lots
        : [
            { amount: invested, delay: p.wait, france: p.france } as {
              amount: number;
              delay: number;
              france: number;
            } & Line,
          ];
      for (const line of lines) {
        const cadence = line.cadence ?? p.payEvery;
        const part =
          (line.amount * (line.yieldRate ?? p.distribution) * dist) / 1200;
        let accrued = 0,
          total = 0;
        for (let m = 1; m <= 12; m++) {
          const chunk =
            part * Math.min(1, Math.max(0, (y - 1) * 12 + m - line.delay));
          accrued += chunk;
          total += chunk;
          if (m % cadence === 0) {
            receiptsByMonth[m - 1] += accrued;
            accrued = 0;
          }
        }
        const amount = total * (1 - line.france / 100);
        foreign += amount;
        if (line.zones?.length) {
          for (const zone of line.zones) {
            if (
              ![zone.share, zone.local, zone.residual].every(
                (x) => Number.isFinite(x) && x >= 0 && x <= 100,
              )
            )
              throw Error("Fiscalité pays à vérifier");
            const base = (total * zone.share) / 100;
            overseasTax += (base * zone.local) / 100;
            if (household) {
              if (![0, 1, 2].includes(zone.method))
                throw Error("Vérifiez la convention fiscale.");
              const share =
                zone.method === 1
                  ? 1
                  : zone.method === 2
                    ? 0
                    : p.creditShare / 100;
              creditGross += base * share;
              exemptGross += base * (1 - share);
              exemptTax += (base * (1 - share) * zone.local) / 100;
              continue;
            }
            overseasIR +=
              (base *
                (zone.method
                  ? zone.residual
                  : p.effective +
                    ((p.residual - p.effective) * p.creditShare) / 100)) /
              100;
          }
        } else {
          overseasTax += (amount * p.local) / 100;
          creditGross += (amount * p.creditShare) / 100;
          exemptGross += amount * (1 - p.creditShare / 100);
          exemptTax += (amount * (1 - p.creditShare / 100) * p.local) / 100;
          overseasIR +=
            (amount *
              (p.creditShare * p.residual +
                (100 - p.creditShare) * p.effective)) /
            10000;
        }
      }
    } else if (cut < 12)
      for (let m = cut; m < 12; m++)
        receiptsByMonth[m] = (collected + billed) / (12 - cut);
    const gross = receiptsByMonth.reduce((a, b) => a + b, 0);
    const provider = sc
      ? 0
      : (collected * service) / 100 +
        (delegated
          ? p.serviceFixed * index + (y === 1 ? p.serviceOnce : 0)
          : 0);
    const expenses = sc
      ? 0
      : billed +
        (stress ? 1.2 : 1) *
          (index *
            (p.pno +
              p.tax *
                (1 + (p.shockYear && y >= p.shockYear ? p.taxRise / 100 : 0)) +
              p.condo +
              p.maintenance +
              (lm ? (y > 1 ? p.cfe : 0) + p.accountant + p.extra : 0) +
              (p.rotation && y % p.rotation === 0 ? p.relet : 0)) +
            provider +
            (collected * p.gli) / 100);
    const provision = sc ? 0 : p.reserve;
    const special = sc
      ? 0
      : (y === p.event1 ? p.amount1 : 0) +
        (y === p.event2 ? p.amount2 : 0) +
        (y === p.renovated ? p.energyCost : 0);
    const financed = Math.min(held, special);
    held += provision - financed;
    const replacement = lm && y % p.life === 0 && y < p.years ? p.renew : 0;
    // Décaissement personnel saisi sur avis, hors charges fiscalement déduites.
    const housingTax =
      sc || (y > 1 && !p.housingRecurring)
        ? 0
        : lm
          ? p.housingFurnished
          : p.housingBare;
    const before = gross - expenses - housingTax;
    const allowed =
      expenses -
      (delegated && !p.deductService ? provider * (stress ? 1.2 : 1) : 0);
    const loanCost = interest + insurance + (y === 1 ? fees : 0);
    let base = 0,
      relief = 0,
      amort = 0,
      deductible = 0;
    let globalAvailable = y > 1 && p.useNext ? p.globalNext : p.global;
    const priorGlobalUsed =
      globalAvailable - globalLoss.apply(y, globalAvailable, 6);
    globalAvailable -= priorGlobalUsed;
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
        deductible = allowed + loanCost;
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
      const domestic =
        Math.max(0, gross - foreign) * (sc ? p.taxRatio / 100 : 1);
      deductible =
        allowed +
        (sc
          ? loanCost * (gross ? Math.max(0, 1 - foreign / gross) : frenchShare)
          : loanCost) +
        (y === 1 && !sc ? p.deduct : 0);
      const deficit = Math.max(0, deductible - domestic);
      const eligible = sc
        ? 0
        : Math.min(
            deficit,
            Math.max(0, deficit - Math.max(0, loanCost - gross)),
            y === 1
              ? Math.min(law.energy, law.deficit + p.energy)
              : law.deficit,
          );
      relief = Math.min(globalAvailable, eligible);
      if (eligible > relief) globalLoss.apply(y, relief - eligible, 6);
      base = losses.apply(y, domestic - deductible + eligible);
    }
    // Incremental gross IR before tax credits. Legacy callers without a
    // household only supply a marginal rate.
    const incomeOutside = household
      ? p.retire && y >= p.retire
        ? exampleIncome(tmi) * household.parts
        : household.income
      : 0;
    const taxAt = (delta: number) => household
      ? grossIR(Math.max(0, incomeOutside + delta), household.parts)
      : delta * tmi / 100;
    const taxableDelta = base - priorGlobalUsed - relief;
    const netDelta = taxableDelta - (p.csg ? prevCsg : 0);
    reliefs.push(taxAt(netDelta + relief) - taxAt(netDelta));
    const local = overseasTax;
    let foreignIR =
      overseasIR *
      (gross ? Math.max(0, p.taxRatio / 100 - loanCost / gross) : 0);
    if (household && sc && foreign > 0) {
      // 8TK : base avant impôt local. Taux effectif : net de l’impôt étranger.
      // Le crédit égal à l’IR français et l’exonération laissent le taux
      // moyen mondial sur les seuls revenus domestiques. Impôt local payé une fois.
      const { parts } = household;
      const domestic = Math.max(0, incomeOutside + netDelta);
      const ratio = gross
        ? Math.max(0, p.taxRatio / 100 - loanCost / gross)
        : 0;
      const worldwide =
        domestic +
        creditGross * ratio +
        Math.max(0, exemptGross * ratio - exemptTax);
      foreignIR = worldwide
        ? Math.max(
            0,
            (grossIR(worldwide, parts) * domestic) / worldwide -
              grossIR(domestic, parts),
          )
        : 0;
    }
    const csgSaving = taxAt(taxableDelta) - taxAt(netDelta);
    prevCsg = base * deductibleCSG;
    const ir = taxAt(netDelta) - taxAt(0) + foreignIR;
    const social = base * (lm ? law.bic : law.foncier);
    const initialValue =
      invested *
      (y === 1 ? 1 : marketFactor) *
      (1 + (sc ? p.priceGrowth : p.appreciation) / 100) ** (y - 1);
    const propertyTax = p.ifiOn
      ? ifi(
          p.wealth +
            Math.max(0, initialValue - opening) * (sc ? p.ifiShare / 100 : 1),
        ) - ifi(p.wealth)
      : 0;
    const net = before - ir - social - local - propertyTax;
    const investedAgain = sc && p.reinvest ? Math.max(0, net - payment) : 0;
    sidePocket = sidePocket * (1 + p.netReinvest / 100) + investedAgain;
    const cash =
      net -
      payment -
      replacement -
      provision -
      special +
      financed -
      investedAgain;
    const annualBudget = p.equal ? p.budget * 12 : 0;
    let inYear = 0;
    loan.forEach((x, m) => {
      const out =
        (expenses + provision) / 12 +
        (m === 0 ? special - financed : 0) +
        (m === 11
          ? housingTax +
            replacement +
            ir +
            social +
            local +
            propertyTax +
            investedAgain
          : 0);
      const flux = receiptsByMonth[m] - out - x.cost;
      netCash += flux + annualBudget / 12;
      inYear += flux + annualBudget / 12;
      peak = Math.max(peak, -netCash);
      worst = Math.max(worst, -flux);
      monthly.push({
        Mois: (y - 1) * 12 + m + 1,
        Encaissement: receiptsByMonth[m],
        Sorties: out,
        Intérêts: x.interest,
        Capital: x.principal,
        Assurance: x.insurance,
        Échéance: x.cost,
        Dette: x.next,
        Flux: flux,
        Solde: netCash,
      });
    });
    if (p.equal) netCash -= inYear;
    netSum += net;
    effort += Math.max(0, -cash);
    cashSum += cash;
    taxes += ir + social + local + housingTax + propertyTax;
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
    const deflator = (1 + p.inflation / 100) ** y;
    realGain += (p.equal ? -budget : cash) / deflator;

    const value =
      invested *
      marketFactor *
      (1 + (sc ? p.priceGrowth : p.appreciation) / 100) ** y;
    const selling = sc
      ? withdrawal *
        (1 - p.slippage / 100) *
        marketFactor *
        (1 + p.priceGrowth / 100) ** y
      : value;
    const exitCost =
      value -
      selling +
      (selling *
        (sc ? (!p.exitYears || y <= p.exitYears ? p.fee : 0) : p.exit)) /
        100;
    const basis = sc
      ? invested
      : price +
        Math.max(price * law.purchase, (price * p.notary) / 100 + p.agency) +
        (y > 5 ? price * law.works : 0) -
        Math.max(0, usedProperty - p.adjustDep);
    const gainTax = sale(value - exitCost - basis, y);
    // Cession avant la fin de l’engagement de location : reprise indicative des économies récentes.
    const clawback = reliefs.slice(-3).reduce((a, b) => a + b, 0);
    const spareValue = spare * (1 + p.alternative / 100) ** y;
    const equity = value - balance + unused + held + spareValue + sidePocket;
    let exitDebt = balance,
      carry = 0;
    if (sc)
      for (let m = 1; m <= p.delaySale; m++) {
        const x = paymentAt(y * 12 + m, exitDebt);
        exitDebt = x.next;
        carry += x.interest + x.insurance + x.capitalized;
        if (y === p.years) {
          netCash -= x.cost;
          worst = Math.max(worst, x.cost);
          peak = Math.max(peak, -netCash);
          monthly.push({
            Mois: y * 12 + m,
            Encaissement: 0,
            Sorties: 0,
            Intérêts: x.interest,
            Capital: x.principal,
            Assurance: x.insurance,
            Échéance: x.cost,
            Dette: x.next,
            Flux: -x.cost,
            Solde: netCash,
          });
        }
      }
    const penalty = (exitDebt * p.ira) / 100;
    extraDelayCost = carry + penalty;
    const liquid = equity - exitCost - gainTax - clawback - extraDelayCost;
    const final = liquid + side;
    if (p.equal && y === p.years && final < 0)
      throw Error("La sortie exige un apport au-delà du budget disponible.");
    const gain = final - p.capital + (p.equal ? -budget * y : cashSum);
    rows.push({
      Année: y,
      RégimeMicro: Number(micro),
      TMI: tmi,
      IFI: propertyTax,
      ÉconomieCSG: csgSaving,
      ReportGlobal: globalLoss.balance,
      GlobalUtilisé: priorGlobalUsed,
      Travaux: special,
      RéserveUtilisée: financed,
      Replacé: sidePocket,
      ApportPlacé: spareValue,
      Portage: carry,
      Indemnité: penalty,
      GainRéel:
        realGain +
        final /
          (deflator * (1 + p.inflation / 100) ** (sc ? p.delaySale / 12 : 0)),
      PouvoirAchatNet: net / deflator,
      Brut: gross,
      Gestion: provider * (stress ? 1.2 : 1),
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
      Progressivité: foreignIR,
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
  const delay = sc ? p.delaySale : 0;
  const finalTotal = last.Total;
  flows[flows.length - 1] += finalTotal;
  const yearlyCash = rows.map((row) => row.Flux);
  const timeFlows = monthly.map((x, i) =>
    i < p.years * 12
      ? i % 12 === 11
        ? p.equal
          ? -p.budget * 12
          : yearlyCash[Math.floor(i / 12)]
        : 0
      : x.Flux,
  );
  const delayedPrincipal = last.Dette - monthly[monthly.length - 1].Dette;
  timeFlows[timeFlows.length - 1] +=
    finalTotal + delayedPrincipal + last.Portage;
  const monthlyRate = delay ? irr([-p.capital, ...timeFlows]) : null;
  const tri = delay
    ? monthlyRate === null
      ? null
      : 100 * ((1 + monthlyRate / 100) ** 12 - 1)
    : irr(flows);
  const realTri =
    tri === null ? null : 100 * ((1 + tri / 100) / (1 + p.inflation / 100) - 1);
  const breakEven = rows.find((r) => r.Gain >= 0)?.Année;
  if (!rows.every((row) => Object.values(row).every(Number.isFinite)))
    throw Error("Calcul impossible pour ces valeurs.");

  return {
    rows,
    last,
    lots,
    unused,
    invested,
    withdrawal: sc ? withdrawal : null,
    debt,
    tri,
    realTri,
    breakEven,
    monthly,
    peak,
    worst,
    down,
    spare,
    costLoan: costLoan + extraDelayCost,
    delay,
    economic: last.Gain - time * 12 * p.years * p.hourValue,
    managementCost: rows.reduce((a, b) => a + b.Gestion, 0),
    time,
    roi:
      (last.Gain / (p.capital + (p.equal ? p.budget * 12 * p.years : effort))) *
      100,
  };
}

// Cash flows are annual. Liquid proceeds already include unused initial
// capital and reserves, but exclude the fixed-budget savings account.
export function equalEffort(p: Inputs, results: ReturnType<typeof project>[]) {
  const budgets = results[0].rows.map((_, i) =>
    p.equal
      ? p.budget * 12
      : Math.max(0, ...results.map((r) => -r.rows[i].Flux)),
  );
  const savings = results.map((r) =>
    p.equal
      ? r.last.Placement
      : r.rows.reduce(
          (balance, year, i) =>
            balance * (1 + p.alternative / 100) + (budgets[i] + year.Flux),
          0,
        ),
  );
  return {
    contributions: budgets.reduce((sum, amount) => sum + amount, 0),
    savings,
    totals: results.map((r, i) => r.last.Récupérable + savings[i]),
  };
}

