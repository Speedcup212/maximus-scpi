import test from "node:test";
import assert from "node:assert/strict";
import { project, defaults, irr } from "./engine.ts";
import { Losses, sale, surtax } from "./fiscal.ts";
const close = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, `${a} vs ${b}`);
const run = (patch = {}, k = 0) => project({ ...defaults, ...patch }, k);
const flat = { credit: 0, capital: 100000, wait: 0, spread: 0, france: 100 };
test("TRI annuel et ambiguïté", () => {
  close(irr([-100, 0, 121]), 10);
  assert.equal(irr([-100, 230, -132]), null);
  assert.equal(irr([-100, 0, 0]), null);
});
test("SCPI comptant et revenu net, sans capitalisation fictive", () => {
  const r = run(flat, 2);
  close(r.tri, 2.64);
  close(r.last.Gain, 2640 * 15);
  close(r.last.Total, 100000);
});
test("Crédit sans intérêt, aucun capital déduit des revenus", () => {
  const r = run(
    {
      ...flat,
      credit: 1,
      total: 200000,
      term: 10,
      rate: 0,
      insurance: 0,
      file: 0,
      guarantee: 0,
    },
    2,
  );
  close(r.rows[0].Base, 10000);
  close(r.rows[0].Dette, 90000);
  close(r.last.Dette, 0);
});
test("Solde après dernière échéance et conservation des flux", () => {
  for (const k of [0, 1, 2]) {
    const r = run({ years: 30 }, k);
    close(r.rows[19].Dette, 0);
    close(r.rows[20].Mensualité, 0);
    close(
      r.rows.reduce((a, x) => a + x.Capital, 0),
      150000,
    );
    close(
      r.last.Gain,
      r.last.Total - 50000 + r.rows.reduce((a, x) => a + x.Flux, 0),
    );
  }
});
test("Mode B sans rendement alternatif = même gain et budget contrôlé", () => {
  for (const k of [0, 1, 2]) {
    close(
      run({ equal: 1, budget: 2000, alternative: 0 }, k).last.Gain,
      run({}, k).last.Gain,
    );
    assert.throws(() => run({ equal: 1, budget: 0 }, k), /Budget/);
  }
});
test("Réserve restituée sans économie fiscale", () =>
  close(run({ reserve: 0 }).last.Gain, run({ reserve: 500 }).last.Gain));
test("Micro-foncier, abattement et plafond", () => {
  const p = {
    ...flat,
    bareMicro: 1,
    bare: 15,
    notary: 0,
    vacancy: 0,
    unpaid: 0,
    growth: 0,
  };
  close(run(p).last.Base, 10500);
  assert.throws(() => run({ ...p, otherRent: 1 }), /Micro-foncier/);
});
test("LMNP micro, seuils et PS", () => {
  const r = run({ bicMicro: 1, prior: 90000 }, 1).last;
  close(r.Base, r.Brut / 2);
  close(r.PS, r.Base * 0.186);
  assert.throws(
    () => run({ bicMicro: 1, prior: 90000, previous: 90000 }, 1),
    /Micro-BIC/,
  );
  assert.throws(() => run({ professional: 0, otherBic: 23000 }, 1), /LMP/);
});
test("Reports à dix ans et plafond de déficit", () => {
  let l = new Losses();
  l.apply(1, -100);
  close(l.apply(11, 60), 0);
  close(l.apply(12, 60), 60);
  const p = { works: 40000, deduct: 40000 };
  close(run(p).rows[0].Imputation, 10700);
  close(run({ ...p, energy: 20000 }).rows[0].Imputation, 21400);
});
test("Pas de déficit créé par amortissement, cession LMNP", () => {
  const r = run({ furnished: 0 }, 1);
  close(r.last.Amortissement, 0);
  assert.ok(r.last.ReportAmort > 0);
  assert.ok(
    run({ ...flat, appreciation: 3 }, 1).last.ImpôtPV >
      run({ ...flat, appreciation: 3, bicMicro: 1 }, 1).last.ImpôtPV,
  );
});
test("Abattements et surtaxe", () => {
  close(sale(10000, 5), 3620);
  close(sale(10000, 22), 10000 * 0.72 * 0.172);
  close(sale(1000000, 30), 0);
  close(surtax(50000), 0);
  close(surtax(55000), 850);
  close(surtax(260000), 15600);
});
test("Parts entières et écart de retrait appliqué une seule fois", () => {
  const r = project({ ...defaults, ...flat, spread: 20 }, 2, [
    {
      price: 300,
      withdraw: 270,
      minimum: 600,
      weight: 100,
      france: 100,
      delay: 6,
      name: "Test",
    },
  ]);
  close(r.unused, 100);
  close(r.last.Total, 90010);
  close(r.rows[0].Brut, 2497.5);
});
test("Convention et quote-part étrangère", () => {
  const a = run({ ...flat, france: 0, creditShare: 100 }, 2).last;
  close(a.Étranger, 750);
  close(a.IR, 500);
  close(a.PS, 0);
  close(run({ ...flat, france: 0, creditShare: 0 }, 2).last.IR, 400);
});
test("Taxe d’habitation ponctuelle, sans déduction, isolée par stratégie", () => {
  for (const k of [0, 1, 2]) {
    const ref = run({}, k);
    for (const key of ["housingBare", "housingFurnished"]) {
      const r = run({ [key]: 1685 }, k);
      const tax =
        k === ["housingBare", "housingFurnished"].indexOf(key) ? 1685 : 0;
      close(ref.rows[0].Mensuel - r.rows[0].Mensuel, tax / 12);
      close(r.rows[0]["Dont taxe d’habitation"], tax);
      close(r.rows[1]["Dont taxe d’habitation"], 0);
      close(r.last.Fiscalité - ref.last.Fiscalité, tax);
      close(ref.last.Gain - r.last.Gain, tax);
      close(ref.rows[0].Base, r.rows[0].Base);
    }
  }
});
test("Taxe récurrente en micro et réel, avec et sans placement", () => {
  for (const k of [0, 1])
    for (const m of [0, 1])
      for (const equal of [0, 1]) {
        const p = {
          equal,
          alternative: 0,
          budget: 2000,
          bareMicro: m,
          bicMicro: m,
          bare: 4,
          growth: 0,
        };
        const ref = run(p, k),
          r = run(
            {
              ...p,
              housingRecurring: 1,
              housingBare: 1685,
              housingFurnished: 1685,
            },
            k,
          );
        close(ref.last.Gain - r.last.Gain, 1685 * defaults.years);
        close(r.last.Charges - ref.last.Charges, 1685);
        close(ref.last.Déductible, r.last.Déductible);
        assert.ok(r.tri < ref.tri);
      }
});
import { indicator, median, preset } from "./scenarios.ts";
test("Médiane paire, impaire ou absente", () => {
  assert.equal(median([3, 5, 4, 8]), 4.5);
  assert.equal(median([8, 2, 4]), 4);
  assert.equal(median([]), null);
});
test("Scénarios réversibles et sens du risque", () => {
  const custom = { ...defaults, bare: 4.7, housingBare: 400 };
  assert.equal(preset(custom, 3).bare, 4.7);
  for (let i = 0; i < 3; i++) {
    const p = preset(custom, i);
    assert.equal(p.housingBare, 400);
    assert.equal(indicator("vacancy", p.vacancy).level, i);
    assert.equal(indicator("bare", p.bare).level, i);
  }
  assert.equal(indicator("bare", 12).level, 3);
});
test("Stress persistant sans composition, frais et dette", () => {
  const p = {
    ...defaults,
    management: 0,
    gli: 0,
    housingBare: 300,
    housingFurnished: 300,
  };
  for (let k = 0; k < 3; k++) {
    const ref = project(p, k),
      r = project(p, k, [], true);
    for (const i of [0, 14]) {
      const a = ref.rows[i],
        b = r.rows[i];
      close(b.Valeur, 0.85 * a.Valeur);
      close(a.Dette, b.Dette);
      close(b.Brut, a.Brut * (k === 2 ? 0.8 : (0.9 * 0.92) / 0.96));
      if (k === 2) close(b.Sortie, a.Sortie * 0.85);
      else close(b.Charges, (a.Charges - (i ? 0 : 300)) * 1.2 + (i ? 0 : 300));
    }
    assert.ok(r.last.Gain < ref.last.Gain);
  }
});
test("Stress sur portefeuille réel et vacance plafonnée", () => {
  const funds = [
    {
      price: 300,
      withdraw: 270,
      minimum: 600,
      weight: 100,
      france: 50,
      delay: 4,
      name: "Test",
    },
  ];
  const r = project(defaults, 2, funds, true),
    ref = project(defaults, 2, funds);
  close(r.last.Sortie, ref.last.Sortie * 0.85);
  close(r.last.Brut, ref.last.Brut * 0.8);
  close(project({ ...defaults, vacancy: 70 }, 0, [], true).last.Brut, 0);
});
