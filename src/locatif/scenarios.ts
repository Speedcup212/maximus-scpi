import { defaults, type Inputs } from "./engine.ts";
export const profiles = ["Prudent", "Central", "Optimiste", "Personnalisé"];
export const ranges = {
  bare: [4, defaults.bare, 6],
  furnished: [5, defaults.furnished, 7],
  distribution: [4, defaults.distribution, 6],
  vacancy: [8, defaults.vacancy, 2],
  unpaid: [2, defaults.unpaid, 0],
  growth: [0, defaults.growth, 2],
  appreciation: [-1, defaults.appreciation, 2],
  priceGrowth: [-1, 0.5, 1],
  divGrowth: [-1, defaults.divGrowth, 1],
};
type Factor = keyof typeof ranges;
export function preset(p: Inputs, index: number, stablePrice = false) {
  if (index === 3) return p;
  const next = { ...p };
  for (const key of Object.keys(ranges) as Factor[])
    next[key] = ranges[key][index];
  if (index === 1 && stablePrice) next.priceGrowth = 0;
  return next;
}
export function indicator(key: keyof Inputs, x: number) {
  const range = ranges[key as Factor];
  if (!range || !Number.isFinite(x)) return null;
  const [low, mid, high] = range;
  const direction = Math.sign(high - low);
  const level =
    x < Math.min(low, high) || x > Math.max(low, high)
      ? 3
      : (x - mid) * direction > 0
        ? 2
        : x === mid
          ? 1
          : 0;
  return {
    level,
    range,
    label: ["Prudente", "Centrale", "Optimiste", "Atypique à vérifier"][level],
  };
}
export function median(values: number[]) {
  const list = values.filter(Number.isFinite).sort((a, b) => a - b);
  const i = Math.floor(list.length / 2);
  return !list.length
    ? null
    : list.length % 2
      ? list[i]
      : (list[i - 1] + list[i]) / 2;
}
