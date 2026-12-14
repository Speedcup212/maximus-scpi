import { defaults, validated, type Inputs } from "./engine.ts";
export type Rules = Record<
  string,
  { method: number; local: number; residual: number }
>;
export type Settings = {
  place: string;
  ids: number[];
  fundNames?: string[];
  weights: number[];
  real: boolean;
  profile: number;
  stablePrice?: boolean;
  stress: boolean;
  personal: Inputs;
  rates: Record<number, number>;
  cadence: Record<number, number>;
  rules: Rules;
  manual: string;
};
export function pack(s: Settings) {
  const partial = Object.fromEntries(
    Object.entries(s.personal).filter(
      ([k, v]) => k === "spread" || v !== defaults[k as keyof Inputs],
    ),
  );
  return btoa(
    Array.from(
      new TextEncoder().encode(JSON.stringify({ ...s, stablePrice: s.stablePrice ?? false, personal: partial })),
      (x) => String.fromCharCode(x),
    ).join(""),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}
export function unpack(raw: string, allowed: number[]): Settings {
  if (raw.length > 45000) throw Error("Lien trop long");
  const x = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
        c.charCodeAt(0),
      ),
    ),
  );
  const bad = () => {
    throw Error("Simulation invalide ou catalogue modifié.");
  };
  if (
    !x ||
    !x.personal ||
    !Array.isArray(x.ids) ||
    !Array.isArray(x.weights) ||
    x.ids.length !== x.weights.length ||
    x.ids.some((i: number) => !allowed.includes(i)) ||
    new Set(x.ids).size !== x.ids.length ||
    x.weights.some((v: number) => !Number.isFinite(v) || v < 0 || v > 100) ||
    ![0, 1, 2, 3].includes(x.profile) ||
    typeof x.real !== "boolean" ||
    typeof x.stress !== "boolean" ||
    typeof x.place !== "string" ||
    x.place.length > 120 ||
    typeof x.manual !== "string" ||
    x.manual.length > 80
  )
    bad();
  // Les anciens liens centraux simulaient un prix des parts constant.
  if (x.stablePrice === undefined) x.stablePrice = x.profile === 1;
  if (typeof x.stablePrice !== "boolean") bad();
  for (const [k, v] of Object.entries(x.personal))
    if (!Object.hasOwnProperty.call(defaults, k) || !Number.isFinite(v)) bad();
  // Les anciens liens omettaient le taux de 9 % par défaut. Les nouveaux enregistrent le taux.
  x.personal = validated({ ...defaults, spread: 9, ...x.personal });
  for (const a of [x.rates, x.cadence])
    if (!a || Object.values(a).some((v) => !Number.isFinite(v))) bad();
  if (
    !x.rules ||
    Object.values(x.rules as Rules).some(
      (r) =>
        !r ||
        ![0, 1, 2].includes(r.method) ||
        ![r.local, r.residual].every(
          (v) => Number.isFinite(v) && v >= 0 && v <= 100,
        ),
    )
  )
    bad();
  return x;
}
