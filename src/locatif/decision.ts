import {
  annualRent,
  finance,
  project,
  headings,
  column,
  type Fund,
  type Inputs,
} from "./engine.ts";
export type Outcome = ReturnType<typeof project> | string;
const euro = (x: number) => Math.round(x).toLocaleString("fr-FR") + " €";
// Recherche sur une grille, puis affinage de la dernière transition.
// Aucun franchissement n'est déduit à travers un scénario fiscal hors périmètre.
function edge(
  max: number,
  test: (x: number) => boolean,
  first = false,
  low = 0,
) {
  let pass: number | undefined, fail: number | undefined;
  for (let i = 0; i <= 72; i++) {
    const x = low + ((max - low) * (first ? i : 72 - i)) / 72;
    if (test(x)) {
      pass = x;
      break;
    }
    fail = x;
  }
  if (pass === undefined) return "Aucun point admissible";
  if (fail === undefined) return (first ? "≤ " : "≥ ") + euro(pass);
  let a = pass,
    b = fail;
  for (let i = 0; i < 18; i++) {
    const m = (a + b) / 2;
    if (test(m)) a = m;
    else b = m;
  }
  return "≈ " + euro(first ? Math.ceil(a) : Math.floor(a));
}
export function limits(
  p: Inputs,
  funds: Fund[],
  stress: boolean,
  results: Outcome[],
  available: number,
  cushion: number,
) {
  if (![available, cushion].every((x) => Number.isFinite(x) && x >= 0))
    throw Error("Budget et réserve requis.");
  const output: string[][] = [];
  function run(k: number, values: Partial<Inputs>) {
    try {
      return project({ ...p, ...values }, k, funds, stress);
    } catch {
      return null;
    }
  }
  const sc = results[2];
  for (let k = 0; k < 3; k++) {
    const name = headings(p)[k],
      r = results[k];
    if (k === 2 && typeof sc === "string" && !sc.includes("Budget")) continue;
    const max = Math.min(1e8, Math.max(3 * p.total, p.capital * 2, 500000));
    const affordable = (x: number) => {
      const candidate = run(k, { total: x, credit: 1, equal: 0 });
      if (!candidate) return false;
      let running = cushion;
      for (const m of candidate.monthly) {
        running += available + m.Flux;
        if (running < -0.005) return false;
      }
      return candidate.last.Total >= 0;
    };
    if (p.credit)
      output.push([
        name,
        "Projet finançable sur les flux, frais inclus",
        edge(max, affordable, false, p.capital + 1),
      ]);
    if (k === 2 || typeof r === "string" || typeof sc === "string") continue;
    const lm = column(p, k) === 1,
      key = lm ? "rentLM" : "rentBare",
      lock = lm ? "lockLM" : "lockBare";
    const rent = annualRent(p, column(p, k)) / 12;
    const g = (v: Partial<Inputs>) => {
      const x = run(k, { [key]: rent, [lock]: 1, ...v });
      return !!x && x.last.Gain >= sc.last.Gain;
    };
    output.push([
      name,
      "Loyer HC / mois pour égaler les SCPI",
      edge(Math.max(3000, 3 * rent), (x) => g({ [key]: x }), true),
    ]);
    const fees =
      finance(p, k).fees +
      p.agency +
      p.works +
      (p.same || lm ? p.furniture : 0);
    output.push([
      name,
      "Prix maximal hors frais à loyer fixé",
      p.credit
        ? edge(
            max,
            (x) => g({ total: x * (1 + p.notary / 100) + fees }),
            false,
            Math.max(1, (p.capital - fees + 1) / (1 + p.notary / 100)),
          )
        : edge(
            (p.capital - fees) / (1 + p.notary / 100),
            (x) => g({ capital: x * (1 + p.notary / 100) + fees }),
            false,
            1,
          ),
    ]);
    const vacancy = Array.from({ length: 13 }, (_, i) => 12 - i).find((n) =>
      g({ vacancy: (n * 100) / 12, agencyVacancy: (n * 100) / 12 }),
    );
    output.push([
      name,
      "Vacance annuelle maximale face aux SCPI",
      vacancy === undefined ? "Déjà sous la cible" : vacancy + " mois",
    ]);
    output.push([
      name,
      "Travaux supplémentaires en an 1 à prix fixe",
      p.credit
        ? edge(Math.max(p.total, 50000), (x) =>
            g({ works: p.works + x, total: p.total + x }),
          )
        : edge(p.capital, (x) =>
            g({ works: p.works + x, capital: p.capital + x }),
          ),
    ]);
    const td = edge(
      2000,
      (x) => {
        const a = run(2, { distribution: x / 100 });
        return !!a && a.last.Gain >= r.last.Gain;
      },
      true,
    );
    output.push([
      name,
      "Distribution SCPI pour égaler ce logement",
      funds.some((f) => f.yieldRate != null)
        ? "Rétablir le taux commun"
        : td.includes("€")
          ? td.slice(0, 2) +
            (Number(td.slice(2).replace(/[^0-9]/g, "")) / 100).toFixed(2) +
            " %"
          : td,
    ]);
  }
  return output;
}
