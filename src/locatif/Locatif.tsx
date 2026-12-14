import Presentation, { percentVideo } from "../components/Presentation";
import { ApportRapide } from "./ApportRapide";
import * as seo from "./seo.mjs";
import { Workspace } from "./Workspace";
import { Contact, measure } from "./Contact";
import { unpack, type Rules } from "./session";
import { useState, useEffect, useRef } from "react";
import {
  LineChart,
  Line,
  ResponsiveContainer,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { TMISelector } from "../components/simulators/TMISelector";
import { scpiData } from "../data/scpiData";
import {
  defaults,
  finance,
  equalEffort,
  headings,
  project,
  annualRent,
  type Fund,
  type Inputs,
} from "./engine";
import { profiles, preset, indicator, median, ranges } from "./scenarios";
import { law } from "./fiscal";
import "./locatif.css";

type Key = keyof Inputs;
type Result = ReturnType<typeof project>;
const fmt = (x: number) => Math.round(x).toLocaleString("fr-FR") + " €";
const pct = (x: number | null) =>
  x === null ? "Indéterminé" : x.toFixed(2).replace(".", ",") + " %";
const colors = ["#2563eb", "#8246cd", "#00856b"];
const graphs = [
  "Net",
  "Patrimoine",
  "Dette",
  "Effort",
  "Fiscalité",
  "Récupérable",
] as const;
const titles = [
  "Revenus nets annuels",
  "Patrimoine net de dette",
  "Capital restant dû",
  "Effort cumulé",
  "IR, PS, impôt étranger et taxe d’habitation cumulés",
  "Revente nette de dette et d’impôts",
];
const french = (name: string) =>
  /^(France|Île-de-France|Ile-de-France|PACA|Occitanie|Auvergne|Hauts-de-France|Pays de la Loire|Bretagne|Grand Est|La Réunion|Nouvelle-Aquitaine|Bourgogne|Centre-Val|Normandie|12 métropoles|Nice|Métropoles|Grand Paris|Paris|Régions|Autres régions)/i.test(
    name,
  );
const cadenceOf = (v?: string) =>
  /^mensuel/i.test(v || "")
    ? 1
    : /^trimestriel(le)?$/i.test(v || "")
      ? 3
      : /^annuel/i.test(v || "")
        ? 12
        : 0;
const catalog = scpiData.map((s) => {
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
const sample = scpiData
  .filter(
    (s) =>
      s.maximusPublicationStatus !== "published_with_reserves" &&
      /^2025(-RA)?$/.test(s.distributionReferencePeriod || "") &&
      s.distributionReferenceUrl?.startsWith("https://") &&
      Number.isFinite(s.yield),
  )
  .map((s) => s.yield);
const historical = median(sample);
function download(
  r: Result,
  k: number,
  tag: string,
  names: string[],
  monthly = false,
) {
  const rows = [
    Object.keys(monthly ? r.monthly[0] : r.last).join(";"),
    ...(monthly ? r.monthly : r.rows).map((row) =>
      Object.values(row)
        .map((x) => x.toFixed(2).replace(".", ","))
        .join(";"),
    ),
  ];
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + rows.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = names[k] + (monthly ? "-mensuel-" : "-") + tag + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export default function Locatif({ onContact }: { onContact: () => void }) {
  const [cashKey, resetCash] = useState(0);
  const [personal, set] = useState({ ...defaults, managementView: 1 });
  const [profile, switchTo] = useState(1);
  const [stress, shock] = useState(false);
  const [stablePrice, setStablePrice] = useState(false);
  const p = preset(personal, profile, stablePrice);
  const names = headings(p);
  const [expert, show] = useState(false),
    [graph, choose] = useState(0);
  const [ids, pick] = useState<number[]>([]),
    [weights, weight] = useState<number[]>([]);
  const [real, toggle] = useState(false);
  const [place, locate] = useState(""),
    [manual, country] = useState(""),
    [rates, setRates] = useState<Record<number, number>>({}),
    [cadence, setCadence] = useState<Record<number, number>>({}),
    [rules, setRules] = useState<Rules>({}),
    [issue, warn] = useState("");
  const started = useRef(false),
    completed = useRef(false);
  const settings = {
    personal,
    profile,
    stablePrice,
    stress,
    place,
    real,
    ids,
    fundNames: ids.map(
      (id) => catalog.find((a) => a.s.id === id)?.s.name || "",
    ),
    weights,
    manual,
    rates,
    cadence,
    rules,
  };
  function restore(token: string) {
    const x = unpack(
      token,
      catalog.filter((a) => !a.reason).map((a) => a.s.id),
    );
    if (
      x.ids.some(
        (id, i) =>
          catalog.find((a) => a.s.id === id)?.s.name !== x.fundNames?.[i],
      )
    )
      throw Error("La référence du fonds a changé. Vérifiez le catalogue.");
    resetCash(k => k + 1);
    set(x.personal);
    switchTo(x.profile);
    setStablePrice(!!x.stablePrice);
    shock(x.stress);
    locate(x.place);
    toggle(x.real);
    pick(x.ids);
    weight(x.weights);
    country(x.manual);
    setRates(x.rates);
    setCadence(x.cadence);
    setRules(x.rules);
    show(true);
    warn("");
  }
  useEffect(() => {
    if (location.hash.startsWith("#v5="))
      try {
        restore(location.hash.slice(4));
      } catch {
        warn(
          "Lien incomplet ou incompatible. Les valeurs par défaut sont affichées.",
        );
      }
  }, []);
  const selected = ids.map((id) => catalog.find((x) => x.s.id === id)!);
  function select(next: number[]) {
    pick(next);
    weight(next.map(() => 100 / next.length));
  }
  const change = (key: Key, x: number) => {
    if (key === "managementView" && x === 1) {
      set((old) => ({ ...old, managementView: 1, same: 0 }));
      return;
    }
    if (key === "bare" || key === "furnished") {
      set({ ...p, [key]: x, [key === "bare" ? "lockBare" : "lockLM"]: 0 });
      switchTo(3);
      return;
    }
    if (key in ranges) {
      set({ ...p, [key]: x });
      switchTo(3);
    } else set((old) => ({ ...old, [key]: x }));
  };
  const [hint, setHint] = useState<{
    key: Key;
    pinned: boolean;
    offset: number;
    above: boolean;
  } | null>(null);
  useEffect(() => {
    if (!hint) return;
    function close() {
      setHint(null);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    function outside(e: Event) {
      if (!(e.target instanceof Element && e.target.closest(".loc .reference")))
        close();
    }
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", close);
    };
  }, [hint]);
  function reveal(key: Key, button: HTMLElement, pinned: boolean) {
    const rect = button.getBoundingClientRect();
    const width = Math.min(272, window.innerWidth - 32);
    const left = Math.max(
      16,
      Math.min(
        window.innerWidth - width - 16,
        rect.left + (rect.width - width) / 2,
      ),
    );
    setHint({
      key,
      pinned,
      offset: left - rect.left,
      above: rect.bottom + 180 > window.innerHeight && rect.top > 180,
    });
  }
  function field(
    key: Key,
    label: string,
    max = 100000000,
    min = 0,
    step = 0.01,
  ) {
    const actual =
      key === "bare" || key === "furnished"
        ? (annualRent(p, key === "bare" ? 0 : 1) * 100) /
          quote(key === "bare" ? 0 : 1)
        : p[key];
    const signal = indicator(key, actual);

    const guide =
      key === "distribution" && historical !== null
        ? "Médiane TD 2025 · " +
          pct(historical) +
          " (" +
          sample.length +
          " SCPI)"
        : key === "rate"
          ? "Moyenne habitat · 3,37 % · oct. 2026"
          : key === "notary"
            ? "Ancien · environ 7 à 8 %"
            : key === "management" || key === "gli"
              ? "Selon votre contrat"
              : key === "tax" || key === "cfe"
                ? "Selon votre avis d’imposition"
                : key === "condo"
                  ? "Selon le décompte du syndic"
                  : null;
    const active = hint?.key === key;
    return (
      <div key={key} className="numberCell">
        <label>
          {label}
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            value={Number.isFinite(actual) ? Number(actual.toFixed(5)) : ""}
            onChange={(e) => change(key, e.target.valueAsNumber)}
          />
        </label>
        {expert && (guide || signal) && (
          <div className="guide">
            <span>
              {guide || "Scénario central · " + signal?.range[1] + " %"}
            </span>
            {signal && (
              <span
                className="reference"
                onPointerLeave={() => {
                  if (active && !hint.pinned) setHint(null);
                }}
              >
                <button
                  type="button"
                  className="badge"
                  data-level={signal.level}
                  aria-label={"Repères · " + label + " · " + signal.label}
                  aria-expanded={active}
                  aria-describedby={active ? "ref-" + key : undefined}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse" && !hint?.pinned)
                      reveal(key, e.currentTarget, false);
                  }}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible"))
                      reveal(key, e.currentTarget, false);
                  }}
                  onBlur={() => {
                    if (active) setHint(null);
                  }}
                  onClick={(e) => {
                    if (active && hint.pinned) setHint(null);
                    else reveal(key, e.currentTarget, true);
                  }}
                >
                  {signal.label} <span aria-hidden="true">ⓘ</span>
                </button>
                {active && (
                  <span
                    role="tooltip"
                    id={"ref-" + key}
                    className={"tip" + (hint.above ? " above" : "")}
                    style={{ left: hint.offset }}
                  >
                    <strong>Hypothèses du simulateur</strong>
                    {signal.range.map((x, i) => (
                      <span key={i}>
                        {profiles[i]}
                        <em>{x} %</em>
                      </span>
                    ))}
                    <span>
                      Hors de cette plage, vérifiez la saisie. Seuils fictifs du
                      14/12/2026.
                    </span>
                  </span>
                )}
              </span>
            )}
          </div>
        )}
      </div>
    );
  }
  const percent = (key: Key, label: string, min = 0) =>
    field(key, label + " (%)", 100, min);
  function mode(key: Key, label: string, zero: string, one: string) {
    return (
      <label>
        {label}
        <select value={p[key]} onChange={(e) => change(key, +e.target.value)}>
          <option value={0}>{zero}</option>
          <option value={1}>{one}</option>
        </select>
      </label>
    );
  }
  const quote = (k: number) => finance(p, k).price;
  function amount(k: number) {
    const kind =
      k === 2 ? "Souscription SCPI" : k ? "Achat meublé" : "Achat nu";
    return (
      <label>
        {kind} hors frais (€)
        <input
          type="number"
          step="any"
          min={1}
          value={
            Number.isFinite(quote(k)) ? Math.round(quote(k) * 100) / 100 : ""
          }
          onChange={(e) => {
            const target = e.target.valueAsNumber;
            const cost =
              target * (k === 2 ? 1 : 1 + p.notary / 100) +
              (k === 2
                ? 0
                : p.agency + p.works + (k === 1 || p.same ? p.furniture : 0)) +
              finance(p, k).fees;
            change(
              p.credit ? "total" : "capital",
              Math.round(cost * 100) / 100,
            );
          }}
        />
      </label>
    );
  }
  function monthly(k: number) {
    const lock = k ? "lockLM" : "lockBare",
      rent = k ? "rentLM" : "rentBare";
    const amount = annualRent(p, k) / 12;
    return (
      <div>
        <label>
          Loyer {k ? "meublé" : "nu"} HC / mois (€)
          <input
            type="number"
            value={Number.isFinite(amount) ? Number(amount.toFixed(2)) : ""}
            min={0}
            step="any"
            onChange={(e) =>
              set({ ...personal, [lock]: 1, [rent]: e.target.valueAsNumber })
            }
          />
        </label>
        <button
          aria-pressed={!!p[lock]}
          onClick={() => {
            if (p[lock])
              change(k ? "furnished" : "bare", (amount * 1200) / quote(k));
            else set({ ...personal, [lock]: 1, [rent]: amount });
          }}
        >
          {p[lock] ? "Loyer fixe · libérer" : "Fixer le loyer"}
        </button>
      </div>
    );
  }
  function choices(key: Key, label: string, items: [number, string][]) {
    return (
      <label>
        {label}
        <select value={p[key]} onChange={(e) => change(key, +e.target.value)}>
          {items.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const geos = (s: (typeof scpiData)[number]) => {
    const geo = s.repartitionGeo || [],
      sum = geo.reduce((a, x) => a + x.value, 0);
    return geo
      .filter(
        (g) =>
          !french(g.name) && !(s.geography === "france" && g.name === "Autres"),
      )
      .map((g) => ({
        name: g.name,
        share: (g.value * 100) / sum,
        ...(rules[g.name] || {
          method: 0,
          local: p.local,
          residual: p.residual,
        }),
      }));
  };
  const countries = [
    ...new Set(
      real
        ? selected.flatMap(({ s }) => geos(s).map((g) => g.name))
        : manual
          ? [manual]
          : [],
    ),
  ];
  const funds: Fund[] = real
    ? selected.map(({ s, france }, i) => ({
        name: s.name,
        price: s.price,
        withdraw: s.valeurRetrait!,
        delay: s.delaiJouissance!,
        france,
        weight: weights[i],
        minimum: s.minInvest,
        yieldRate: rates[s.id],
        cadence: cadence[s.id] || cadenceOf(s.versementLoyers) || p.payEvery,
        zones: geos(s),
      }))
    : [];
  const scenario = { ...p };
  if (!real && manual && rules[manual]?.method) {
    scenario.local = rules[manual].local;
    scenario.residual = scenario.effective = rules[manual].residual;
  }
  function updateCountry(n: string, field: string, x: number) {
    const prior = rules[n] || {
      local: p.local,
      residual: p.residual,
      method: 0,
    };
    setRules({ ...rules, [n]: { ...prior, [field]: x } });
  }
  const simulate = (shocked: boolean) =>
    names.map((_, k) => {
      try {
        if (
          k === 2 &&
          real &&
          (!funds.length || weights.some((x) => !Number.isFinite(x) || x <= 0))
        )
          throw Error("Sélectionnez des SCPI et renseignez leurs poids.");
        return project(scenario, k, funds, shocked);
      } catch (e) {
        return String((e as Error).message);
      }
    });
  const results = simulate(stress);
  const baseline = stress ? simulate(false) : results;
  const tag =
    (p.managementView
      ? p.lease
        ? "Gestion meublée"
        : "Gestion nue"
      : "Comparaison fiscale") +
    " • " +
    profiles[profile] +
    (profile === 1 && stablePrice ? " · parts stables" : "") +
    (stress ? "-stress" : "");
  const parity = results.every((r): r is Result => typeof r !== "string")
    ? equalEffort(p, results) : null;
  const explanation = (p.equal
    ? "Chaque solution reçoit " + fmt(p.budget) + " par mois. Le placement déjà calculé est inclus une seule fois."
    : "Chaque année, les trois solutions reçoivent le montant nécessaire pour couvrir le déficit annuel le plus élevé. Si toutes sont excédentaires, aucun versement n’est requis.") +
    " Le solde et les excédents sont placés en fin d’année à " + pct(p.alternative) +
    " net par an. Les intérêts commencent l’année suivante. À la sortie, on ajoute cette épargne à la revente nette." +
    (p.delaySale ? " Sortie des SCPI décalée de " + p.delaySale + " mois, sans intérêts supplémentaires sur cette épargne." : "");
  const first = results.find((r): r is Result => typeof r !== "string");
  const data = first?.rows.map((row, i) =>
    Object.fromEntries([
      ["an", row.Année],
      ...results.map((r, j) => [
        names[j],
        typeof r === "string" ? null : r.rows[i][graphs[graph]],
      ]),
    ]),
  );
  const summary =
    tag +
    " • " +
    p.years +
    " ans • apport " +
    fmt(p.capital) +
    " • projet " +
    fmt(p.credit ? p.total : p.capital) +
    " • TMI " +
    p.tmi +
    " % • rendements nu / LMNP / SCPI " +
    [
      (annualRent(p, 0) * 100) / quote(0),
      (annualRent(p, 1) * 100) / quote(1),
      p.distribution,
    ]
      .map(pct)
      .join(" / ") +
    " • " +
    results
      .map(
        (r, i) =>
          names[i] +
          " " +
          (typeof r === "string"
            ? "à vérifier"
            : fmt(r.rows[0].Mensuel) + "/mois"),
      )
      .join(" • ");
  const begin = () => {
    if (!started.current) {
      started.current = true;
      measure("simulation_start");
    }
  };
  useEffect(() => {
    const el = document.getElementById("loc-results");
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (
        entries.some((a) => a.isIntersecting) &&
        started.current &&
        !completed.current &&
        first
      ) {
        measure("simulation_result");
        completed.current = true;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [!!first]);
  return (
    <main className="loc" onChangeCapture={begin}>
      <div className="loc-intro">
        <small><a href="/">MaximusSCPI</a> / <a href="/simulateurs/">Simulateurs</a> / Immobilier locatif</small>
        <h1>{seo.h1}</h1>
        <p>
          Gérer vous-même, confier votre logement à un professionnel ou investir
          en SCPI ?
        </p>
        <p>{seo.intro}</p>
      </div>
      <section className="project">
        {issue && <p role="alert">{issue}</p>}
        <div className="bar">
          <h2>Votre projet</h2>
          <div>
            {["Rapide", "Expert"].map((m, i) => (
              <button
                key={m}
                aria-pressed={expert === !!i}
                onClick={() => {
                  setHint(null);
                  show(!!i);
                }}
              >
                {m}
              </button>
            ))}
            <button
              onClick={() => {
                resetCash(k => k + 1);
                set({ ...defaults, managementView: 1 });
                setCadence({});
                setRates({});
                setRules({});
                country("");
                locate("");
                warn("");
                switchTo(1);
                setStablePrice(false);
                shock(false);
                select([]);
                toggle(false);
                choose(0);
              }}
            >
              Réinitialiser
            </button>
          </div>
        </div>
        <div className="method">
          <h2>Que souhaitez-vous comparer ?</h2>
          <button
            aria-pressed={!!p.managementView}
            onClick={() => change("managementView", 1)}
          >
            Qui gère le bien ?
          </button>
          <button
            aria-pressed={!p.managementView}
            onClick={() => change("managementView", 0)}
          >
            Location nue ou LMNP ?
          </button>
          {!!p.managementView && (
            <>
              <div className="fields">
                {mode(
                  "lease",
                  "Bail du logement",
                  "Location nue",
                  "Meublé longue durée",
                )}
                {mode(
                  p.lease ? "bicMicro" : "bareMicro",
                  "Fiscalité du logement",
                  "Réel",
                  p.lease ? "Micro-BIC" : "Micro-foncier",
                )}
                {mode(
                  "concierge",
                  "Gestion déléguée",
                  "Agence immobilière",
                  "Conciergerie longue durée",
                )}
                {percent(
                  p.concierge ? "serviceRate" : "management",
                  "Honoraires TTC sur loyers HC encaissés",
                )}
              </div>
              <p>
                Même logement, même loyer, même crédit. Les honoraires sont des
                exemples à remplacer par votre devis. Les frais internes des
                SCPI sont déjà pris en compte dans les distributions. Les
                locations touristiques sont exclues.
              </p>
              <details>
                <summary>Contrat, temps de gestion et vacance</summary>
                <div className="fields">
                  {field("serviceFixed", "Forfait annuel TTC (€)")}
                  {field("serviceOnce", "Mise en place TTC (€)")}
                  {mode(
                    "deductService",
                    "Honoraires au réel",
                    "Non déductibles",
                    "Admis selon justificatifs",
                  )}
                  {field("hours", "Temps en direct (h/mois)")}
                  {field("delegatedHours", "Temps en délégation (h/mois)")}
                  {field("scHours", "Temps SCPI (h/mois)")}
                  {field("hourValue", "Valeur du temps (€/h)")}
                  {mode(
                    "adjustVacancy",
                    "Vacance déléguée",
                    "Identique au direct",
                    "Estimation distincte",
                  )}
                  {!!p.adjustVacancy &&
                    percent("agencyVacancy", "Vacance en délégation")}
                </div>
                <p>
                  Le forfait s’ajoute à la commission. Pour un contrat au
                  forfait seul, mettez le pourcentage à zéro. Vérifiez la part
                  effectivement déductible. Le temps valorisé ne modifie ni
                  l’impôt ni les flux.
                </p>
              </details>
            </>
          )}
        </div>
        <div className="presets">
          <div className="bar">
            <div>
              {profiles.map((name, i) => (
                <button
                  key={name}
                  aria-pressed={i === profile}
                  onClick={() => {
                    begin();
                    switchTo(i);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <button
              className="stress"
              aria-pressed={stress}
              onClick={() => shock(!stress)}
            >
              {stress ? "Désactiver le stress test" : "Stress test"}
            </button>
          </div>
          <p>
            Les scénarios fictifs modifient les rendements, la vacance, les
            impayés et les évolutions annuelles. Personnalisé restaure vos
            hypothèses. Le financement et les dépenses saisis restent communs.
          </p>
          {profile === 1 && (
            <div className="bar">
              <p>
                <b>Prix des parts SCPI · {stablePrice ? "stable" : "+0,5 % par an"}</b>{" "}
                {stablePrice
                  ? "Le prix de retrait reste constant avant choc éventuel."
                  : "Le modèle retient la moitié de la hausse annuelle du logement (+1 %). Seule la valeur des parts progresse, les dividendes restent constants en euros à jouissance pleine."}{" "}
                Hypothèse illustrative. Le prix des parts peut baisser.
              </p>
              <button type="button" onClick={() => {
                begin();
                setStablePrice(!stablePrice);
              }}>
                {stablePrice ? "Revenir à +0,5 % par an" : "Tester un prix des parts stable"}
              </button>
            </div>
          )}
          {stress && (
            <div role="status" className="warning">
              <b>Stress test actif · scénario fictif</b>
              <p>
                Les champs indiquent les valeurs avant choc. Dès l’an 1, loyers
                −10 %, vacance doublée (maximum 100 %), charges d’exploitation
                +20 % sur les recettes ajustées, distributions −20 %. Valeur des
                logements et des parts −15 % une seule fois. Les chocs
                persistent sans se cumuler. Crédit, réserve, taxe d’habitation
                et mobilier inchangés.
              </p>
            </div>
          )}
          {expert && (
            <details>
              <summary>Repères, sources et méthode</summary>
              <p>
                Les couleurs comparent la saisie aux hypothèses du modèle.
                Cliquez sur un indicateur pour voir les seuils. Plus de vacance
                ou d’impayés rend le scénario plus prudent. Une valeur atypique
                peut être justifiée par votre projet.
              </p>
              <p>
                Catalogue MaximusSCPI · médiane simple des taux de distribution
                2025 datés avec lien source, hors publications avec réserves (
                {sample.length} fonds). Chaque fonds compte une fois,
                indépendamment de sa taille et de votre sélection. Les
                performances passées ne préjugent pas des performances futures.
              </p>
              <p>
                <a href="https://www.banque-france.fr/index.php/fr/statistiques/credit/credits-aux-particuliers-2026-10">
                  Banque de France, octobre 2026
                </a>{" "}
                · nouveaux crédits habitat hors renégociations, frais et
                assurance, toutes durées confondues. Le financement des parts
                peut différer.
              </p>
              <p>
                <a href="https://www.notaires.fr/fr/immobilier-fiscalite/financement/acquerir-en-frais-de-notaire-reduits">
                  Notaires de France, 25 novembre 2025
                </a>{" "}
                · ordre de grandeur pour un logement ancien. Pour les loyers et
                la vacance, vérifiez le marché local.
              </p>
            </details>
          )}
        </div>
        <p>
          Hypothèses modifiables, sans prévision de performance. Les réglages
          experts restent actifs en mode rapide. Capital et liquidité non
          garantis.
        </p>
        {!!p.credit && <ApportRapide key={cashKey} p={p} apply={patch => set(prev => ({...prev, ...patch}))} />}
        <div className="fields basics">
          {field("capital", "Apport disponible (€)", 1e8, 1)}
          {mode("credit", "Financement", "Comptant", "À crédit")}
          {!!p.credit && (
            <>
              {field("total", "Projet frais inclus (€)")}
              {percent("rate", "Taux nominal")}
              {field("term", "Crédit (ans)", 40, 1, 1)}
            </>
          )}
          {field("years", "Horizon (5 à 30 ans)", 30, 5, 1)}
          <TMISelector
            label="TMI du foyer"
            value={p.tmi}
            onChange={(x) => change("tmi", x)}
          />
          <label>
            Comparaison
            <select
              value={p.same ? 2 : p.equal}
              onChange={(e) =>
                set({
                  ...personal,
                  same: +e.target.value === 2 ? 1 : 0,
                  equal: +e.target.value === 1 ? 1 : 0,
                })
              }
            >
              <option value={0}>Même apport</option>
              <option value={1}>Même budget</option>
              {!p.managementView && <option value={2}>Même bien</option>}
            </select>
          </label>
          {!!p.equal && <>{field("budget", "Épargne par mois (€)")}</>}
          {percent("alternative", "Placement des écarts · taux net annuel", -50)}
        </div>
        <div className={"fields returns" + (p.managementView ? " duo" : "")}>
          {(!p.managementView || !p.lease) &&
            percent("bare", "Rendement brut nu")}
          {(!p.managementView || !!p.lease) &&
            percent("furnished", "Rendement brut meublé")}
          {percent(
            "distribution",
            real ? "Distribution commune SCPI" : "Distribution SCPI projetée",
          )}
        </div>
        <p>
          {p.same
            ? "Même logement, prix hors frais identique. Le budget inclut le mobilier du meublé. En nu, le solde réduit la dette ou reste placé."
            : p.equal
              ? "B • Les excédents et le budget non consommé sont placés en fin d’année. Le TRI inclut les versements annuels du budget et le placement final."
              : "A • Les excédents sont encaissés. Les besoins supplémentaires sont financés par votre épargne."}{" "}
          Les frais réduisent la somme investie.{" "}
          {p.lockBare || p.lockLM
            ? "Loyer fixe actif. Saisir un rendement libère le loyer correspondant."
            : ""}
        </p>
        <button
          onClick={() => {
            begin();
            if (first && !completed.current) {
              measure("simulation_result");
              completed.current = true;
            }
            document.getElementById("loc-results")?.scrollIntoView();
          }}
        >
          Voir ma comparaison ↓
        </button>
        <div hidden={!expert}>
          <details>
            <summary>Logement, DPE et loyers au m²</summary>
            <div className="fields">
              <label>
                Ville et code postal
                <input
                  maxLength={120}
                  value={place}
                  placeholder="Grenoble 38000"
                  onChange={(e) => locate(e.target.value)}
                />
              </label>
              {field("area", "Surface habitable (m²)", 100000, 0.01)}
              {choices(
                "dpe",
                "DPE actuel",
                ["Inconnu", "A", "B", "C", "D", "E", "F", "G"].map((t, i) => [
                  i,
                  t,
                ]),
              )}
              {field("ceiling", "Plafond applicable (€/m²/mois, 0 si inconnu)")}
              {field(
                "renovated",
                "Année des travaux énergétiques (0 si aucun)",
                30,
                0,
                1,
              )}
              {field("energyCost", "Budget énergétique futur (€)")}
            </div>
            <p>
              Nu · {fmt(quote(0) / p.area)}/m² et{" "}
              {(annualRent(p, 0) / 12 / p.area).toFixed(2)} €/m²/mois. Meublé ·{" "}
              {fmt(quote(1) / p.area)}/m² et{" "}
              {(annualRent(p, 1) / 12 / p.area).toFixed(2)} €/m²/mois.
            </p>
            <p>
              Vérifiez le plafond local par type de bail avant saisie. La ville
              ne détermine pas automatiquement le plafond. Les travaux futurs
              sont décaissés sans avantage fiscal automatique.
            </p>
          </details>
          {!!p.credit && (
            <details>
              <summary>Financements par stratégie et différés</summary>
              <div className="fields">
                {mode(
                  "distinct",
                  "Conditions",
                  "Crédit commun",
                  "Crédits distincts",
                )}
                {mode(
                  "fullGrace",
                  "Différé",
                  "Partiel · intérêts payés",
                  "Total · intérêts capitalisés",
                )}
                {field(
                  "grace",
                  p.distinct ? "Différé nu (mois)" : "Différé (mois)",
                  120,
                  0,
                  1,
                )}
                {percent(
                  "ira",
                  "Indemnité contractuelle sur dette à la sortie",
                )}
                {!!p.distinct && (
                  <>
                    {percent("rateLM", "Taux LMNP")}
                    {field("termLM", "Durée LMNP (ans)", 40, 1, 1)}
                    {field("downLM", "Apport LMNP (€)")}
                    {field("graceLM", "Différé LMNP (mois)", 120, 0, 1)}
                    {percent("rateSC", "Taux SCPI")}
                    {field("termSC", "Durée SCPI (ans)", 40, 1, 1)}
                    {field("downSC", "Apport SCPI (€)")}
                    {field("graceSC", "Différé SCPI (mois)", 120, 0, 1)}
                  </>
                )}
              </div>
              <p>
                Le nu reprend les paramètres principaux. Apport spécifique à
                zéro = apport commun. La différence reste placée au taux net
                saisi. Le différé est inclus dans la durée et l’assurance reste
                due. Saisir le taux effectif d’indemnité après plafonds et
                exemptions du contrat.
              </p>
            </details>
          )}
          <details>
            <summary>Aléas, travaux et coût du temps</summary>
            <div className="fields">
              {field("event1", "Année du chantier 1", 30, 0, 1)}
              {field("amount1", "Travaux 1 (€)")}
              {field("event2", "Année du chantier 2", 30, 0, 1)}
              {field("amount2", "Travaux 2 (€)")}
              {field("shockYear", "Année du sinistre", 30, 0, 1)}
              {field("empty", "Vacance supplémentaire (mois)", 12, 0, 1)}
              {field("missed", "Impayés supplémentaires (mois)", 12, 0, 1)}
              {percent("taxRise", "Hausse durable de taxe foncière")}
              {!p.managementView && (
                <>
                  {field("hours", "Heures de gestion / mois")}
                  {field("hourValue", "Valeur d’une heure (€)")}
                </>
              )}
            </div>
            <p>
              Années comptées à partir de 1. Zéro désactive l’événement. Les
              chantiers utilisent la réserve disponible puis la trésorerie.
              Vacance et impayés supplémentaires sans chevauchement en début
              d’année. Le temps est valorisé séparément.
            </p>
            <button
              onClick={() =>
                set({
                  ...personal,
                  event1: 5,
                  amount1: 12000,
                  event2: 8,
                  amount2: 4500,
                  shockYear: 3,
                  empty: 4,
                  missed: 6,
                  taxRise: 30,
                  delaySale: 24,
                  slippage: 20,
                })
              }
            >
              Charger un exemple sévère
            </button>
          </details>
          <details>
            <summary>Inflation, changement de TMI, CSG et IFI</summary>
            <div className="fields">
              {percent("inflation", "Inflation annuelle", -10)}
              {field(
                "retire",
                "Année de changement de TMI (0 si stable)",
                30,
                0,
                1,
              )}
              {!!p.retire && (
                <TMISelector
                  value={p.nextTmi}
                  label="Nouvelle TMI"
                  onChange={(v) => change("nextTmi", v)}
                />
              )}
              {mode("csg", "CSG déductible", "Ignorer", "Estimer en N+1")}
              {mode("ifiOn", "IFI différentiel", "Ignorer", "Estimer")}
              {!!p.ifiOn && (
                <>
                  {field("wealth", "Patrimoine net IFI hors projet (€)")}
                  {percent(
                    "ifiShare",
                    "Fraction IFI des parts selon justificatif",
                  )}
                </>
              )}
            </div>
            <p>
              IFI estimé au 1er janvier sur la valeur nette du projet, au
              prorata saisi pour les parts, hors plafonnement, réductions et
              dettes spéciales. CSG estimée sur la base française au barème, si
              imposable et imputable.
            </p>
          </details>
          <details>
            <summary>Acquisition et crédit</summary>
            <div className="fields">
              {amount(0)}
              {amount(1)}
              {amount(2)}
              {percent("notary", "Frais de notaire")}
              {field("agency", "Agence à l’achat (€)")}
              {field("works", "Travaux initiaux (€)")}
              {percent("exit", "Frais de revente")}
              {!!p.credit && (
                <>
                  {percent("insurance", "Assurance / an sur capital initial")}
                  {field("file", "Dossier (€)")}
                  {field("guarantee", "Garantie non restituée (€)")}
                </>
              )}
            </div>
            <p>
              Prix hors frais calculés selon le budget • Nu {fmt(quote(0))} ·
              Meublé {fmt(quote(1))} · Parts {fmt(quote(2))}. Modifier un prix
              recalcule le budget commun des trois stratégies, et donc les deux
              autres prix.
            </p>
          </details>
          <details>
            <summary>Loyers et dépenses annuelles</summary>
            <div className="fields">
              {(!p.managementView || !p.lease) && monthly(0)}
              {(!p.managementView || !!p.lease) && monthly(1)}
              {(!p.managementView || !!p.lease) &&
                field(
                  "refactured",
                  "Provisions récupérables LMNP (€/an à pleine occupation)",
                )}
              {percent("index", "Indexation des charges fixes", -50)}
              {field(
                "rotation",
                "Rotation (tous les N ans, 0 si aucune)",
                30,
                0,
                1,
              )}
              {field("relet", "Relocation à chaque départ (€)")}
              {percent("vacancy", "Vacance")}
              {percent("unpaid", "Impayés résiduels après garantie")}
              {!p.managementView && percent("management", "Gestion")}
              {percent("gli", "Garantie loyers impayés")}
              {field("pno", "Assurance PNO (€)")}
              {field("tax", "Taxe foncière nette (€)")}
              {field("housingBare", "Taxe d’habitation · nu (€/an)")}
              {field("housingFurnished", "Taxe d’habitation · LMNP (€/an)")}
              {mode(
                "housingRecurring",
                "Taxe d’habitation · période",
                "Première année seulement",
                "Chaque année",
              )}
              {field("condo", "Copropriété non récupérable (€)")}
              {field("maintenance", "Entretien déductible (€)")}
              {field("reserve", "Réserve travaux non dépensée (€)")}
              {percent("growth", "Hausse annuelle des loyers", -50)}
              {percent("appreciation", "Variation annuelle du prix", -50)}
            </div>
            <p>
              Taxe d’habitation • Laissez 0 € si le logement est la résidence
              principale du locataire au 1er janvier. Saisissez uniquement le
              montant restant à votre charge selon votre avis. Le simulateur le
              déduit de la trésorerie sans appliquer de déduction fiscale. La
              période vaut pour les deux locations.
            </p>
          </details>
          <details>
            <summary>Location nue · déficit foncier</summary>
            <div className="fields">
              {field("deduct", "Dont travaux déductibles (€)")}
              {field("energy", "Dont rénovation éligible 2026 (€)")}
              {field("global", "Revenu global imputable (€)")}
              {field("priorLand", "Report foncier antérieur (€)")}
              {field(
                "priorAge",
                "Ancienneté des déficits nu et LMNP (ans)",
                10,
                1,
                1,
              )}
              {field(
                "switchBare",
                "Année de bascule micro ↔ réel (0 si aucune)",
                30,
                0,
                1,
              )}
              {mode(
                "useNext",
                "Revenu global dès l’an 2",
                "Stable",
                "Différent",
              )}
              {!!p.useNext &&
                field("globalNext", "Revenu imputable dès l’an 2 (€)")}
              {field("otherRent", "Autres loyers pour le seuil (€)")}
            </div>
            <p>
              Seules les dépenses fiscalement admissibles sont à saisir.
              Majoration sous conditions de travaux, justificatifs et passage de
              E–G à A–D avant fin 2027.
            </p>
          </details>
          <details>
            <summary>LMNP · mobilier, charges et amortissement</summary>
            <div className="fields">
              {field("priorLM", "Déficit LMNP antérieur (€)")}
              {field("priorDep", "Amortissements immobiliers en report (€)")}
              {field("priorUsed", "Amortissements déjà déduits (€)")}
              {field(
                "adjustDep",
                "Amortissements exclus de la réintégration sur justificatifs (€)",
              )}
              {field(
                "switchLM",
                "Année de bascule micro ↔ réel (0 si aucune)",
                30,
                0,
                1,
              )}
              {field("furniture", "Mobilier initial (€)")}
              {field("renew", "Renouvellement (€)")}
              {field("life", "Cycle mobilier (ans)", 100, 1, 1)}
              {field("cfe", "CFE à partir de l’an 2 (€)")}
              {field("accountant", "Comptabilité (€)")}
              {field("extra", "Autres charges déductibles (€)")}
              {percent("land", "Terrain exclu")}
              {percent("structure", "Gros œuvre hors terrain")}
              {field("long", "Gros œuvre (ans)", 100, 1, 1)}
              {field("short", "Autres composants (ans)", 100, 1, 1)}
              {field("workLife", "Travaux immobilisés (ans)", 100, 1, 1)}
              {field(
                "otherBic",
                "Autres recettes du foyer pour les seuils (€)",
              )}
              {field("professional", "Revenus du foyer pour le test LMP (€)")}
              {field("previous", "Recettes meublées N−1 (€)")}
              {field("prior", "Recettes meublées N−2 (€)")}
            </div>
          </details>
          <details open={real}>
            <summary>SCPI · portefeuille et fiscalité internationale</summary>
            <button aria-pressed={!real} onClick={() => toggle(false)}>
              Agrégé
            </button>
            <button aria-pressed={real} onClick={() => toggle(true)}>
              Catalogue ({catalog.length})
            </button>
            {real && (
              <>
                <p>
                  {catalog.filter((x) => !x.reason).length} lignes utilisables.
                  Les lignes grisées restent hors projection. Les taux
                  historiques ne remplacent jamais le taux projeté commun. Toute
                  nouvelle sélection rééquilibre les poids.
                </p>
                <select
                  aria-label="Ajouter une SCPI"
                  value=""
                  onChange={(e) => select([...ids, +e.target.value])}
                >
                  <option value="">Ajouter une SCPI…</option>
                  {catalog.map(({ s, reason }) => (
                    <option
                      key={s.id}
                      disabled={!!reason || ids.includes(s.id)}
                      value={s.id}
                    >
                      {s.name} {reason && " · " + reason}
                    </option>
                  ))}
                </select>
                {selected.map(({ s, france }, i) => (
                  <article key={s.id}>
                    <div className="fields">
                      <label>
                        Distribution projetée (%)
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step=".01"
                          placeholder={"Commun · " + p.distribution + " %"}
                          value={rates[s.id] ?? ""}
                          onChange={(e) => {
                            const copy = { ...rates };
                            if (!e.target.value) delete copy[s.id];
                            else copy[s.id] = +e.target.value;
                            setRates(copy);
                          }}
                        />
                      </label>
                      <label>
                        Fréquence de paiement
                        <select
                          value={cadence[s.id] || 0}
                          onChange={(e) =>
                            setCadence({ ...cadence, [s.id]: +e.target.value })
                          }
                        >
                          <option value={0}>
                            {cadenceOf(s.versementLoyers)
                              ? s.versementLoyers
                              : "Hypothèse commune"}
                          </option>
                          <option value={1}>Mensuel</option>
                          <option value={3}>Trimestriel</option>
                          <option value={6}>Semestriel</option>
                          <option value={12}>Annuel</option>
                        </select>
                      </label>
                    </div>
                    <p>
                      Parts en attente de retrait ·{" "}
                      {s.liquidityRegimeChanged
                        ? "historique non comparable"
                        : (s.partsAttenteRetrait?.toLocaleString("fr-FR") ??
                          "non renseigné")}{" "}
                      · Vérifier le dernier bulletin.
                    </p>
                    <b>{s.name}</b> • {s.price} € / retrait {s.valeurRetrait} €
                    · {s.delaiJouissance} mois · France {pct(france)}
                    <p>
                      Historique • TD{" "}
                      {s.distributionReferencePeriod && s.yield > 0
                        ? s.distributionReferencePeriod + " " + pct(s.yield)
                        : "indisponible"}{" "}
                      · PGA{" "}
                      {s.pgaYear && s.pga != null
                        ? s.pgaYear + " " + pct(s.pga)
                        : "indisponible"}{" "}
                      · Souscription{" "}
                      {["value", "zero"].includes(s.feesState || "")
                        ? pct(s.fees)
                        : "non renseignée"}{" "}
                      · Risque{" "}
                      {s.profilRisque ? s.profilRisque + "/7" : "indisponible"}{" "}
                      · {s.liquidite || "Liquidité à vérifier"}
                    </p>
                    <p>
                      {s.repartitionGeo
                        ?.map((g) => g.name + " " + g.value + " %")
                        .join(" · ")}
                    </p>
                    <label>
                      Poids (%)
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        value={Number(weights[i].toFixed(6))}
                        onChange={(e) =>
                          weight(
                            weights.map((x, j) =>
                              j === i ? +e.target.value : x,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      onClick={() => select(ids.filter((id) => id !== s.id))}
                    >
                      Retirer
                    </button>
                  </article>
                ))}
              </>
            )}
            <div className="fields">
              {!real && (
                <>
                  {percent("france", "France (solde Europe)")}
                  {percent("spread", "Écart souscription / retrait TTC")}
                  {field("wait", "Jouissance différée (mois)", 36, 0, 1)}
                </>
              )}
              {choices("payEvery", "Fréquence par défaut", [
                [1, "Mensuelle"],
                [3, "Trimestrielle"],
                [6, "Semestrielle"],
                [12, "Annuelle"],
              ])}
              {field("taxRatio", "Revenu fiscal / distribution (%)", 300)}
              {field("delaySale", "Délai de vente (mois)", 120, 0, 1)}
              {percent("slippage", "Décote supplémentaire de liquidité")}
              {field(
                "exitYears",
                "Frais si sortie jusque fin année N (0 permanent)",
                30,
                0,
                1,
              )}
              {mode(
                "reinvest",
                "Excédent après crédit",
                "Encaisser",
                "Réinvestir en fin d’année",
              )}
              {!!p.reinvest &&
                percent(
                  "netReinvest",
                  "Rendement net de la poche réinvestie",
                  -50,
                )}
              {percent("priceGrowth", "Variation du prix / an", -50)}
              {percent("divGrowth", "Variation des distributions / an", -50)}
              {percent("fee", "Frais de sortie additionnels")}
              {percent("local", "Impôt étranger sur brut")}
              {percent("creditShare", "Part étrangère avec crédit d’impôt")}
              {percent("residual", "Surcoût français après crédit")}
              {percent(
                "effective",
                "Surcoût français du solde au taux effectif",
              )}
            </div>
            <details>
              <summary>Ventiler la fiscalité par pays</summary>
              {!real && (
                <label>
                  Pays de la fraction étrangère
                  <input
                    value={manual}
                    maxLength={80}
                    placeholder="Ex. Allemagne"
                    onChange={(e) => country(e.target.value)}
                  />
                </label>
              )}
              {countries.map((n) => {
                const r = rules[n] || {
                  method: 0,
                  local: p.local,
                  residual: p.residual,
                };
                return (
                  <article key={n}>
                    <b>{n}</b>
                    <div className="fields">
                      <label>
                        Méthode selon convention et IFU
                        <select
                          value={r.method}
                          onChange={(e) =>
                            updateCountry(n, "method", +e.target.value)
                          }
                        >
                          <option value={0}>Hypothèses communes</option>
                          <option value={1}>Crédit d’impôt</option>
                          <option value={2}>Taux effectif</option>
                        </select>
                      </label>
                      {!!r.method && (
                        <>
                          <label>
                            Impôt local sur brut (%)
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={r.local}
                              onChange={(e) =>
                                updateCountry(n, "local", +e.target.value)
                              }
                            />
                          </label>
                          <label>
                            {r.method === 1
                              ? "IR résiduel après crédit (%)"
                              : "Surcoût de progressivité (%)"}
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={r.residual}
                              onChange={(e) =>
                                updateCountry(n, "residual", +e.target.value)
                              }
                            />
                          </label>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
              <p>
                La méthode et les taux sont à confirmer pour chaque pays. Une
                zone agrégée ne permet pas de déterminer la convention. En
                portefeuille manuel, le pays s’applique à toute la part
                étrangère.
              </p>
            </details>
            <p>
              Approximation à ajuster aux conventions et à l’IFU de chaque
              fonds. La répartition des actifs sert à estimer celle des revenus.
              Le taux propre à une ligne prime sur les scénarios, sauf choc de
              distribution. Les deux surcoûts français représentent des taux
              marginaux résiduels à estimer, après mécanisme conventionnel.
            </p>
          </details>
        </div>
      </section>
      {!!p.dpe && p.dpe >= 5 && (
        <div className="warning">
          France métropolitaine • Classe{" "}
          {["", "", "", "", "", "E", "F", "G"][p.dpe]}. Vérifier la décence aux
          renouvellements, la date du bail et les restrictions de hausse des
          loyers. Échéance de référence{" "}
          {p.dpe === 7 ? 2025 : p.dpe === 6 ? 2028 : 2034}. Les résultats
          supposent le logement louable et les travaux suffisants.{" "}
          <a href="https://www.service-public.gouv.fr/particuliers/actualites/A17975">
            Service Public
          </a>
        </div>
      )}
      {!!p.delaySale && (
        <p className="warning">
          La sortie des SCPI intervient {p.delaySale} mois plus tard. Le gain
          nominal couvre donc une durée différente. Comparez aussi les TRI et le
          coût de portage.
        </p>
      )}
      <div className="bar" id="loc-results">
        <h2>
          Votre comparaison · {profiles[profile]}
          {stress ? " sous stress" : ""}
        </h2>
        {!parity ? <span>Présentation disponible après correction des trois scénarios.</span> : <LocatifSlides parity={parity} explanation={explanation} rows={results as Result[]} p={p} names={names} scenario={profiles[profile]+(stress?" · Stress test":"")} />}
        <span>Mensuel moyen de l’an 1 · Sortie à {p.years} ans</span>
      </div>
      {parity && (
        <details>
          <summary>ⓘ Comment comparer à effort d’épargne identique ?</summary>
          <p>{explanation}</p>
          <p>Capital initial commun de {fmt(p.capital)} et versements cumulés de {fmt(parity.contributions)} hors apport. Modifiez le taux dans « Placement des écarts » ou saisissez 0 % pour conserver le solde sans intérêts. Le taux est hypothétique. Un décalage entre dépenses et recettes peut nécessiter une avance de trésorerie.</p>
        </details>
      )}
      <p>
        La réserve nécessaire couvre le déficit cumulé maximal avant revente. En
        mode budget, elle tient compte des versements mensuels, avec placement
        du solde en fin d’année. Le mois le plus déficitaire est indiqué avant
        épargne. Le coût du financement inclut les frais jusqu’à la vente.
      </p>
      <div className="cards">
        {results.map((r, k) => (
          <section key={k} style={{ borderTop: "4px solid " + colors[k] }}>
            <h2 style={{ color: colors[k] }}>{names[k]}</h2>
            {k === 2 ? (
              <p>
                Détention directe ·{" "}
                {real ? "Catalogue" : "Agrégé · " + p.france + " % France"}
              </p>
            ) : p.managementView ? (
              <p>
                {p.lease ? "Meublé" : "Nu"} ·{" "}
                {(p.lease ? p.bicMicro : p.bareMicro) ? "Micro" : "Réel"} ·{" "}
                {k
                  ? (p.concierge ? p.serviceRate : p.management) + " %"
                  : "Sans mandat"}
              </p>
            ) : (
              mode(
                k ? "bicMicro" : "bareMicro",
                "Régime",
                "Réel",
                k ? "Micro-BIC" : "Micro-foncier",
              )
            )}
            {typeof r === "string" ? (
              <p role="alert">{r}</p>
            ) : (
              <>
                <small>FLUX APRÈS CRÉDIT / MOIS</small>
                <strong style={{ color: colors[k] }}>
                  {fmt(r.rows[0].Mensuel)}
                </strong>
                {stress && (
                  <div className="warning">
                    {typeof baseline[k] === "string" ? (
                      "Référence indisponible"
                    ) : (
                      <>
                        <b>Écart avec le scénario sans choc</b>
                        <br />
                        Flux mensuel ·{" "}
                        {fmt(r.rows[0].Mensuel - baseline[k].rows[0].Mensuel)}
                        <br />
                        Enrichissement ·{" "}
                        {fmt(r.last.Gain - baseline[k].last.Gain)}
                      </>
                    )}
                  </div>
                )}
                {Object.entries({
                  Apport: fmt(r.down),
                  "Solde à placer": fmt(r.spare),
                  "Dette initiale": fmt(r.debt),
                  "Coût du financement": fmt(r.costLoan),
                  "Gestion cumulée":
                    k === 2 ? "Déjà intégrée" : fmt(r.managementCost),
                  "Mois le plus déficitaire": fmt(r.worst),
                  [p.equal
                    ? "Réserve supplémentaire"
                    : "Besoin cumulé maximal"]: fmt(r.peak),
                  "Prix investi": fmt(r.invested),
                  "Revenu net / mois": fmt(r.rows[0].Net / 12),
                  "Effort / mois": fmt(Math.max(0, -r.rows[0].Mensuel)),
                  "Effort cumulé": fmt(r.last.Effort),
                  "Revente nette¹": fmt(r.last.Récupérable),
                  ...(p.equal ? { Placement: fmt(r.last.Placement) } : {}),
                  "Capital à terme": fmt(r.last.Total),
                  ...(parity && !p.equal ? {
                    "Épargne à effort identique": fmt(parity.savings[k]),
                    "Patrimoine à effort identique": fmt(parity.totals[k]),
                  } : {}),
                  Enrichissement: fmt(r.last.Gain),
                  "Gain en euros constants": fmt(r.last.GainRéel),
                  "Gain après temps valorisé": fmt(r.economic),
                  "TRI net annuel": pct(r.tri),
                  "TRI réel": pct(r.realTri),
                  "Première sortie sans perte": r.breakEven
                    ? "An " + r.breakEven
                    : "Non atteinte",
                  "Net final / mois en € constants": fmt(
                    r.last.PouvoirAchatNet / 12,
                  ),
                  "Délai de sortie": r.delay + " mois",
                  "Gain / apports": pct(r.roi),
                }).map(([a, b]) => (
                  <div className="bar" key={a}>
                    <span>{a}</span>
                    <b>{b}</b>
                  </div>
                ))}
                {r.peak > 0 && !!p.equal && (
                  <p className="warning">
                    Même avec le budget mensuel, prévoir {fmt(r.peak)} de
                    trésorerie en plus de l’apport.
                  </p>
                )}
                <details>
                  <summary>Échéancier mensuel</summary>
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          {Object.keys(r.monthly[0]).map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {r.monthly.map((m) => (
                          <tr key={m.Mois}>
                            {Object.values(m).map((v, j) => (
                              <td key={j}>{v.toFixed(j ? 2 : 0)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button onClick={() => download(r, k, tag, names, true)}>
                    CSV mensuel
                  </button>
                </details>
                {r.lots.map((f) => (
                  <p key={f.name}>
                    {f.units} parts · {f.name}
                  </p>
                ))}
                {r.unused > 0 && <p>Solde conservé {fmt(r.unused)}</p>}
                <details>
                  <summary>Tableau annuel</summary>
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          {Object.keys(r.last).map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {r.rows.map((row) => (
                          <tr key={row.Année}>
                            {Object.values(row).map((x, i) => (
                              <td key={i}>{x.toFixed(i ? 2 : 0)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
                <button onClick={() => download(r, k, tag, names)}>
                  Exporter en CSV
                </button>
              </>
            )}
          </section>
        ))}
      </div>
      <p>
        ¹ Réserves non dépensées et solde inclus. Le revenu net précède le
        financement. Le flux déduit aussi le crédit, le renouvellement et la
        réserve. Le gain tient compte de tous les flux. Un capital récupérable
        négatif indique un solde à financer.
      </p>
      {data && (
        <section>
          <div className="bar">
            <h2>Évolution sur {p.years} ans</h2>
            <select
              aria-label="Indicateur"
              value={graph}
              onChange={(e) => choose(+e.target.value)}
            >
              {titles.map((t, i) => (
                <option value={i} key={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="bar">
            {names.map(
              (n, i) =>
                typeof results[i] !== "string" && (
                  <b key={n} style={{ color: colors[i] }}>
                    {n}
                  </b>
                ),
            )}
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={data} margin={{ right: 20, top: 15 }}>
              <CartesianGrid vertical={false} strokeDasharray="4 4" />
              <XAxis dataKey="an" />
              <YAxis
                width={72}
                tickFormatter={(x) =>
                  Intl.NumberFormat("fr", { notation: "compact" }).format(x)
                }
              />
              <Tooltip
                formatter={(v) => fmt(Number(v))}
                labelFormatter={(x) => "Année " + x}
              />
              {names.map((name, i) => (
                <Line
                  key={name}
                  dataKey={name}
                  stroke={colors[i]}
                  strokeWidth={3}
                  strokeDasharray={i === 1 ? "6 3" : undefined}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
          <p>
            Pour un revenu immédiat, comparez les flux après crédit. Pour
            préserver votre budget, examinez l’effort cumulé et les années de
            renouvellement. Pour préparer une sortie, vérifiez le capital
            récupérable et les délais de vente.
          </p>
        </section>
      )}
      {p.managementView &&
        typeof results[0] !== "string" &&
        typeof results[1] !== "string" && (
          <section>
            <h2>Que coûte la délégation ?</h2>
            <p>
              Écart d’enrichissement après impôts (délégué moins direct) ·{" "}
              <b>{fmt(results[1].last.Gain - results[0].last.Gain)}</b> sur{" "}
              {p.years} ans. Temps libéré ·{" "}
              {((p.hours - p.delegatedHours) * 12 * p.years).toFixed(1)} h.
            </p>
            {p.hours > p.delegatedHours &&
              results[0].last.Gain > results[1].last.Gain && (
                <p>
                  La délégation compense son coût économique à partir de{" "}
                  <b>
                    {new Intl.NumberFormat("fr-FR", {
                      style: "currency",
                      currency: "EUR",
                    }).format(
                      (results[0].last.Gain - results[1].last.Gain) /
                        ((p.hours - p.delegatedHours) * 12 * p.years),
                    )}{" "}
                    par heure libérée
                  </b>
                  , à hypothèses inchangées.
                </p>
              )}
          </section>
        )}
      <section>
        <h2>Ce que les chiffres ne mesurent pas</h2>
        <div className="cards">
          <article>
            <b>Gestion directe</b>
            <p>
              Choix des locataires et des travaux. Temps de suivi, impayés et
              concentration sur un seul immeuble.
            </p>
          </article>
          <article>
            <b>Agence ou conciergerie</b>
            <p>
              Le contrat définit les tâches et le coût. Le propriétaire conserve
              le risque locatif et les décisions hors mandat.
            </p>
          </article>
          <article>
            <b>SCPI</b>
            <p>
              Gestion mutualisée, diversification variable et décisions
              déléguées. Frais et délai de retrait à examiner. Aucune vente
              garantie.
            </p>
          </article>
        </div>
      </section>
      <Workspace
        settings={settings}
        p={scenario}
        results={results}
        restore={restore}
        funds={funds}
        tag={tag}
      />
      <section>
        <h2>À vérifier avant d’investir</h2>
        <p>
          MaximusSCPI est spécialisé en SCPI. Le cabinet peut percevoir une
          rémunération en cas de souscription. La comparaison repose sur vos
          hypothèses et n’établit aucun classement automatique.
        </p>
        <p>
          Hypothèses pédagogiques. Capital, revenus et liquidité non garantis.
          La vente des parts peut être retardée, voire impossible. Le crédit
          reste dû. Les performances passées ne préjugent pas des performances
          futures.
        </p>
        <details>
          <summary>Méthode et limites fiscales · {law.version}</summary>
          <p>
            Résident français affilié en France, année entière, fiscalité
            constante et TMI paramétrable. CSG et IFI facultatifs, hors barème
            complet de l’IR. Hors location saisonnière, LMP, sociétés,
            démembrement et dispositifs spéciaux.
          </p>
          <p>
            Foncier français au réel ou micro sous 15 000 € inclus (30 %). PS
            17,2 %. Déficit hors intérêts imputé dans la limite de 10 700 €,
            majoration énergétique éventuelle à 21 400 €. Report global sur six
            ans et foncier sur dix ans. Un seul millésime antérieur par
            catégorie. La bascule fiscale est une hypothèse sous réserve des
            options en cours. Reprise simplifiée des trois dernières économies
            en cas de vente anticipée.
          </p>
          <p>
            LMNP longue durée • micro-BIC à 50 % si N−1 ou N−2 ne dépasse pas 83
            600 €. PS 18,6 %. Test LMP au-delà de 23 000 € et des revenus
            comparables du foyer. Les provisions récupérables sont encaissées et
            reversées, avec un effet sur la base micro-BIC. Les autres recettes
            du foyer servent au contrôle des seuils uniquement. Déficits
            reportés dix ans. Au réel, amortissements linéaires plafonnés au
            résultat, immobilier avant mobilier, reliquat reporté.
          </p>
          <p>
            Cession estimée pour un propriétaire, 19 % et 17,2 % avant
            abattements, surtaxe éventuelle. Frais d’achat au plus élevé entre
            réel et 7,5 % et forfait travaux de 15 % après cinq ans pour le
            logement. Amortissements immobiliers déduits en LMNP réintégrés hors
            exceptions. Taux sur cession de parts à confirmer avant décision.
          </p>
          <p>
            SCPI • distributions supposées nettes de gestion et brutes de
            fiscalité. Écart de retrait appliqué une fois. Le résultat fiscal
            réel peut différer des distributions. Fiscalité étrangère indicative
            avec saisie des paramètres par pays. Le délai de sortie est modélisé
            sans distribution, prix figé, crédit maintenu, sans nouvel
            abattement fiscal. Le réinvestissement est une poche distincte à
            rendement net constant, sans rachat de parts entières.
          </p>
          <p>
            Les frais de prêt sont supposés déductibles en totalité au réel, à
            vérifier sur justificatifs. Le service du prêt est mensuel. Charges
            récurrentes lissées, impôts en fin d’année. TRI sur flux annuels, ou
            mensuels en cas de sortie décalée, sortie comprise. Une réserve non
            consommée est restituée à la sortie. Le coût du crédit inclut frais,
            intérêts, assurance, portage et indemnité jusqu’à la sortie.
          </p>
          <p>
            Pour un bien déjà détenu, les reports seuls ne reconstituent pas son
            historique. Vérifiez la base amortissable, le prix fiscal et les
            options avec votre conseil. Les pertes antérieures ne sont pas
            imputées sous le micro. La revente des parts est une approximation
            agrégée.
          </p>
          <a href="https://www.impots.gouv.fr/particulier/calcul-de-lifi">
            IFI
          </a>{" "}
          ·{" "}
          <a href="https://www.impots.gouv.fr/particulier/questions/dois-je-declarer-les-loyers-de-ma-location-meublee-en-incluant-les-charges">
            Charges LMNP
          </a>{" "}
          ·{" "}
          <a href="https://bofip.impots.gouv.fr/bofip/4142-PGP.html/identifiant%3DBOI-RFPI-BASE-30-20-20250916">
            Déficits
          </a>{" "}
          ·
          <a href="https://www.impots.gouv.fr/particulier/questions/je-donne-un-bien-en-location-dois-je-payer-des-prelevements-sociaux">
            DGFiP · prélèvements sociaux
          </a>{" "}
          ·{" "}
          <a href="https://www.impots.gouv.fr/particulier/les-regimes-dimposition">
            Régimes fiscaux
          </a>{" "}
          ·{" "}
          <a href="https://www.legifrance.gouv.fr/jorf/article_jo/JORFARTI000051168884">
            Réforme LMNP
          </a>
        </details>
        <section id="questions" aria-labelledby="questions-title">
          <h2 id="questions-title">Immobilier locatif ou SCPI ? Les questions à se poser</h2>
          {seo.sections.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
          <nav aria-label="Ressources pour comparer" style={{display:"flex", gap:"0.8rem", flexWrap:"wrap"}}>
            {seo.links.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
          </nav>
        </section>
        <Contact
          summary={summary}
          amount={fmt(p.capital)}
          onContact={onContact}
        />
      </section>
    </main>
  );
}

function LocatifSlides({
  parity,
  explanation,
  rows,
  p,
  names,
  scenario,
}: {
  parity: ReturnType<typeof equalEffort>;
  explanation: string;
  rows: Result[];
  p: Inputs;
  names: string[];
  scenario: string;
}) {
  const allNegative = rows.every((r) => r.rows[0].Mensuel <= 0);
  const labels = names;
  const exit = p.delaySale ? " · SCPI +" + p.delaySale + " mois" : "";
  const annualChange = (rate: number) =>
    (rate > 0 ? "+" : "") + rate.toLocaleString("fr-FR") + " %/an";
  const priceNote = "Hypothèses de prix · Logement " + annualChange(p.appreciation) +
    " · Parts SCPI " + annualChange(p.priceGrowth) + ".";
  const [first, , scpi] = rows;
  const shared = rows.every(
    (r) => r.down === first.down && r.debt === first.debt,
  );
  const financing = (r: Result) =>
    "Apport " + fmt(r.down) + (p.credit ? " · Prêt " + fmt(r.debt) : " · Comptant");
  const fees = p.credit ? p.file + p.guarantee : 0;
  const spread = scpi.lots.length
    ? 100 * (1 - scpi.withdrawal! / scpi.invested)
    : p.spread;
  const gap = spread.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  const otherCosts = p.works || p.agency || rows.some(
    (r, i) => i < 2 && r.down + r.debt - fees - r.invested * (1 + p.notary / 100) > 0.01,
  );
  return (
    <Presentation
      topic="Immobilier locatif ou SCPI ?"
      context={
        scenario +
        " · " +
        p.years +
        " ans" +
        exit +
        " · " +
        (p.credit
          ? rows.every((r) => r.debt === rows[0].debt)
            ? "Prêt " + fmt(rows[0].debt)
            : "À crédit"
          : "Comptant") +
        (p.equal ? " · Budget fixe" : "")
      }
      slides={[
        {
          title: shared
            ? fmt(first.down + first.debt) + " de budget, combien est investi ?"
            : "Combien est investi par solution ?",
          context: [
            scenario,
            shared ? financing(first) : "Financements distincts",
            fees ? "Frais bancaires " + fmt(fees) : "",
          ].filter(Boolean).join(" · "),
          labels: [labels[0], labels[1], "SCPI · Parts souscrites"],
          values: rows.map((r) => r.invested),
          detail: rows.map((r, i) =>
            (shared ? "" : financing(r) + " · ") +
            (i === 2
              ? "Retrait théorique initial " + fmt(scpi.withdrawal!) + " (écart " + gap + (scpi.lots.length ? " %)" : " % TTC)")
              : "Prix du bien hors frais · Notaire " + fmt(r.invested * p.notary / 100)),
          ),
          note: [
            "Les frais de souscription éventuels sont inclus dans le prix des parts.",
            otherCosts ? "Le prix du bien exclut aussi les travaux, le mobilier et les honoraires d’agence." : "",
            scpi.unused > 0.005 ? "Solde non souscrit " + fmt(scpi.unused) + "." : "",
          ].filter(Boolean).join(" "),
        },
        {
          title: allNegative
            ? "Quel effort par mois ?"
            : "Quel flux net par mois ?",
          labels,
          values: rows.map((r) => r.rows[0].Mensuel * (allNegative ? -1 : 1)),
          note:
            "Moyenne de la première année après charges, impôts estimés et crédit. " +
            (allNegative
              ? "Sommes à verser chaque mois."
              : "Un montant négatif indique un effort à fournir."),
        },
        {
          title: p.equal ? "Quel budget cumulé ?" : "Quel effort cumulé ?",
          labels,
          values: rows.map((r) =>
            p.equal ? p.budget * 12 * p.years : r.last.Effort,
          ),
          note: p.equal
            ? "Versements mensuels cumulés hors apport initial. Les excédents sont placés."
            : "Somme des déficits annuels hors apport initial, avant revente. Les excédents des autres années ne sont pas déduits.",
        },
        {
          title: "Combien reste-t-il à la vente ?",
          labels,
          values: rows.map((r) => r.last.Récupérable),
          note: priceNote + " Revente nette de frais, impôts et dette, réserves et soldes inclus.",
        },
        {
          title: "Quel gain à terme ?",
          labels,
          values: rows.map((r) => r.last.Gain),
          detail: rows.map((r) => percentVideo(r.tri)),
          note: priceNote + " Gain nominal après apport et flux cumulés, hors valeur du temps.",
        },
        {
          title: "À effort d’épargne identique, quel patrimoine final ?",
          context: scenario + " · " + p.years + " ans · Capital initial " + fmt(p.capital) +
            " · Versements cumulés " + fmt(parity.contributions) +
            exit,
          labels,
          values: parity.totals,
          detail: rows.map((r, i) =>
            "Revente nette " + fmt(r.last.Récupérable) + " · Épargne " + fmt(parity.savings[i])),
          note: (p.equal ? "Budget commun de " + fmt(p.budget) + " par mois." :
            "Chaque année, même effort pour les trois solutions, selon le déficit le plus élevé.") +
            " Solde placé en fin d’année à " + pct(p.alternative) + " net par an, taux non garanti.",
          info: explanation,
        },
      ]}
    />
  );
}
