import type { Inputs } from "./engine.ts";

const cents = (n: number) => Math.round(n * 100);
export function apport(
  p: Inputs,
  price: number,
  notary: number,
  guarantee: number,
  fixed: boolean,
  file: number,
) {
  const furnished = p.managementView ? !!p.lease : !!p.same;
  const furniture = furnished ? p.furniture : 0;
  if (
    ![price, notary, guarantee, file, p.agency, p.works, furniture].every(
      (n) => Number.isFinite(n) && n >= 0 && n <= 1e8,
    ) ||
    price < 1 ||
    notary > 100 ||
    (!fixed && guarantee > 100)
  )
    return null;
  const loan = cents(price);
  const acquisition = Math.round((loan * notary) / 100);
  const security = fixed
    ? cents(guarantee)
    : Math.round((loan * guarantee) / 100);
  const cash =
    acquisition +
    security +
    cents(file) +
    cents(p.agency) +
    cents(p.works) +
    cents(furniture);
  if (cash < 100 || loan + cash > 1e10 || (p.same && loan <= cents(furniture)))
    return null;
  return {
    furnished,
    furniture,
    loan: loan / 100,
    acquisition: acquisition / 100,
    patch: {
      credit: 1,
      capital: cash / 100,
      total: (loan + cash) / 100,
      notary,
      file: cents(file) / 100,
      guarantee: security / 100,
      downLM: 0,
      downSC: 0,
    },
  };
}
