import { useState, useEffect } from "react";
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
import { defaults, finance, names, project, type Inputs } from "./engine";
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
const catalog = scpiData.map((s) => {
  const geo = s.repartitionGeo || [];
  const sum = geo.reduce((a, x) => a + x.value, 0);
  const reason =
    s.maximusPublicationStatus === "published_with_reserves"
      ? "réserves de publication"
      : s.maximusLifecycleStatus && s.maximusLifecycleStatus !== "normal"
        ? "situation exceptionnelle"
        : s.liquidityRegimeChanged ||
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
          .filter((g) => g.name === "France")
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
function download(r: Result, k: number, tag: string) {
  const rows = [
    Object.keys(r.last).join(";"),
    ...r.rows.map((row) =>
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
  a.download = names[k] + "-" + tag + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export default function Locatif({ onContact }: { onContact: () => void }) {
  const [personal, set] = useState(defaults);
  const [profile, switchTo] = useState(1);
  const [stress, shock] = useState(false);
  const p = preset(personal, profile);
  const [expert, show] = useState(false),
    [graph, choose] = useState(0);
  const [ids, pick] = useState<number[]>([]),
    [weights, weight] = useState<number[]>([]);
  const [real, toggle] = useState(false);
  const selected = ids.map((id) => catalog.find((x) => x.s.id === id)!);
  function select(next: number[]) {
    pick(next);
    weight(next.map(() => 100 / next.length));
  }
  const change = (key: Key, x: number) => {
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
    const signal = indicator(key, p[key]);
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
            value={Number.isFinite(p[key]) ? p[key] : ""}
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
              (k === 2 ? 0 : p.agency + p.works + (k === 1 ? p.furniture : 0)) +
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
  function monthly(k: number, key: Key) {
    return (
      <label>
        Loyer {k ? "meublé" : "nu"} HC / mois (€)
        <input
          type="number"
          min="0"
          step="any"
          value={
            Number.isFinite(p[key]) && quote(k) > 0
              ? Number(((quote(k) * p[key]) / 1200).toFixed(2))
              : ""
          }
          onChange={(e) =>
            change(key, (e.target.valueAsNumber * 1200) / quote(k))
          }
        />
      </label>
    );
  }
  const funds = selected.map(({ s, france }, i) => ({
    name: s.name,
    price: s.price,
    withdraw: s.valeurRetrait!,
    delay: s.delaiJouissance!,
    france,
    weight: weights[i],
    minimum: s.minInvest,
  }));
  const invalid =
    Object.entries(p).some(
      ([key, x]) =>
        !Number.isFinite(x) ||
        x > 1e8 ||
        x <
          ([
            "growth",
            "appreciation",
            "divGrowth",
            "priceGrowth",
            "alternative",
          ].includes(key)
            ? -50
            : 0) ||
        ("bare furnished distribution insurance rate notary vacancy unpaid gli management growth appreciation exit land structure priceGrowth divGrowth spread fee france local residual effective creditShare alternative"
          .split(" ")
          .includes(key) &&
          x > 100) ||
        ("years term life long short workLife wait".split(" ").includes(key) &&
          (!Number.isInteger(x) || x > 100 || (key !== "wait" && x < 1))),
    ) ||
    p.years < 5 ||
    p.years > 30 ||
    p.capital < 1 ||
    p.term > 40 ||
    p.wait > 36 ||
    p.management + p.gli > 100;
  const simulate = (shocked: boolean) =>
    names.map((_, k) => {
      try {
        if (invalid)
          throw Error("Corrigez les valeurs hors limites ou incomplètes.");
        if (
          k === 2 &&
          real &&
          (!funds.length || weights.some((x) => !Number.isFinite(x) || x <= 0))
        )
          throw Error("Sélectionnez des SCPI et renseignez leurs poids.");
        return project(p, k, real ? funds : [], shocked);
      } catch (e) {
        return String((e as Error).message);
      }
    });
  const results = simulate(stress);
  const baseline = stress ? simulate(false) : results;
  const tag = profiles[profile] + (stress ? "-stress" : "");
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
  return (
    <main className="loc">
      <header>
        <small>MAXIMUSSCPI　 /　 SIMULATEUR IMMOBILIER</small>
        <h1>Immobilier locatif ou SCPI : comparez votre rentabilité réelle</h1>
        <p>
          Appartement locatif, LMNP ou SCPI : quelle stratégie pourrait être la
          plus adaptée à vos objectifs ?
        </p>
        <p>
          Comparez vos revenus nets, votre effort d'épargne, votre fiscalité et
          votre enrichissement à long terme.
        </p>
      </header>
      <section>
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
                set(defaults);
                switchTo(1);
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
        <div className="presets">
          <div className="bar">
            <div>
              {profiles.map((name, i) => (
                <button
                  key={name}
                  aria-pressed={i === profile}
                  onClick={() => switchTo(i)}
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
          {mode("equal", "Comparaison", "Même apport", "Même budget")}
          {!!p.equal && (
            <>
              {field("budget", "Épargne par mois (€)")}
              {percent("alternative", "Placement net annuel", -50)}
            </>
          )}
        </div>
        <div className="fields returns">
          {percent("bare", "Rendement brut nu")}
          {percent("furnished", "Rendement brut meublé")}
          {percent("distribution", "Distribution SCPI projetée")}
        </div>
        <p>
          {p.equal
            ? "B • Les excédents et le budget non consommé sont placés en fin d’année. Le TRI inclut les versements annuels du budget et le placement final."
            : "A • Les excédents sont encaissés. Les besoins supplémentaires sont financés par votre épargne."}{" "}
          Même enveloppe globale, dette initiale de {fmt(finance(p, 0).debt)}{" "}
          par stratégie. Les frais réduisent le montant investi.
        </p>
        <div hidden={!expert}>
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
              {monthly(0, "bare")}
              {monthly(1, "furnished")}
              {percent("vacancy", "Vacance")}
              {percent("unpaid", "Impayés résiduels après garantie")}
              {percent("management", "Gestion")}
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
                "Autres recettes meublées et charges refacturées (€)",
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
                  {percent("spread", "Écart souscription / retrait")}
                  {field("wait", "Jouissance différée (mois)", 36, 0, 1)}
                </>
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
            <p>
              Approximation à ajuster aux conventions et à l’IFU de chaque
              fonds. La répartition des actifs sert à estimer celle des revenus.
              Les deux surcoûts français représentent des taux marginaux
              résiduels à estimer, après mécanisme conventionnel.
            </p>
          </details>
        </div>
      </section>
      <div className="bar">
        <h2>
          Votre comparaison · {profiles[profile]}
          {stress ? " sous stress" : ""}
        </h2>
        <span>Mensuel moyen de l’an 1 · Sortie à {p.years} ans</span>
      </div>
      <div className="cards">
        {results.map((r, k) => (
          <section key={k} style={{ borderTop: "4px solid " + colors[k] }}>
            <h2 style={{ color: colors[k] }}>{names[k]}</h2>
            {k === 2 ? (
              <p>
                Détention directe ·{" "}
                {real ? "Catalogue" : "Agrégé · " + p.france + " % France"}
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
                  Apport: fmt(p.capital),
                  "Prix investi": fmt(r.invested),
                  "Revenu net / mois": fmt(r.rows[0].Net / 12),
                  "Effort / mois": fmt(Math.max(0, -r.rows[0].Mensuel)),
                  "Effort cumulé": fmt(r.last.Effort),
                  "Revente nette¹": fmt(r.last.Récupérable),
                  ...(p.equal ? { Placement: fmt(r.last.Placement) } : {}),
                  "Capital à terme": fmt(r.last.Total),
                  Enrichissement: fmt(r.last.Gain),
                  "TRI net annuel": pct(r.tri),
                  "Gain / apports": pct(r.roi),
                }).map(([a, b]) => (
                  <div className="bar" key={a}>
                    <span>{a}</span>
                    <b>{b}</b>
                  </div>
                ))}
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
                <button onClick={() => download(r, k, tag)}>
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
      <section>
        <h2>À vérifier avant d’investir</h2>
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
            constante et TMI fixe. Pas de calcul du barème complet, de CSG
            déductible ni d’IFI. Hors location saisonnière, LMP, sociétés,
            démembrement et dispositifs spéciaux.
          </p>
          <p>
            Foncier français au réel ou micro sous 15 000 € inclus (30 %). PS
            17,2 %. Déficit hors intérêts imputé dans la limite de 10 700 €,
            majoration énergétique éventuelle à 21 400 €. Reprise simplifiée des
            trois dernières économies en cas de vente anticipée.
          </p>
          <p>
            LMNP longue durée • micro-BIC à 50 % si N−1 ou N−2 ne dépasse pas 83
            600 €. PS 18,6 %. Test LMP au-delà de 23 000 € et des revenus
            comparables du foyer. Autres recettes utilisées uniquement pour les
            seuils. Déficits reportés dix ans. Au réel, amortissements linéaires
            plafonnés au résultat, immobilier avant mobilier, reliquat reporté.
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
            réel peut différer des distributions. Fiscalité étrangère
            indicative, sans calcul automatique par pays. Pas de délai de
            revente simulé.
          </p>
          <p>
            Les frais de prêt sont supposés déductibles en totalité au réel, à
            vérifier sur justificatifs. Les mensualités sont lissées sur
            l’année. Le TRI actualise les flux annuels, sortie comprise. Une
            réserve non consommée est restituée à la sortie. Les charges fixes
            ne sont pas indexées.
          </p>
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
        <button aria-pressed="true" onClick={onContact}>
          Faire vérifier mes hypothèses avec un conseiller
        </button>
      </section>
    </main>
  );
}
