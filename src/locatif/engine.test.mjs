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
import { annualRent, finance, validated } from "./engine.ts";
import { ifi } from "./fiscal.ts";
import { limits } from "./decision.ts";
import { unpack, pack } from "./session.ts";
test("Mandat nul • même actif, même dette et mêmes flux dans les deux baux", () => {
  for (const lease of [0, 1])
    for (const concierge of [0, 1]) {
      const p = {
        lease,
        concierge,
        managementView: 1,
        serviceRate: 0,
        management: 0,
        distinct: 1,
        downLM: 42000,
        termLM: 15,
        rateLM: 4.2,
      };
      const a = run(p),
        b = run(p, 1);
      close(a.invested, b.invested);
      close(a.debt, b.debt);
      close(a.last.Gain, b.last.Gain);
      close(a.tri, b.tri);
    }
});
test("Commission sur loyers encaissés, forfait et coût de gestion du temps", () => {
  const p = {
    managementView: 1,
    concierge: 1,
    serviceRate: 10,
    serviceFixed: 230,
    serviceOnce: 140,
    hours: 3,
    delegatedHours: 1,
    hourValue: 20,
  };
  const a = run(p),
    b = run(p, 1);
  close(a.managementCost, 0);
  close(b.rows[0].Gestion, b.rows[0].Brut * 0.1 + 370);
  close(b.last.Gestion, b.last.Brut * 0.1 + 230);
  close(a.last.Gain - a.economic, 10800);
  close(b.last.Gain - b.economic, 3600);
  assert.ok(b.last.Gain < a.last.Gain);
});
test("Même bien et capital non consommé", () => {
  for (const credit of [0, 1]) {
    const p = { ...defaults, same: 1, credit };
    close(finance(p, 0).price, finance(p, 1).price);
    close(
      credit ? finance(p, 1).debt - finance(p, 0).debt : finance(p, 0).spare,
      5000,
    );
  }
});
test("Loyer verrouillé et champ crédit masqué", () => {
  const p = { ...defaults, lockBare: 1, rentBare: 800, works: 20000 };
  close(annualRent(p, 0), 9600);
  close(annualRent({ ...p, works: 0 }, 0), 9600);
  assert.ok(validated({ ...p, credit: 0, term: NaN }).term > 0);
});
test("Micro-BIC • récupération des charges et absence de double gain au réel", () => {
  const p = { vacancy: 0, unpaid: 0, bicMicro: 1 };
  const a = run(p, 1),
    b = run({ ...p, refactured: 1200 }, 1);
  close(a.rows[0].Net - b.rows[0].Net, 291.6);
  close(
    run({ ...p, bicMicro: 0 }, 1).last.Gain,
    run({ ...p, bicMicro: 0, refactured: 1200 }, 1).last.Gain,
  );
});
test("Déficit global reporté, imputé et expiré indépendamment du foncier", () => {
  const p = {
    credit: 0,
    capital: 100000,
    works: 10000,
    deduct: 10000,
    global: 0,
  };
  const a = run(p),
    b = run({ ...p, useNext: 1, globalNext: 20000 });
  close(a.rows[0].Déficits, 0);
  assert.ok(a.rows[6].ReportGlobal > 0);
  close(a.rows[7].ReportGlobal, 0);
  close(b.rows[0].ReportGlobal, b.rows[1].GlobalUtilisé);
});
test("Quatre mois de jouissance et besoin temporaire", () => {
  const r = run({ equal: 1, budget: 400 }, 2);
  close(r.peak, 4 * (r.rows[0].Mensualité - 400));
  close(r.monthly[3].Encaissement, 0);
  assert.ok(r.monthly[4].Encaissement > 0);
});
test("Différé partiel et total, réconciliation des 240 échéances", () => {
  for (const fullGrace of [0, 1]) {
    const r = run({ fullGrace, grace: 12, years: 20 });
    close(r.rows[0].Dette, 150000 * (fullGrace ? (1 + 0.035 / 12) ** 12 : 1));
    close(r.last.Dette, 0);
    for (const x of r.rows)
      close(
        r.monthly
          .slice((x.Année - 1) * 12, x.Année * 12)
          .reduce((a, b) => a + b.Flux, 0),
        x.Flux,
      );
  }
});
test("IFI, TMI future et décalage CSG", () => {
  close(ifi(1300000), 0);
  close(ifi(1350000), 2225);
  const r = run(
    { ...flat, retire: 2, nextTmi: 11, csg: 1, ifiOn: 1, wealth: 1300000 },
    2,
  );
  close(r.rows[0].ÉconomieCSG, 0);
  close(r.rows[1].ÉconomieCSG, 5000 * 0.068 * 0.11);
  close(r.rows[1].TMI, 11);
  close(r.rows[0].IFI, ifi(1400000));
});
test("Travaux programmés • aucun cumul entre réserve utilisée et sortie", () => {
  const a = run({ event1: 5, amount1: 12000, event2: 8, amount2: 4500 });
  close(run().last.Gain - a.last.Gain, 16500);
  close(a.rows[4].RéserveUtilisée, 1200);
});
test("Retrait bloqué, coût de portage et décote unique", () => {
  const a = run({}, 2),
    b = run({ delaySale: 24 }, 2);
  close(b.monthly.length, 204);
  close(a.last.Gain - b.last.Gain, b.last.Portage);
  assert.ok(b.tri < a.tri);
  close(run({ ...flat, slippage: 20 }, 2).last.Total, 80000);
});
test("Fonds, fréquence et ventilation par source", () => {
  const r = project({ ...defaults, ...flat }, 2, [
    {
      price: 100,
      withdraw: 100,
      minimum: 100,
      france: 50,
      weight: 100,
      delay: 0,
      name: "T",
      yieldRate: 6,
      cadence: 3,
      zones: [{ name: "Pays", local: 15, method: 1, residual: 5, share: 50 }],
    },
  ]);
  close(r.monthly[0].Encaissement, 0);
  close(r.monthly[2].Encaissement, 1500);
  close(r.last.Étranger, 450);
  close(r.last.IR, 1050);
});
test("Inflation et capitalisation séparée", () => {
  const p = { ...flat, reinvest: 1, netReinvest: 0, inflation: 2 };
  const a = run(p, 2);
  close(a.last.Gain, run(flat, 2).last.Gain);
  close(a.last.Flux, 0);
  close(a.realTri, 100 * ((1 + a.tri / 100) / 1.02 - 1));
});
test("Seuils et partage local sans exécution de paramètres inconnus", () => {
  const p = { ...defaults, managementView: 1 };
  const s = {
    personal: p,
    profile: 1,
    stress: false,
    place: "Meylan",
    ids: [],
    real: false,
    weights: [],
    rules: {},
    rates: {},
    cadence: {},
    manual: "",
  };
  close(unpack(pack(s), []).personal.managementView, 1);
  close(unpack(pack(s), []).personal.spread, 12);
  close(
    unpack(pack({ ...s, personal: { ...p, spread: 0 } }), []).personal.spread,
    0,
  );
  const legacy = JSON.parse(
    atob(pack(s).replace(/-/g, "+").replace(/_/g, "/")),
  );
  assert.equal(unpack(pack(s), []).stablePrice, false);
  assert.equal(unpack(pack({ ...s, stablePrice: true }), []).stablePrice, true);
  delete legacy.stablePrice;
  assert.equal(unpack(btoa(JSON.stringify(legacy)), []).stablePrice, true);
  delete legacy.personal.spread;
  close(unpack(btoa(JSON.stringify(legacy)), []).personal.spread, 9);
  assert.throws(() => unpack(pack({ ...s, ids: [999], weights: [100] }), []));
  const result = limits(p, [], false, [run(p), run(p, 1), run(p, 2)], 600, 0);
  assert.equal(result.length, 13);
});
test("Comparaison au comptant : prix et travaux calculés sans prêt", () => {
  const p = { ...defaults, credit: 0, managementView: 1, capital: 150000 };
  const a = limits(p, [], false, [run(p), run(p, 1), run(p, 2)], 600, 0);
  assert.equal(a.length, 10);
  assert.ok(a.every((row) => !row[2].includes("crédit")));
  assert.equal(a[1][2], "Aucun point admissible");
  const high = { ...p, bare: 7 };
  const b = limits(
    high,
    [],
    false,
    [run(high), run(high, 1), run(high, 2)],
    600,
    0,
  );
  assert.match(b[1][2], /139.535 €/u);
  assert.match(b[3][2], /15.053 €/u);
  // Les 3 points supplémentaires sur 150 000 € réduisent le retrait de 4 500 €.
  const previous = { ...high, spread: 9 };
  const legacy = limits(
    previous,
    [],
    false,
    [0, 1, 2].map((k) => run(previous, k)),
    600,
    0,
  );
  assert.match(legacy[3][2], /10.553 €/u);
});

import { apport } from "./apport.ts";
test("Apport rapide • prix hors frais et prêt conservés", () => {
  const a = apport(defaults, 150000, 7.5, 1, false, 900);
  assert.equal(a.acquisition, 11250);
  assert.equal(a.patch.capital, 13650);
  assert.equal(a.patch.total, 163650);
  assert.equal(a.patch.guarantee, 1500);
  const p = { ...defaults, ...a.patch };
  close(finance(p, 0).price, 150000);
  for (const k of [0, 1, 2]) {
    close(finance(p, k).debt, 150000);
    project(p, k);
  }
  close(finance(p, 2).price, 161250);
});
test("Apport rapide • devis, travaux, agence, mobilier, même bien", () => {
  for (const same of [0, 1]) {
    const p = {
      ...defaults,
      same,
      lease: 1,
      managementView: 1 - same,
      works: 9000,
      agency: 2500,
      distinct: 1,
      downLM: 42000,
    };
    const a = apport(p, 200000, 2.5, 1820, true, 900);
    assert.equal(a.patch.capital, 24220);
    const next = { ...p, ...a.patch };
    close(finance(next, 1).price, 200000);
    close(finance(next, 1).debt, 200000);
    if (same) close(finance(next, 0).price, 200000);
    for (const k of [0, 1, 2]) project(next, k);
  }
});
test("Apport rapide • changement de prix et arrondis", () => {
  const a = apport(defaults, 210000, 8, 1.5, false, 900);
  assert.equal(a.patch.guarantee, 3150);
  assert.equal(a.patch.capital, 20850);
  const b = apport(defaults, 123456.78, 7.5, 1, false, 900);
  assert.equal(b.patch.capital, 11393.83);
  close(b.patch.total - b.patch.capital, 123456.78);
});
test("Apport rapide • refus des montants et taux incorrects", () => {
  for (const x of [NaN, 0, -1, 1e8, Infinity])
    assert.equal(apport(defaults, x, 7.5, 1, false, 900), null);
  for (const x of [NaN, -1, 101])
    assert.equal(apport(defaults, 150000, 7.5, x, false, 900), null);
});

test("SCPI agrégées · écart TTC appliqué une fois au retrait", () => {
  const scpi = run({}, 2);
  close(scpi.invested, 198000);
  close(scpi.withdrawal, 174240);
  close(run({ spread: 9 }, 2).withdrawal, 180180);
});

test("Prix des parts central · composition annuelle sans hausse des dividendes", () => {
  const central = preset(defaults, 1);
  const flat = preset(defaults, 1, true);
  close(central.priceGrowth, 0.5);
  close(flat.priceGrowth, 0);
  close(preset(defaults, 0, true).priceGrowth, -1);
  close(preset(defaults, 2, true).priceGrowth, 1);
  close(preset({ ...defaults, priceGrowth: 0.8 }, 3, true).priceGrowth, 0.8);
  const a = run(central, 2),
    b = run(flat, 2);
  close(a.last.NetCumulé, b.last.NetCumulé);
  close(a.last.Effort, b.last.Effort);
  close(a.last.Gain - b.last.Gain, 174240 * (1.005 ** 15 - 1));
  close(run(central).last.Gain, run(flat).last.Gain);
});

import { equalEffort } from "./engine.ts";
test("Effort identique · budgets variables, excédents et intérêts en fin d’année", () => {
  const p = { ...defaults, alternative: 2 };
  const rows = [
    [-100, 50, -20],
    [-80, 10, -70],
    [20, 0, -30],
  ].map((flows) => ({
    rows: flows.map((Flux) => ({ Flux })),
    last: { Récupérable: 1000 },
  }));
  const r = equalEffort(p, rows);
  close(r.contributions, 170);
  close(r.totals[0], 1101);
  close(r.savings[1], (20 * 1.02 + 10) * 1.02);
  close(r.savings[2], 120 * 1.02 ** 2 + 40);
});
test("Effort identique · zéro intérêt et budget fixe sans double compte", () => {
  for (const equal of [0, 1]) {
    const p = preset(
      {
        ...defaults,
        managementView: 1,
        equal,
        budget: 1200,
        alternative: equal ? 2 : 0,
      },
      1,
    );
    const rows = [0, 1, 2].map((k) => run(p, k));
    const r = equalEffort(p, rows);
    rows.forEach((v, i) => {
      close(r.totals[i], p.capital + r.contributions + v.last.Gain);
      if (equal) close(r.totals[i], v.last.Total);
    });
  }
});

test("TMI • saisie, restauration et retraite", () => {
  for (const tmi of [1, 25, 99, NaN]) {
    assert.throws(() => project({ ...defaults, tmi }, 2), /TMI/);
    assert.throws(
      () => project({ ...defaults, retire: 2, nextTmi: tmi }, 2),
      /TMI/,
    );
  }
  for (const tmi of [0, 11, 30, 41, 45]) validated({ ...defaults, tmi });
});
const eu = {
  ...defaults,
  capital: 150000,
  credit: 0,
  france: 0,
  wait: 4,
  distribution: 5,
  local: 15,
};
const foyer = { income: 40000, parts: 1 };
test("8TK • même taux moyen mondial, aucune double déduction", () => {
  const r = project({ ...eu, creditShare: 100 }, 2, [], false, foyer).rows[0];
  const ir40 = (29579 - 11600) * 0.11 + (40000 - 29579) * 0.3;
  const delta = ((ir40 + 1500) * 40000) / 45000 - ir40;
  assert.ok(Math.abs(r.Net - (5000 - 750 - delta)) < 1e-6);
  assert.equal(r.PS, 0);
});
test("Taux effectif • base nette et quotient familial", () => {
  const r = project({ ...eu, creditShare: 0 }, 2, [], false, foyer).rows[0];
  const ir40 = 17979 * 0.11 + 10421 * 0.3;
  assert.ok(
    Math.abs(r.Progressivité - (((ir40 + 4250 * 0.3) * 40000) / 44250 - ir40)) <
      1e-6,
  );
  const two = project({ ...eu, creditShare: 0 }, 2, [], false, {
    income: 80000,
    parts: 2,
  });
  assert.notEqual(two.rows[0].Progressivité, r.Progressivité);
});
test("Foyer sans autres revenus, revenu français et TMI incohérente", () => {
  const r = project({ ...eu, tmi: 0 }, 2, [], false, { income: 0, parts: 1 });
  assert.ok(Math.abs(r.rows[0].Net - 4250) < 1e-6);
  assert.throws(() => project(eu, 2, [], false, { income: 0, parts: 1 }));
  const fr = { ...eu, france: 100 };
  assert.equal(
    project(fr, 2).last.Gain,
    project(fr, 2, [], false, foyer).last.Gain,
  );
});
test("Ventilation par zone • mêmes résultats que le panier théorique", () => {
  const fund = {
    name: "Exemple",
    price: 100,
    withdraw: 88,
    minimum: 100,
    weight: 100,
    delay: 4,
    france: 0,
    zones: [
      { name: "A", method: 1, share: 60, local: 15, residual: 0 },
      { name: "B", method: 2, share: 40, local: 15, residual: 0 },
    ],
  };
  const r = project(eu, 2, [fund], false, foyer);
  assert.ok(
    Math.abs(r.last.Gain - project(eu, 2, [], false, foyer).last.Gain) < 1e-6,
  );
});

test("IR progressif • franchissement de chaque tranche, une et deux parts", () => {
  for (const [limit, low, high] of [[11600,0,11],[29579,11,30],[84577,30,41],[181917,41,45]]) {
    for (const parts of [1,2]) {
      for (const kind of [0,1,2]) {
        for (const delta of [-100,0,1]) {
          const income = limit * parts + delta;
          const tmi = delta > 0 ? high : low;
          const row = project({ ...defaults, ...flat, tmi, bicMicro: 1 }, kind, [], false, {income,parts}).rows[0];
          assert.ok(row.Base > 100);
          const lower = Math.max(0, -delta);
          close(row.IR, (lower * low + (row.Base - lower) * high) / 100);
        }
      }
    }
  }
});
test("SCPI mixte • IR français progressif et crédit étranger sans double compte", () => {
  const row = project({...eu, france:60, creditShare:100, tmi:11},2,[],false,{income:29000,parts:1}).rows[0];
  const before = (29000 - 11600) * 0.11;
  const worldwide = 17979 * 0.11 + (34000 - 29579) * 0.30;
  close(row.IR, worldwide * 32000 / 34000 - before);
  close(row.Étranger, 300);
  close(row.PS, 3000 * 0.172);
});
