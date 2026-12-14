// France, résident affilié en France. Sources et périmètre dans README.md.
export const law = {
  version: "14/12/2026 • V5",
  foncier: 0.172,
  bic: 0.186,
  microF: 15000,
  microB: 83600,
  taxableF: 0.7,
  taxableB: 0.5,
  minAllowance: 305,
  professional: 23000,
  deficit: 10700,
  energy: 21400,
  expiry: 10,
  pvIR: 0.19,
  pvPS: 0.172,
  purchase: 0.075,
  works: 0.15,
};
export function surtax(base: number) {
  if (base <= 50000) return 0;
  const tier = Math.min(5, Math.ceil(base / 50000) - 1);
  return (
    (base * (tier + 1)) / 100 -
    (Math.max(0, 50000 * tier + 10000 - base) * tier) / 20
  );
}
export function sale(profit: number, years: number) {
  const elapsed = Math.max(0, Math.min(16, years - 5));
  const irBase = Math.max(0, profit) * (years >= 22 ? 0 : 1 - elapsed * 0.06);
  const psBase =
    Math.max(0, profit) *
    (years >= 30
      ? 0
      : 1 -
        elapsed * 0.0165 -
        (years >= 22 ? 0.016 : 0) -
        Math.max(0, years - 22) * 0.09);
  return irBase * law.pvIR + psBase * law.pvPS + surtax(irBase);
}
export class Losses {
  buckets: { year: number; amount: number }[] = [];
  apply(year: number, income: number, expiry = law.expiry) {
    this.buckets = this.buckets.filter((b) => year - b.year <= expiry);
    if (income < 0) this.buckets.push({ year, amount: -income });
    let base = Math.max(income, 0);
    for (const b of this.buckets) {
      const used = Math.min(base, b.amount);
      base -= used;
      b.amount -= used;
    }
    return base;
  }
  get balance() {
    return this.buckets.reduce((a, b) => a + b.amount, 0);
  }
}

// CGI 977 • barème avant plafonnement et réductions, hors dettes particulières.
export function ifi(v: number) {
  if (v <= 1300000) return 0;
  const limits = [800000, 1300000, 2570000, 5000000, 10000000, Infinity];
  const amount = [0.005, 0.007, 0.01, 0.0125, 0.015].reduce(
    (a, r, i) => a + r * Math.max(0, Math.min(v, limits[i + 1]) - limits[i]),
    0,
  );
  return amount - (v < 1400000 ? 17500 - 0.0125 * v : 0);
}
export const deductibleCSG = 0.068;
