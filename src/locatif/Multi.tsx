import { useState } from "react";
import Presentation from "../components/Presentation";
import { Contact } from "./Contact";
import { scpiData } from "../data/scpiData";
import {
  bracket,
  rates2026,
  exampleIncome,
  defaults,
  project,
  equalEffort,
  type Inputs,
  type Fund,
} from "./engine";
type Result = ReturnType<typeof project>;
const fmt = (x: number) => Math.round(x).toLocaleString("fr-FR") + " €";
const pct = (x: number | null) =>
  x === null ? "Indéterminé" : x.toFixed(2).replace(".", ",") + " %";

export const french = (name: string) =>
  /^(France|Île-de-France|Ile-de-France|PACA|Occitanie|Auvergne|Hauts-de-France|Pays de la Loire|Bretagne|Grand Est|La Réunion|Nouvelle-Aquitaine|Bourgogne|Centre-Val|Normandie|12 métropoles|Nice|Métropoles|Grand Paris|Paris|Régions|Autres régions)/i.test(
    name,
  );
export const catalog = scpiData.map((s) => {
  const geo = s.repartitionGeo || [];
  const sum = geo.reduce((a, x) => a + x.value, 0);
  const reason =
    s.maximusPublicationStatus === "published_with_reserves"
      ? "réserves de publication"
      : s.maximusLifecycleStatus && s.maximusLifecycleStatus !== "normal"
        ? "situation exceptionnelle"
        : s.versementLoyers?.startsWith("Aucune") ||
            s.liquidityRegimeChanged ||
            s.liquidityBasis === "secondary_market_order_book"
          ? "liquidité à vérifier"
          : !(
                s.price > 0 &&
                Number(s.valeurRetrait) > 0 &&
                Number.isFinite(s.delaiJouissance) &&
                Math.abs(sum - 100) <= 1
              )
            ? "données incomplètes"
            : "";
  return {
    s,
    reason,
    france:
      (100 *
        geo
          .filter(
            (g) =>
              french(g.name) ||
              (s.geography === "france" && g.name === "Autres"),
          )
          .reduce((a, x) => a + x.value, 0)) /
      sum,
  };
});

const families = ["Nu", "LMNP", "SCPI"];
const modes = ["Directe", "Agence", "Conciergerie longue durée"];
const regions = [
  "France",
  "Europe hors France",
  "France / Europe",
  "Personnalisé",
];
function card(code: number, index: number) {
  const k = Math.floor(code / 3) > 1 ? 2 : Math.floor(code / 3);
  const mode = k === 2 ? code - 6 : code % 3;
  return {
    code,
    k,
    mode,
    name: "",
    video: index < 3,
    loan: 50000,
    services: "",
    funds: [] as Fund[],
    p: {
      ...defaults,
      credit: 0,
      bare: 5.5,
      furnished: 6.5,
      appreciation: 0,
      managementView: +(k !== 2),
      lease: +(k === 1),
      concierge: +(k !== 2 && mode === 2),
      france: code === 6 ? 100 : code === 7 ? 0 : 60,
    },
  };
}
const quick: Record<string, number[]> = {
  "Nu vs LMNP vs SCPI": [0, 3, 8],
  "Directe vs agence vs SCPI": [0, 1, 8],
  "Directe vs conciergerie vs SCPI": [3, 5, 8],
  "Micro vs réel": [0, 0],
  "SCPI France vs Europe": [6, 7],
  "Comptant vs crédit": [8, 8],
};
function initial() {
  return {
    common: { ...defaults, capital: 150000, credit: 0 },
    safe: 0,
    income: 40000,
    parts: 1,
    stress: false,
    seconds: 0,
    cards: [0, 3, 8].map(card),
  };
}
type Config = ReturnType<typeof initial>;
type Choice = Config["cards"][number];
// Derive the selection from the cards, including after reload or reordering.
function activeScenario(cards: Choice[]) {
  const codes = cards
    .map((c) => c.code)
    .sort((a, b) => a - b)
    .join(",");
  return Object.entries(quick).find(([label, list]) => {
    if (list.join(",") !== codes) return false;
    if (label === "Micro vs réel")
      return cards[0].p.bareMicro !== cards[1].p.bareMicro;
    if (label === "Comptant vs crédit")
      return cards[0].p.credit !== cards[1].p.credit;
    if (label === "SCPI France vs Europe")
      return cards.every((c) => c.p.france === (c.code === 6 ? 100 : 0));
    return true;
  })?.[0];
}
function title(c: Choice) {
  return (
    c.name.trim() ||
    (c.k === 2
      ? "SCPI " +
        (c.code === 9
          ? regions[3]
          : c.p.france === 100
            ? regions[0]
            : c.p.france === 0
              ? regions[1]
              : regions[2])
      : families[c.k] +
        ((c.k ? c.p.bicMicro : c.p.bareMicro) ? " micro" : " réel") +
        ["", " · agence", " · conciergerie"][c.mode])
  );
}
function calculate(d: Config) {
  if (!Number.isFinite(d.safe) || d.safe < 0 || d.safe >= d.common.capital)
    throw Error("Vérifiez la réserve hors projet.");
  const {
    capital,
    years,
    tmi,
    alternative,
    equal,
    budget,
    inflation,
    professional,
    otherRent,
    otherBic,
    global,
    prior,
    previous,
  } = d.common;
  const shared = {
    capital: capital - d.safe,
    years,
    tmi,
    alternative,
    equal,
    budget,
    inflation,
    professional,
    otherRent,
    otherBic,
    global,
    prior,
    previous,
  };
  const results = d.cards.map((c, i) => {
    try {
      if (c.code === 9 && !c.funds.length)
        throw Error("Ajoutez au moins une SCPI.");
      const p = { ...c.p, ...shared, total: shared.capital + c.loan };
      return project(p, c.k === 2 ? 2 : +(c.mode !== 0), c.funds, d.stress, {
        income: d.income ?? exampleIncome(tmi),
        parts: d.parts ?? 1,
      });
    } catch (e) {
      throw Error(i + 1 + " · " + title(c) + " — " + (e as Error).message);
    }
  });
  const parity = equalEffort({ ...d.common, ...shared }, results);
  return { results, parity };
}
const fields = {
  capital: "Capital disponible €",
  years: "Horizon (ans)",
  tmi: "TMI %",
  alternative: "Placement net %",
  budget: "Épargne mensuelle €",
  inflation: "Inflation %",
  professional: "Revenus professionnels €",
  otherRent: "Autres loyers nus €",
  otherBic: "Autres recettes meublées €",
  global: "Plafond imputable sur le revenu global €",
  prior: "Recettes N−2 €",
  previous: "Recettes N−1 €",
  rate: "Taux %",
  term: "Durée (ans)",
  insurance: "Assurance %",
  file: "Dossier €",
  guarantee: "Garantie €",
  grace: "Différé (mois)",
  ira: "Indemnité (%)",
  bare: "Rendement brut %",
  furnished: "Rendement brut %",
  rentBare: "Loyer mensuel €",
  rentLM: "Loyer mensuel €",
  notary: "Notaire %",
  agency: "Intermédiaire €",
  works: "Travaux €",
  deduct: "Dont déductibles €",
  vacancy: "Vacance %",
  unpaid: "Impayés %",
  pno: "PNO €",
  gli: "GLI %",
  tax: "Taxe foncière €",
  condo: "Copropriété €",
  maintenance: "Entretien €",
  reserve: "Provision annuelle €",
  growth: "Hausse loyers %",
  appreciation: "Hausse du bien %",
  exit: "Revente %",
  management: "Honoraires %",
  serviceRate: "Honoraires %",
  serviceFixed: "Forfait annuel €",
  serviceOnce: "Installation €",
  furniture: "Mobilier €",
  renew: "Renouvellement €",
  life: "Vie mobilier (ans)",
  cfe: "CFE €",
  accountant: "Comptabilité €",
  extra: "Autres charges €",
  land: "Terrain %",
  structure: "Structure %",
  long: "Structure (ans)",
  short: "Autres (ans)",
  workLife: "Travaux (ans)",
  priorDep: "Report amort. €",
  distribution: "Distribution brute %",
  spread: "Écart de retrait %",
  wait: "Jouissance (mois)",
  france: "Part France %",
  local: "Impôt étranger %",
  creditShare: "Part crédit d’impôt %",
  residual: "IR résiduel %",
  effective: "IR taux effectif %",
  priceGrowth: "Hausse des parts %",
  divGrowth: "Hausse dividendes %",
  fee: "Frais additionnels %",
  taxRatio: "Ratio fiscal / brut %",
};
export default function Multi({ onContact }: { onContact: () => void }) {
  const [expert, setExpert] = useState(false);
  const [d, set] = useState(initial),
    [name, rename] = useState("Simulation 1"),
    [notice, tell] = useState("");
  const { cards, common } = d;
  const update = (patch: Partial<Config>) => set({ ...d, ...patch });
  const changeCard = (i: number, patch: Partial<Choice>) =>
    update({ cards: cards.map((c, j) => (i === j ? { ...c, ...patch } : c)) });
  const key = "maximus.locatif.multi.1";
  function read(): Record<string, Config> {
    try {
      return JSON.parse(localStorage.getItem(key) || "{}") || {};
    } catch {
      return {};
    }
  }
  const [saved, save] = useState(read);
  function persist(n: string) {
    try {
      if (!n.trim() || n === "__proto__") throw Error();
      const next = { ...read(), [n]: d };
      localStorage.setItem(key, JSON.stringify(next));
      save(next);
      rename(n);
      tell("Enregistré sur cet appareil.");
    } catch {
      tell("Enregistrement impossible. Vérifiez le nom et le stockage local.");
    }
  }
  function number(label: string, value: number, edit: (v: number) => void) {
    return (
      <label key={label}>
        {label}
        <input
          type="number"
          step="any"
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => edit(e.target.valueAsNumber)}
        />
      </label>
    );
  }
  function inputs(
    p: Inputs,
    edit: (p: Inputs) => void,
    ...keys: (keyof typeof fields)[]
  ) {
    return keys.map((k) =>
      number(fields[k], p[k], (v) => edit({ ...p, [k]: v })),
    );
  }
  let output: ReturnType<typeof calculate> | undefined,
    problem = "";
  try {
    output = calculate(d);
  } catch (e) {
    problem = (e as Error).message;
  }
  const ids = cards.flatMap((c, i) => (c.video ? [i] : []));
  const labels = cards.map(
    (c, i) => i + 1 + " · " + title(c) + (c.p.credit ? " · crédit" : ""),
  );
  const limit = cards.length >= 6;
  const active = activeScenario(cards);
  return (
    <section className="project mxmulti">
      <div className="mxstep">01　/　Scénarios</div>
      <h2>Que souhaitez-vous comparer ?</h2>
      <p>
        Sélectionnez les stratégies immobilières que vous souhaitez comparer et
        personnalisez leurs caractéristiques.
      </p>
      <div className="mxquick">
        {Object.entries(quick).map(([label, list]) => (
          <button
            key={label}
            aria-pressed={active === label}
            onClick={() => {
              if (active === label) return;
              const next = { ...d, cards: list.map(card) };
              if (label === "Micro vs réel") next.cards[0].p.bareMicro = 1;
              if (label === "Comptant vs crédit") next.cards[1].p.credit = 1;
              set(next);
              tell("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <details>
        <summary className={!active ? "mxcustom-active" : undefined}>
          Comparaison personnalisée · ajouter une stratégie ({cards.length}/6)
        </summary>
        {["Location nue", "Location meublée LMNP", "SCPI en direct"].map(
          (f, k) => (
            <div key={f}>
              <b>{f}</b>
              {(k === 2 ? regions : modes).map((m, j) => (
                <button
                  key={m}
                  className={
                    cards.some((c) => c.code === k * 3 + j)
                      ? "mxincluded"
                      : undefined
                  }
                  disabled={limit}
                  onClick={() =>
                    update({ cards: [...cards, card(k * 3 + j, cards.length)] })
                  }
                >
                  + {m}
                </button>
              ))}
            </div>
          ),
        )}
      </details>
      <div className="mxstep">02　/　Votre projet</div>
      <div className="gridm mxbase">
        {inputs(
          common,
          (common) => update({ common }),
          "capital",
          "years",

          "alternative",
          "inflation",
        )}
        <label>
          TMI du foyer
          <select
            value={common.tmi}
            onChange={(e) => {
              const tmi = +e.target.value,
                parts = d.parts || 1;
              update({
                common: { ...common, tmi },
                parts,
                income: exampleIncome(tmi) * parts,
              });
            }}
          >
            {rates2026.map((t) => (
              <option key={t} value={t}>
                {t} %
              </option>
            ))}
          </select>
        </label>
        {number("Réserve hors projet €", d.safe, (safe) => update({ safe }))}
        <label>
          Comparaison
          <select
            value={common.equal}
            onChange={(e) =>
              update({ common: { ...common, equal: +e.target.value } })
            }
          >
            <option value={0}>Même apport initial</option>
            <option value={1}>Même effort financier</option>
          </select>
        </label>
        {common.equal === 1 &&
          inputs(common, (common) => update({ common }), "budget")}
      </div>
      <p className="mxhint">
        Une TMI sélectionnée préremplit un revenu illustratif. Ajustez le revenu
        net imposable hors projet et les parts pour recalculer la tranche et les impôts du projet.
      </p>
      <div className="gridm">
        {number("Revenu imposable du foyer (€ / an)", d.income, (income) =>
          update({
            income,
            common: { ...common, tmi: bracket(income, d.parts) },
          }),
        )}
        {number("Parts fiscales", d.parts, (parts) =>
          update({
            parts,
            common: { ...common, tmi: bracket(d.income, parts) },
          }),
        )}
      </div>
      <details>
        <summary>Situation du foyer · montants annuels</summary>
        <div className="gridm">
          {inputs(
            common,
            (common) => update({ common }),
            "global",
            "professional",
            "otherRent",
            "otherBic",
            "prior",
            "previous",
          )}
        </div>
      </details>
      <p>
        Apport commun hors réserve · {fmt(common.capital - d.safe)}. Le prix du
        bien est déduit de l’enveloppe après frais. Les raccourcis remplacent
        les cartes. Enregistrez avant de changer de scénario.
      </p>
      <div className="mxstep">03　/　Vos stratégies</div>
      {cards.map((c, i) => {
        const { p, k, mode } = c,
          sc = k === 2,
          lm = k === 1;
        const patch = (v: Partial<Choice>) => changeCard(i, v);
        const edit = (v: Partial<Inputs>) => patch({ p: { ...p, ...v } });
        const group = (...keys: (keyof typeof fields)[]) =>
          inputs(p, edit, ...keys);
        function move(j: number) {
          const a = cards.slice();
          a.splice(j, 0, ...a.splice(i, 1));
          update({ cards: a });
        }
        const micro = lm ? "bicMicro" : "bareMicro",
          lock = lm ? "lockLM" : "lockBare";
        return (
          <div key={i} className={"mxchoice family" + k}>
            <details>
              <summary>
                {labels[i]}
                {p.credit ? "" : " · Comptant"}{" "}
                <span className="mxedit">Modifier</span>
              </summary>
              <div className="gridm">
                <label>
                  Renommer
                  <input
                    maxLength={26}
                    value={c.name}
                    placeholder={title(c)}
                    onChange={(e) => patch({ name: e.target.value })}
                  />
                </label>
                {!sc && (
                  <>
                    <label>
                      Gestion
                      <select
                        value={mode}
                        onChange={(e) => {
                          const m = +e.target.value;
                          patch({
                            mode: m,
                            code: k * 3 + m,
                            p: { ...p, concierge: +(m === 2) },
                          });
                        }}
                      >
                        {modes.map((m, j) => (
                          <option key={m} value={j}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Fiscalité
                      <select
                        value={p[micro]}
                        onChange={(e) => edit({ [micro]: +e.target.value })}
                      >
                        <option value={0}>Réel</option>
                        <option value={1}>
                          {lm ? "Micro-BIC" : "Micro-foncier"}
                        </option>
                      </select>
                    </label>
                  </>
                )}
                <label>
                  Financement
                  <select
                    value={p.credit}
                    onChange={(e) => edit({ credit: +e.target.value })}
                  >
                    <option value={0}>Comptant</option>
                    <option value={1}>Crédit</option>
                  </select>
                </label>
                {!!p.credit && (
                  <>
                    {number("Emprunt €", c.loan, (loan) => patch({ loan }))}
                    {group(
                      "term",
                      "rate",
                      "insurance",
                      "file",
                      "guarantee",
                      "grace",
                      "ira",
                    )}
                  </>
                )}
              </div>
              {sc ? (
                <>
                  <p>
                    Fiscalité indicative des revenus fonciers. Vérifiez la
                    répartition des revenus, les conventions et les taux sur le
                    relevé fiscal de la société de gestion. La répartition
                    patrimoniale ne donne qu’une approximation des revenus par
                    pays.
                  </p>
                  {c.code === 9 && (
                    <>
                      <select
                        aria-label="Ajouter un fonds"
                        value=""
                        onChange={(e) => {
                          const item = catalog.find(
                            (a) => String(a.s.id) === e.target.value,
                          );
                          if (!item) return;
                          const { s, france } = item;
                          const zones = (s.repartitionGeo || [])
                            .filter(
                              (g) =>
                                !french(g.name) &&
                                !(
                                  s.geography === "france" &&
                                  g.name === "Autres"
                                ),
                            )
                            .map((g) => ({
                              name: g.name,
                              share:
                                (g.value * 100) /
                                (s.repartitionGeo || []).reduce(
                                  (a, b) => a + b.value,
                                  0,
                                ),
                              method: 0,
                              local: p.local,
                              residual: p.residual,
                            }));
                          patch({
                            funds: [
                              ...c.funds,
                              {
                                name: s.name,
                                price: s.price,
                                withdraw: s.valeurRetrait!,
                                minimum: s.minInvest,
                                delay: s.delaiJouissance!,
                                france,
                                weight: c.funds.length ? 0 : 100,
                                yieldRate: p.distribution,
                                zones,
                              },
                            ],
                          });
                        }}
                      >
                        <option value="">
                          Ajouter une SCPI du référentiel
                        </option>
                        {catalog
                          .filter(
                            (a) =>
                              !a.reason &&
                              !c.funds.some((f) => f.name === a.s.name),
                          )
                          .map(({ s }) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                      {c.funds.map((f, j) => {
                        const fund = (v: Partial<Fund>) =>
                          patch({
                            funds: c.funds.map((a, b) =>
                              j === b ? { ...a, ...v } : a,
                            ),
                          });
                        return (
                          <div key={f.name}>
                            <b>{f.name}</b> · {fmt(f.price)} / retrait{" "}
                            {fmt(f.withdraw)} · {f.delay} mois · France{" "}
                            {f.france.toFixed(1)} %
                            <button
                              onClick={() =>
                                patch({
                                  funds: c.funds.filter((_, b) => b !== j),
                                })
                              }
                            >
                              Retirer
                            </button>
                            <div className="gridm">
                              {number("Poids %", f.weight, (weight) =>
                                fund({ weight }),
                              )}
                              {number(
                                "Distribution indicative %",
                                f.yieldRate!,
                                (yieldRate) => fund({ yieldRate }),
                              )}
                            </div>
                            {f.zones?.map((z, b) => (
                              <div key={b} className="gridm">
                                {z.name} · {z.share.toFixed(1)} %
                                <label>
                                  Convention à vérifier
                                  <select
                                    value={z.method}
                                    onChange={(e) =>
                                      fund({
                                        zones: f.zones?.map((a, t) =>
                                          b === t
                                            ? { ...a, method: +e.target.value }
                                            : a,
                                        ),
                                      })
                                    }
                                  >
                                    <option value={0}>
                                      Ventilation commune
                                    </option>
                                    <option value={1}>
                                      Crédit égal à l’impôt français
                                    </option>
                                    <option value={2}>Taux effectif</option>
                                  </select>
                                </label>
                                {(["local"] as const).map((key) =>
                                  number("Impôt local %", z[key], (v) =>
                                    fund({
                                      zones: f.zones?.map((a, t) =>
                                        b === t ? { ...a, [key]: v } : a,
                                      ),
                                    }),
                                  ),
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </>
                  )}
                  <div className="gridm">
                    {c.code !== 9 &&
                      group("distribution", "spread", "wait", "france")}
                    {c.code !== 9 &&
                      p.france < 100 &&
                      group("local", "creditShare")}
                    {c.code === 9 && group("creditShare")}
                    {group("priceGrowth", "divGrowth", "fee", "taxRatio")}
                  </div>
                  {(c.code === 9 || p.france < 100) && (
                    <p className="mxhint">
                      Part étrangère ouvrant droit au crédit égal à l’impôt
                      français. Le solde est modélisé au taux effectif après
                      impôt local. Les taux locaux sont des hypothèses
                      modifiables. Les autres conventions ne sont pas couvertes.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="gridm">
                    <label>
                      Base des loyers
                      <select
                        value={p[lock]}
                        onChange={(e) => edit({ [lock]: +e.target.value })}
                      >
                        <option value={0}>Rendement</option>
                        <option value={1}>Loyer</option>
                      </select>
                    </label>
                    {group(
                      p[lock]
                        ? lm
                          ? "rentLM"
                          : "rentBare"
                        : lm
                          ? "furnished"
                          : "bare",
                      "notary",
                      "agency",
                      "works",
                    )}
                    {!lm && !p.bareMicro && group("deduct")}
                    {!!mode && (
                      <>
                        {group(
                          mode === 2 ? "serviceRate" : "management",
                          "serviceFixed",
                          "serviceOnce",
                        )}
                        <label>
                          Prestations incluses
                          <input
                            value={c.services}
                            onChange={(e) =>
                              patch({ services: e.target.value })
                            }
                          />
                        </label>
                      </>
                    )}
                    {group(
                      "vacancy",
                      "unpaid",
                      "pno",
                      "gli",
                      "tax",
                      "condo",
                      "maintenance",
                      "reserve",
                      "growth",
                      "appreciation",
                      "exit",
                    )}
                    {lm &&
                      group(
                        "furniture",
                        "renew",
                        "life",
                        "cfe",
                        "accountant",
                        "extra",
                      )}
                    {lm &&
                      !p.bicMicro &&
                      group(
                        "land",
                        "structure",
                        "long",
                        "short",
                        "workLife",
                        "priorDep",
                      )}
                  </div>
                  <small>
                    Charges annuelles à votre charge. Déduisez les prestations
                    déjà incluses dans le forfait.
                  </small>
                </>
              )}
            </details>
            <button
              aria-pressed={c.video}
              disabled={!c.video && ids.length >= 3}
              onClick={() => patch({ video: !c.video })}
            >
              Inclure dans la présentation {c.video ? "✓" : ""}
            </button>
            <button
              disabled={limit}
              onClick={() =>
                update({
                  cards: [...cards, { ...structuredClone(c), video: false }],
                })
              }
            >
              Dupliquer
            </button>
            <button
              disabled={cards.length <= 2}
              onClick={() => update({ cards: cards.filter((_, j) => i !== j) })}
            >
              Supprimer
            </button>
            <button disabled={!i} onClick={() => move(i - 1)}>
              Monter
            </button>
            <button
              disabled={i === cards.length - 1}
              onClick={() => move(i + 1)}
            >
              Descendre
            </button>
          </div>
        );
      })}
      <details>
        <summary>Mes simulations · stockage local</summary>
        <input
          aria-label="Nom de la simulation"
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
        <button disabled={!output} onClick={() => persist(name)}>
          Enregistrer
        </button>
        <button disabled={!output} onClick={() => persist(name + " copie")}>
          Dupliquer la simulation
        </button>
        <button onClick={() => set(initial())}>Réinitialiser</button>
        {Object.keys(saved).map((n) => (
          <button
            key={n}
            onClick={() => {
              const v = {
                ...saved[n],
                income: saved[n].income ?? exampleIncome(saved[n].common.tmi),
                parts: saved[n].parts ?? 1,
              };
              try {
                if (
                  v.cards.some((c) =>
                    c.funds.some(
                      (f) =>
                        !catalog.some(
                          (a) =>
                            !a.reason &&
                            a.s.name === f.name &&
                            a.s.price === f.price &&
                            a.s.valeurRetrait === f.withdraw &&
                            a.s.delaiJouissance === f.delay &&
                            a.france === f.france,
                        ),
                    ),
                  )
                )
                  throw Error();
                calculate(v);
                set(v);
                rename(n);
                tell(
                  saved[n].income == null
                    ? "Ancienne simulation recalculée au barème. Vérifiez le foyer et les conventions, les anciens surcoûts fixes ne sont plus appliqués."
                    : "Configuration restaurée.",
                );
              } catch {
                tell("Configuration incompatible.");
              }
            }}
          >
            Restaurer · {n}
          </button>
        ))}
        {notice}
      </details>
      <div className="mxstep">04　/　Résultats et sensibilité</div>
      <button
        aria-pressed={d.stress}
        onClick={() => update({ stress: !d.stress })}
      >
        Stress test {d.stress ? "activé" : "désactivé"}
      </button>
      <p className="mxhint">
        Chocs du stress test {d.stress ? "appliqués" : "désactivés"} · valeurs
        −15 %, loyers −10 %, vacance doublée, charges courantes +20 %,
        distributions SCPI −20 %. Chocs maintenus sans cumul.
      </p>
      <p>
        Hypothèses illustratives. Capital, revenus et liquidité non garantis. Le
        contrôle des seuils dépend des données du foyer. Simulation hors régimes
        particuliers.
      </p>
      {problem && <p role="alert">{problem}</p>}
      {output &&
        (() => {
          const { results, parity } = output;
          const full = (i: number) => {
            const c = cards[i];
            const delay =
              c.k !== 2
                ? 0
                : c.funds.length
                  ? Math.max(...c.funds.map((f) => f.delay))
                  : c.p.wait;
            return results[i].rows[Math.ceil(delay / 12)];
          };
          const help: Record<number, string> = {
            3: "Prix du bien hors frais, travaux et mobilier, ou montant des parts souscrites.",
            9: "Flux après charges, impôts, provisions et crédit, divisé par 12. Le délai de jouissance réduit les premiers revenus.",
            7: "Impôt français, prélèvements sociaux et impôt étranger estimés sur la première année.",
            15: "Vente après frais, fiscalité et dette, réserves comprises. La liquidité dépend du marché.",
            16: "Valeur nette et flux disponibles, après déduction des apports. Les revenus ne sont comptés qu’une fois.",
            19: "Revente nette et excédents placés avec le même effort annuel pour toutes les stratégies.",
          };
          const metrics: [string, (r: Result, i: number) => number | null][] = [
            ["Budget initial", (r) => r.down + r.debt],
            ["Apport", (r) => r.down],
            ["Emprunt", (r) => r.debt],
            ["Investi", (r) => r.invested],
            [
              "Frais d’acquisition et de crédit",
              (r, i) =>
                r.down +
                r.debt -
                r.invested -
                r.unused -
                (cards[i].k === 2
                  ? 0
                  : cards[i].p.works +
                    (cards[i].k === 1 ? cards[i].p.furniture : 0)),
            ],
            ["Brut 1ʳᵉ année", (r) => r.rows[0].Brut],
            ["Charges 1ʳᵉ année", (r) => r.rows[0].Charges],
            ["Fiscalité 1ʳᵉ année", (r) => r.rows[0].Fiscalité],
            ["Net 1ʳᵉ année", (r) => r.rows[0].Net],
            ["Flux mensuel · 1ʳᵉ année", (r) => r.rows[0].Mensuel],
            ["Effort cumulé", (r) => r.last.Effort],
            ["Revenus nets cumulés", (r) => r.last.NetCumulé],
            ["Valeur finale", (r) => r.last.Valeur],
            ["Dette finale", (r) => r.last.Dette],
            [
              "Impôt et reprise à la vente",
              (r) => r.last.ImpôtPV + r.last.Reprise,
            ],
            ["Revente nette et réserves", (r) => r.last.Récupérable],
            ["Gain net global", (r) => r.last.Gain],
            ["TRI net", (r) => r.tri],
            ["Épargne capitalisée à effort égal", (_, i) => parity.savings[i]],
            ["Patrimoine à effort égal", (_, i) => parity.totals[i]],
          ];
          return (
            <>
              <h2 id="multi-results">Comparaison sur {common.years} ans</h2>
              {cards.some(
                (c) => c.k === 2 && (c.code === 9 || c.p.france < 100),
              ) && (
                <p className="mxhint">
                  Revenus étrangers · estimation au barème pour {fmt(d.income)}{" "}
                  de revenu imposable hors projet et {d.parts} part(s). Vérifiez
                  la convention et les hypothèses locales dans chaque carte
                  SCPI.
                </p>
              )}
              <div className="mxstats">
                {results.map((r, i) => (
                  <div key={i} className={"family" + cards[i].k}>
                    <b>{labels[i]}</b>
                    <span>Patrimoine à effort égal</span>
                    <strong>{fmt(parity.totals[i])}</strong>
                    <span>TRI net　{pct(r.tri)}</span>
                    <span>
                      Flux moyen (1ʳᵉ année) · {fmt(r.rows[0].Mensuel)}/mois
                    </span>
                    {cards[i].k === 2 && full(i) && (
                      <span>
                        {`Année pleine (année ${full(i).Année}) · ${fmt(full(i).Mensuel)}/mois`}
                      </span>
                    )}
                  </div>
                ))}
              </div>
              <p>
                À effort égal, chaque solution reçoit{" "}
                {fmt(parity.contributions)} de versements complémentaires
                cumulés. Les flux disponibles sont placés à {common.alternative}{" "}
                % net. Le patrimoine final inclut déjà cette épargne.
              </p>
              <details>
                <summary>Comprendre la fiscalité et les flux</summary>
                <p>
                  Barème 2026 sur les revenus 2025, constant sur la projection,
                  sans décote ni plafonnement du quotient familial. IR
                  domestique calculé par différence au barème progressif avec et sans projet. Surcoût étranger estimé par
                  différence entre l’impôt au taux moyen mondial sur le revenu
                  français et l’impôt sans revenus étrangers. Impôt local compté
                  une seule fois. Charges financières ventilées au prorata. Les
                  conventions doivent être vérifiées individuellement.
                </p>
                <p>
                  Le flux est une moyenne mensuelle. Pour les SCPI, la première
                  année civile complète après jouissance inclut les variations
                  de distribution et de crédit prévues au scénario.
                </p>
                <a href="https://www.service-public.gouv.fr/particuliers/actualites/A18045">
                  Barème de référence
                </a>{" "}
                ·{" "}
                <a href="https://www.impots.gouv.fr/formulaire/2047/declaration-des-revenus-encaisses-letranger">
                  Déclaration 2047
                </a>
              </details>
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead>
                    <tr>
                      <th>Indicateur</th>
                      {labels.map((l, i) => (
                        <th key={i} className={"family" + cards[i].k}>
                          {l}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th>Flux mensuel en année pleine</th>
                      {results.map((_, i) => (
                        <td key={i}>
                          {fmt(full(i).Mensuel)} · année {full(i).Année}
                        </td>
                      ))}
                    </tr>
                    {metrics.map(([label, get]) => (
                      <tr key={label}>
                        <th>{label}</th>
                        {results.map((r, i) => (
                          <td key={i}>
                            {label === "TRI net" ? pct(r.tri) : fmt(get(r, i)!)}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {cards.some((c) => c.k === 2) && (
                      <>
                        <tr>
                          <th>Impôt étranger · inclus 1ʳᵉ année</th>
                          {results.map((r, i) => (
                            <td key={i}>{fmt(r.rows[0].Étranger)}</td>
                          ))}
                        </tr>
                        <tr>
                          <th>Progressivité · incluse 1ʳᵉ année</th>
                          {results.map((r, i) => (
                            <td key={i}>{fmt(r.rows[0].Progressivité)}</td>
                          ))}
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
              <Sensitivity config={d} labels={labels} />
              <h3>Votre présentation</h3>
              <button aria-pressed={!expert} onClick={() => setExpert(false)}>
                Pédagogique
              </button>
              <button aria-pressed={expert} onClick={() => setExpert(true)}>
                Expert
              </button>
              <p>
                {expert
                  ? "Fiscalité, gain global et patrimoine à effort égal avec placement des excédents."
                  : "De l’apport au gain net, sans réinvestissement. Le bouton ⓘ ou la touche I affiche le calcul et suspend le défilement."}
              </p>
              <p>
                {ids.length < 2
                  ? "Sélectionnez 2 ou 3 stratégies à présenter."
                  : "Sélection · " +
                    ids.map((i) => videoName(cards[i])).join(" / ")}
              </p>
              <label>
                Défilement
                <select
                  value={d.seconds}
                  onChange={(e) => update({ seconds: +e.target.value })}
                >
                  {[0, 5, 7, 10, 15].map((n) => (
                    <option value={n} key={n}>
                      {n ? n + " secondes" : "Manuel"}
                    </option>
                  ))}
                </select>
              </label>
              {ids.length >= 2 && (
                <Presentation
                  topic={
                    d.stress
                      ? "Stress test"
                      : expert
                        ? "Analyse détaillée"
                        : "Stratégies immobilières"
                  }
                  seconds={d.seconds}
                  palette={videoColors(ids.map((i) => cards[i]))}
                  prepare={expert ? undefined : () => story(d, ids, results)}
                  context={
                    fmt(common.capital - d.safe) +
                    " d’apport · " +
                    common.years +
                    " ans · TMI " +
                    common.tmi +
                    " %"
                  }
                  slides={
                    !expert
                      ? []
                      : [3, 9, 7, 15, 16, 19].map((j) => ({
                          title: j === 9 ? "1ʳᵉ année" : metrics[j][0],
                          info: help[j],
                          detail:
                            j === 9
                              ? ids.map((i) =>
                                  cards[i].k === 2
                                    ? "Moyenne mensuelle · année pleine (année " +
                                      full(i).Année +
                                      ") · " +
                                      fmt(full(i).Mensuel) +
                                      "/mois"
                                    : "Moyenne mensuelle",
                                )
                              : undefined,
                          labels: ids.map(
                            (i) =>
                              videoName(cards[i]) +
                              (cards[i].p.credit ? " · crédit" : ""),
                          ),
                          values: ids.map((i) => metrics[j][1](results[i], i)),
                          note:
                            j === 19
                              ? "Excédents placés à " +
                                common.alternative +
                                " % net par an."
                              : "Simulation illustrative · résultats non garantis.",
                        }))
                  }
                />
              )}
              <Contact
                summary={labels.join(" / ") + " · " + common.years + " ans"}
                amount={fmt(common.capital - d.safe)}
                onContact={onContact}
              />
            </>
          );
        })()}
    </section>
  );
}

function Sensitivity({ config, labels }: { config: Config; labels: string[] }) {
  const [open, toggle] = useState(false);
  const [spread, adjust] = useState(0.5);
  const ref = config.cards.findIndex((c) => c.k === 2);
  function compare() {
    if (!Number.isFinite(spread) || spread <= 0 || spread > 10)
      return (
        <p role="alert">
          Choisissez un écart supérieur à 0 et inférieur ou égal à 10 points.
        </p>
      );
    function totals(shift: number, only?: number) {
      return calculate({
        ...config,
        cards: config.cards.map((c, i) => {
          if (only !== undefined && i !== only) return c;
          const key = c.k === 2 ? "priceGrowth" : "appreciation";
          return { ...c, p: { ...c.p, [key]: c.p[key] + shift } };
        }),
      }).parity.totals;
    }
    try {
      const low = totals(-spread),
        base = totals(0),
        high = totals(spread);
      function crossing(i: number) {
        if (ref < 0 || config.cards[i].k === 2) return "—";
        const current = config.cards[i].p.appreciation;
        const diff = (rate: number) => {
          const v = totals(rate - current, i);
          return v[i] - v[ref];
        };
        let l = -5,
          h = 10;
        if (diff(l) > 0 || diff(h) < 0) return "Hors plage";
        for (let n = 0; n < 15; n++) {
          const mid = (l + h) / 2;
          if (diff(mid) >= 0) h = mid;
          else l = mid;
        }
        return pct(h);
      }
      return (
        <>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Patrimoine final</th>
                  <th>Prudent</th>
                  <th>Central</th>
                  <th>Favorable</th>
                  {ref >= 0 && <th>Seuil annuel du logement</th>}
                </tr>
              </thead>
              <tbody>
                {labels.map((label, i) => (
                  <tr key={i}>
                    <th>{label}</th>
                    <td>{fmt(low[i])}</td>
                    <td>{fmt(base[i])}</td>
                    <td>{fmt(high[i])}</td>
                    {ref >= 0 && <td>{crossing(i)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ref >= 0 && (
            <p>
              Le seuil est la revalorisation annuelle du logement qui égalise le
              patrimoine à effort égal avec « {labels[ref]} », hypothèses de
              cette SCPI inchangées. Recherche indicative entre −5 % et +10 %
              par an.
            </p>
          )}
        </>
      );
    } catch {
      return (
        <p role="alert">
          Écart incompatible avec les hypothèses sélectionnées.
        </p>
      );
    }
  }
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>Sensibilité à la revalorisation des biens et des parts</summary>
      <p>
        Les scénarios prudent et favorable retranchent ou ajoutent le même écart
        à la variation annuelle du prix de chaque actif. Les revenus et les
        autres paramètres restent identiques.
      </p>
      <label>
        Écart annuel en points
        <input
          type="number"
          step="0.1"
          min="0.1"
          max="10"
          value={Number.isFinite(spread) ? spread : ""}
          onChange={(e) => adjust(e.target.valueAsNumber)}
        />
      </label>
      {open && compare()}
    </details>
  );
}

type Page = {
  largeDetail?: boolean;
  title: string;
  labels: string[];
  values: (number | null)[];
  note: string;
  info: string;
  detail: string[];
  calculation: string[];
  unit?: string;
  display?: string[];
};
function videoName(c: Choice) {
  if (c.name.trim() || c.k === 2) return title(c);
  const kind = c.k ? "LMNP" : "Location nue";
  const regime = (c.k ? c.p.bicMicro : c.p.bareMicro) ? "micro" : "réel";
  return (
    kind +
    " au " +
    regime +
    " · " +
    ["gestion directe", "agence", "conciergerie"][c.mode]
  );
}
function videoColors(cards: Choice[]) {
  const used = new Set<string>();
  const colors = ["#79bbff", "#cca5ff", "#44e3bb", "#ffcb76"];
  const reserved = cards.map((c) => colors[c.k]);
  return reserved.map((color) => {
    const value = used.has(color)
      ? colors.find((x) => !used.has(x) && !reserved.includes(x))!
      : color;
    used.add(value);
    return value;
  });
}
function story(d: Config, ids: number[], results: Result[]): Page[] {
  const cards = ids.map((i) => d.cards[i]),
    rows = ids.map((i) => results[i]);
  const { years } = d.common,
    capital = d.common.capital - d.safe;
  const names = cards.map((c) => {
    if (c.name.trim() || c.k === 2) return videoName(c);
    const kind = c.k ? "LMNP" : "Location nue";
    const micro = c.k ? c.p.bicMicro : c.p.bareMicro;
    return kind + (micro ? " micro" : " au réel") +
      ["", " · agence", " · conciergerie"][c.mode];
  });
  const labels = names.map(
    (name, i) =>
      name +
      (cards[i].p.credit ? " · crédit" : "") +
      (names.filter((n) => n === name).length > 1
        ? " · " + String.fromCharCode(65 + i)
        : ""),
  );
  const year =
    1 +
    Math.ceil(
      Math.max(
        ...cards.map((c) =>
          c.k !== 2
            ? 0
            : c.funds.length
              ? Math.max(...c.funds.map((f) => f.delay))
              : c.p.wait,
        ),
      ) / 12,
    );
  const cash = (r: Result) => r.rows.reduce((t, y) => t + y.Flux, 0);
  const gain = (r: Result) => cash(r) + r.last.Récupérable - capital;
  const selected = rows.map((r, i) => {
    const c = cards[i],
      p = c.p,
      y = r.rows[year - 1],
      z = r.last;
    const annual = y.Brut - y.Charges - y.IR - y.PS - y.Étranger - y.IFI;
    const tax = y.IR + y.PS + y.Étranger + y.IFI;
    const extra = annual - y.Flux - y.Provision - 12 * y.Mensualité;
    const fees =
      r.down +
      r.debt -
      r.invested -
      r.unused -
      (c.k === 2 ? 0 : p.works + (c.k === 1 ? p.furniture : 0));
    const reserve = r.rows.reduce(
      (t, a) => t + a.Provision - a.RéserveUtilisée,
      0,
    );
    const costs = z.ImpôtPV + z.Reprise + z.Indemnité + z.Portage;
    const price = c.k === 2 ? p.priceGrowth : p.appreciation;
    const text = (pairs: [string, number][]) =>
      pairs
        .filter(([, v]) => Math.abs(v) >= 0.5)
        .map(([label, v]) => label + " " + fmt(v))
        .join(" · ");
    const rate =
      c.k === 2
        ? c.funds.length
          ? null
          : p.distribution
        : c.k
          ? p.lockLM
            ? null
            : p.furnished
          : p.lockBare
            ? null
            : p.bare;
    const gross = c.k === 2 ? "Distribution" : "Loyer";
    const rateText =
      rate === null
        ? gross + " personnalisé"
        : gross + (c.k === 2 ? " brute " : " brut ") + pct(rate);
    return {
      r,
      y,
      z,
      c,
      price,
      tax,
      fees,
      reserve,
      costs,
      text,
      rateText,
      purchase:
        c.k === 2
          ? "Écart de retrait " + fmt(r.invested - r.withdrawal!) + (fees > 0.5 ? " · frais " + fmt(fees) : "")
          : text([
              [p.agency || p.credit ? "Frais" : "Notaire", fees],
              ["Travaux", p.works],
              ["Mobilier", c.k === 1 ? p.furniture : 0],
            ]) || "Sans frais initiaux",
      out: text([
        ["Provision", y.Provision],
        ["Prêt", 12 * y.Mensualité],
        ["Autres sorties", extra],
      ]),
      sale:
        text([
          ["− Frais", z.Sortie],
          ["− Impôt de vente", z.ImpôtPV],
          ["− Autres retenues", costs - z.ImpôtPV],
          ["− Dette", z.Dette],
          ["+ Réserve", reserve],
          ["+ Solde", r.unused],
        ]) || "Sans retenue",
    };
  });
  const pages: Page[] = [];
  type Item = (typeof selected)[number];
  function add(
    title: string,
    note: string,
    info: string,
    value: (a: Item) => number,
    detail: (a: Item) => string,
    calc: (a: Item) => string,
  ) {
    pages.push({
      largeDetail: true,
      title,
      labels,
      note,
      info,
      values: selected.map(value),
      detail: selected.map(detail),
      calculation: selected.map(calc),
    });
  }
  add(
    "Que faire de " + fmt(capital) + " ?",
    "Même apport · taux hypothétiques · foyer " + fmt(d.income) + "/an · " + d.parts + (d.parts > 1 ? " parts fiscales" : " part fiscale"),
    "Budget du projet = apport personnel + emprunt.",
    (a) => a.r.down + a.r.debt,
    (a) => a.rateText + (a.c.k === 2 && !a.c.funds.length ? " · France " + a.c.p.france + " %" : "") + " · " + (a.r.debt ? "avec crédit" : "au comptant"),
    (a) => fmt(a.r.down) + " d’apport + " + fmt(a.r.debt) + " de prêt",
  );
  if (rows.every((r) => !r.debt)) pages[0].display = rows.map(r => fmt(r.down));
  const period = year === 1 ? "1ʳᵉ année" : year + "ᵉ année";
  add(
    "Que finance le budget ?",
    "Prix du logement hors frais et aménagements. Pour les parts, l’écart de retrait intervient à la sortie.",
    "Le prix de retrait des parts intervient à la revente. Les frais bancaires sont déduits à l’achat.",
    (a) => a.r.invested,
    (a) => a.purchase,
    (a) =>
      a.c.k === 2
        ? "Retrait initial estimé " + fmt(a.r.withdrawal!)
        : fmt(a.r.down + a.r.debt) +
          " − " +
          fmt(a.r.down + a.r.debt - a.r.invested) +
          " de frais et aménagements",
  );
  add(
    "Quels revenus bruts par an ?",
    period + " · avant charges et fiscalité. Loyers après vacance et impayés.",
    "Les premiers versements de SCPI dépendent du délai de jouissance.",
    (a) => a.y.Brut,
    (a) => a.rateText + (year > 1 ? " · 1ʳᵉ année " + fmt(a.r.rows[0].Brut) : ""),
    (a) => a.c.k === 2
      ? a.c.funds.length ? "Délais propres à chaque SCPI" : "Délai de jouissance " + a.c.p.wait + " mois"
      : "Vacance " + pct(Math.min(100, a.c.p.vacancy * (d.stress ? 2 : 1))) +
        " · impayés " + pct(a.c.p.unpaid),
  );
  add(
    "Quelles charges par an ?",
    period + " · la réserve est mise de côté en plus des charges.",
    "La taxe foncière et la CFE éventuelle figurent dans les charges. Les réserves inutilisées sont récupérées à la sortie.",
    (a) => a.y.Charges,
    (a) => a.c.k === 2 ? "Gestion déjà intégrée à la distribution" :
      a.text([["Gestion", a.y.Gestion], ["Réserve en plus", a.y.Provision]]) || "Hors crédit",
    (a) => a.c.k === 2 ? "Aucune charge de gestion ajoutée" :
      a.text([["Gestion", a.y.Gestion], ["Autres charges", a.y.Charges - a.y.Gestion],
        ["Réserve en plus", a.y.Provision]]) || "Aucune charge",
  );
  add(
    "Quels impôts par an ?",
    period + " · impôt sur le revenu, prélèvements sociaux, impôt étranger et IFI éventuel.",
    "Impôt estimé par tranches. L’effet des revenus étrangers sur le taux français est isolé. Vérifier les conventions par pays.",
    (a) => a.tax,
    (a) => a.text([["IR français", a.y.IR], ["Prélèvements sociaux", a.y.PS],
      ["Étranger", a.y.Étranger], ["IFI", a.y.IFI]]) || "Aucun impôt estimé",
    (a) => a.text([["IR hors progressivité étrangère", a.y.IR - a.y.Progressivité],
      ["Progressivité", a.y.Progressivité], ["Prélèvements sociaux", a.y.PS],
      ["Étranger", a.y.Étranger], ["IFI", a.y.IFI]]) || "Aucun impôt estimé",
  );
  add(
    "Quel revenu net par mois ?",
    period + " · moyenne après charges, impôts, réserves et crédit éventuel.",
    "Flux annuel disponible divisé par 12. Les versements peuvent être irréguliers.",
    (a) => a.y.Mensuel,
    (a) => year > 1 ? "1ʳᵉ année " + fmt(a.r.rows[0].Mensuel) + "/mois" : "Moyenne mensuelle",
    (a) =>
      fmt(a.y.Brut) +
      " bruts − " +
      fmt(a.y.Charges) +
      " de charges − " +
      fmt(a.tax) +
      " d’impôts" +
      (a.out ? " · " + a.out : "") +
      " = " +
      fmt(a.y.Flux) +
      "/an",
  );
  add(
    "Quels revenus nets sur " + years + " ans ?",
    "Somme des flux disponibles, sans placer les excédents.",
    "Chaque année compte pour son montant réel. Les dépenses et les mois sans revenus sont inclus.",
    (a) => cash(a.r),
    (a) =>
      "1ʳᵉ année " +
      fmt(a.r.rows[0].Flux) +
      " · années 2 à " + years + " → " +
      fmt(cash(a.r) - a.r.rows[0].Flux),
    (a) =>
      fmt(a.z.NetCumulé) +
      " nets − " +
      fmt(a.z.NetCumulé - cash(a.r)) +
      " de provisions, crédit et autres sorties",
  );
  add(
    "Quel capital à la sortie ?",
    "Après frais, impôts et remboursement du prêt. La réserve inutilisée est restituée.",
    "Valeur à terme − frais de sortie − fiscalité − dette + réserves et solde non investi.",
    (a) => a.z.Récupérable,
    (a) => "Valeur " + fmt(a.z.Valeur) + " · " + a.sale,
    (a) => pct(a.price) + "/an · " + a.sale,
  );
  add(
    "Quel gain net en " + years + " ans ?",
    "Flux cumulés + revente nette − apport. Sans réinvestissement. Arrondis à l’euro.",
    "Le capital de départ est retiré une seule fois. Le remboursement du prêt est déjà intégré. Montants arrondis.",
    (a) => gain(a.r),
    (a) => fmt(cash(a.r)) + " + " + fmt(a.z.Récupérable) + " − " + fmt(capital),
    (a) =>
      "Flux " +
      fmt(cash(a.r)) +
      " · revente " +
      fmt(a.z.Récupérable) +
      " · apport " +
      fmt(capital),
  );
  const ref = cards.findIndex((c) => c.k === 2);
  if (ref >= 0 && cards.some((c) => c.k !== 2)) {
    const target = gain(rows[ref]);
    const values = selected.map((a) => {
      if (a.c.k === 2) return null;
      const diff = (appreciation: number) => {
        const p = { ...a.c.p, appreciation };
        const trial = calculate({ ...d, cards: [{ ...a.c, p }] }).results[0];
        return gain(trial) - target;
      };
      try {
        let lo = -5,
          hi = 10;
        if (diff(lo) > 0 || diff(hi) < 0) return null;
        for (let step = 0; step < 16; step++) {
          const mid = (lo + hi) / 2;
          if (diff(mid) >= 0) hi = mid;
          else lo = mid;
        }
        return hi;
      } catch {
        return null;
      }
    });
    pages.push({
      title: "Quelle évolution pour égaler la SCPI ?",
      labels,
      values,
      unit: "%",
      display: values.map((v, i) =>
        i === ref
          ? "Référence"
          : cards[i].k === 2
            ? "—"
            : v === null
              ? "N/D"
              : pct(v) + "/an",
      ),
      detail: selected.map((a, i) =>
        i === ref
          ? "Gain cible " + fmt(target)
          : a.c.k === 2
            ? "Autre portefeuille"
            : "Variation actuelle " + pct(a.price) + "/an",
      ),
      calculation: selected.map((a, i) =>
        i === ref
          ? "Prix des parts " + pct(a.price) + "/an"
          : a.c.k === 2
            ? "Hors comparaison"
            : "Gain actuel " + fmt(gain(a.r)) + " · cible " + fmt(target),
      ),
      note: "Variation annuelle du prix du logement à gain net égal, sans réinvestissement.",
      info: "Seul le prix du logement varie. Recherche entre −5 % et +10 % par an, fiscalité de vente recalculée. N/D si seuil non déterminé.",
    });
  }
  return pages;
}
