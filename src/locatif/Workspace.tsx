import { useState, useEffect } from "react";
import {
  headings,
  column,
  validated,
  finance,
  annualRent,
  type Inputs,
  type Fund,
} from "./engine";
import { limits, type Outcome } from "./decision";
import { makeReport } from "./report";
import { pack, type Settings } from "./session";

const amount = (n: number) => Math.round(n).toLocaleString("fr-FR") + " €";
const storageKey = "maximus.locatif.v5";
type Saved = {
  name: string;
  token: string;
  gains: (number | null)[];
  scenario: string;
};
function readSaved(): Saved[] {
  try {
    const a = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(a)
      ? a
          .filter(
            (s) =>
              typeof s?.name === "string" &&
              typeof s.scenario === "string" &&
              typeof s.token === "string" &&
              Array.isArray(s.gains) &&
              s.gains.every((n: unknown) => n === null || Number.isFinite(n)),
          )
          .slice(0, 8)
      : [];
  } catch {
    return [];
  }
}
export function Workspace({
  settings,
  restore,
  results,
  p,
  tag,
  funds,
}: {
  settings: Settings;
  restore: (str: string) => void;
  results: Outcome[];
  p: Inputs;
  tag: string;
  funds: Fund[];
}) {
  const names = headings(p);
  const [title, name] = useState(""),
    [saved, save] = useState(readSaved),
    [notice, tell] = useState(""),
    [link, share] = useState(""),
    [paste, edit] = useState("");
  const [capacity, budget] = useState(p.budget),
    [cash, reserve] = useState(0);
  const [analysis, record] = useState<{ key: string; rows: string[][] }>({
    key: "",
    rows: [],
  });
  useEffect(() => {
    budget(p.budget);
  }, [p.budget]);
  useEffect(() => {
    share("");
  }, [JSON.stringify(settings)]);
  const key = JSON.stringify([settings, capacity, cash]);
  const rows = analysis.key === key ? analysis.rows : [];
  function persist(next: Saved[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      save(next);
      tell("Liste mise à jour sur cet appareil.");
    } catch {
      tell("Stockage local indisponible. Utilisez le code de partage.");
    }
  }
  function details() {
    const lines = Array.from(
      document.querySelectorAll<HTMLLabelElement>(".loc .project label"),
    ).flatMap((l) => {
      const e =
        l.querySelector("input,select") ||
        l.parentElement?.querySelector("select");
      if (!e) return [];
      const value =
        e instanceof HTMLSelectElement
          ? e.selectedOptions[0]?.textContent
          : (e as HTMLInputElement).value;
      return value
        ? [(l.firstChild?.textContent || "").trim() + " · " + value]
        : [];
    });
    return [
      settings.place || "Localisation non précisée",
      ...(rows.length
        ? [
            "Capacité testée avec " +
              amount(capacity) +
              "/mois et une réserve de " +
              amount(cash),
          ]
        : []),
      ...names.map(
        (n, k) =>
          n +
          " • " +
          (k === 2
            ? "Détention directe"
            : (column(p, k) ? p.bicMicro : p.bareMicro)
              ? "Micro"
              : "Réel") +
          " • dette " +
          amount(finance(p, column(p, k)).debt) +
          (k === 2
            ? ""
            : " • loyer mensuel " + amount(annualRent(p, column(p, k)) / 12)),
      ),
      ...lines,
      ...funds.map(
        (f) =>
          f.name +
          " • " +
          f.weight.toFixed(2) +
          " % du portefeuille • taux projeté " +
          (f.yieldRate ?? p.distribution) +
          " %",
      ),
      ...(settings.stress
        ? [
            "Stress actif • loyers -10 %, vacance doublée, charges +20 %, distributions -20 %, prix -15 %.",
          ]
        : []),
      "Les hypothèses sont indicatives. Les apports non utilisés sont placés. Les conventions étrangères, la fiscalité et les travaux sont à contrôler sur justificatifs.",
    ];
  }
  function current() {
    validated(settings.personal);
    if (!results.some((r) => typeof r !== "string"))
      throw Error("Corrigez la simulation avant de la conserver.");
    return pack({ ...settings, personal: validated(settings.personal) });
  }
  function action(run: () => void) {
    try {
      tell("");
      run();
    } catch (e) {
      tell(String((e as Error).message));
    }
  }
  return (
    <>
      <section>
        <h2>Jusqu’où puis-je investir ?</h2>
        <p>
          Les seuils comparent l’enrichissement nominal au terme choisi. Le prix
          maximal conserve le loyer saisi. Au comptant, il est limité à votre
          enveloppe, avec un solde non rémunéré. La capacité suppose que les
          excédents restent disponibles.
        </p>
        <div className="fields">
          <label>
            Épargne disponible (€/mois)
            <input
              type="number"
              min="0"
              value={capacity}
              onChange={(e) => budget(+e.target.value)}
            />
          </label>
          <label>
            Réserve en plus de l’apport (€)
            <input
              type="number"
              min="0"
              value={cash}
              onChange={(e) => reserve(+e.target.value)}
            />
          </label>
        </div>
        <button
          onClick={() =>
            action(() => {
              validated(p);
              record({
                key,
                rows: limits(
                  p,
                  funds,
                  settings.stress,
                  results,
                  capacity,
                  cash,
                ),
              });
            })
          }
        >
          Calculer mes seuils
        </button>
        {rows.length > 0 && (
          <>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Stratégie</th>
                    <th>Indicateur</th>
                    <th>Seuil estimé</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([a, b, c]) => (
                    <tr key={a + b}>
                      <td>{a}</td>
                      <td>{b}</td>
                      <td>{c}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Recherche numérique sur une plage bornée. Les seuils fiscaux et
              les parts entières peuvent créer des discontinuités. Estimation de
              trésorerie hors critères d’octroi bancaire. À crédit, le seuil de
              travaux suppose un emprunt additionnel. Au comptant, les travaux
              nécessitent une épargne supplémentaire.
            </p>
          </>
        )}
      </section>
      <section>
        <h2>Mes simulations</h2>
        <label>
          Nom du projet
          <input
            placeholder="Projet 1"
            value={title}
            maxLength={70}
            onChange={(e) => name(e.target.value)}
          />
        </label>
        <button
          onClick={() =>
            action(() => {
              if (saved.length >= 8)
                throw Error(
                  "Huit projets enregistrés. Retirez une ligne avant de continuer.",
                );
              persist([
                ...saved,
                {
                  token: current(),
                  name: title || "Projet " + (saved.length + 1),
                  scenario: tag + " • " + names.slice(0, 2).join(" / "),
                  gains: results.map((r) =>
                    typeof r === "string" ? null : r.last.Gain,
                  ),
                },
              ]);
            })
          }
        >
          Enregistrer sur cet appareil
        </button>
        <button
          onClick={() =>
            action(() => {
              current();
              const file = location.protocol === "file:";
              share(
                (file
                  ? ""
                  : location.origin +
                    "/simulateur-immobilier-locatif-vs-scpi/") +
                  "#v5=" +
                  pack({
                    ...settings,
                    personal: validated(settings.personal),
                    place: "",
                  }),
              );
              tell(
                file
                  ? "Transmettez ce code avec la démo V5."
                  : "Le lien nécessite la même version du simulateur.",
              );
            })
          }
        >
          Préparer un partage
        </button>
        <button
          onClick={() =>
            action(() => {
              current();
              void makeReport(results, p, title, tag, details(), rows).catch(
                () =>
                  tell("Export PDF indisponible. Vérifiez le téléchargement."),
              );
            })
          }
        >
          Télécharger mon rapport PDF
        </button>
        <p>
          Les sauvegardes restent dans ce navigateur. Un partage contient les
          paramètres financiers en clair, sans le nom du projet ni la ville.
          Réservez-le aux personnes de confiance.
        </p>
        {link && (
          <>
            <textarea
              aria-label="Code de partage"
              readOnly
              value={link}
              onFocus={(e) => e.target.select()}
            />
            <button
              onClick={() =>
                navigator.clipboard
                  ?.writeText(link)
                  .then(() => tell("Copié."))
                  .catch(() =>
                    tell("Sélectionnez le code pour le copier manuellement."),
                  )
              }
            >
              Copier
            </button>
          </>
        )}
        <details>
          <summary>Importer une simulation</summary>
          <textarea
            aria-label="Simulation à importer"
            value={paste}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            onClick={() =>
              action(() => {
                restore(paste.trim().split("#v5=").pop() || "");
                name("");
                share("");
                tell("Simulation importée.");
              })
            }
          >
            Importer
          </button>
        </details>
        {notice && <p role="status">{notice}</p>}
        {!!saved.length && (
          <>
            <p>
              Enrichissement nominal enregistré • une restauration recalcule
              avec le catalogue chargé.
            </p>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Projet</th>
                    <th>Option 1</th>
                    <th>Option 2</th>
                    <th>SCPI</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {saved.map((s, i) => (
                    <tr key={i}>
                      <td>
                        {s.name} · {s.scenario}
                      </td>
                      {s.gains.map((x, j) => (
                        <td key={j}>{x === null ? "—" : amount(x)}</td>
                      ))}
                      <td>
                        <button
                          onClick={() =>
                            action(() => {
                              restore(s.token);
                              name(s.name);
                              share("");
                              tell("Simulation restaurée.");
                            })
                          }
                        >
                          Restaurer
                        </button>
                        <button
                          onClick={() =>
                            persist(saved.filter((_, j) => j !== i))
                          }
                        >
                          Supprimer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}
