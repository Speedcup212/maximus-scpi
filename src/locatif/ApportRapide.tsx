import { useState } from "react";
import { defaults, type Inputs } from "./engine.ts";
import { apport } from "./apport.ts";

const euro = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
}).format;
export function ApportRapide({
  p,
  apply,
}: {
  p: Inputs;
  apply: (patch: Partial<Inputs>) => void;
}) {
  const [open, toggle] = useState(false);
  const [price, setPrice] = useState("150000");
  const [rate, setRate] = useState("1");
  const [fixed, setFixed] = useState(false);
  const [cost, setCost] = useState("");
  const [file, setFile] = useState("900");
  const [notary, setNotary] = useState("");
  const [last, remember] = useState("");
  const number = (s: string) => (s === "" ? NaN : Number(s));
  const calc = apport(
    p,
    number(price),
    number(notary),
    number(fixed ? cost : rate),
    fixed,
    number(file),
  );
  const signatureOf = (x: Inputs) =>
    JSON.stringify([
      x.managementView,
      x.lease,
      x.same,
      x.credit,
      x.capital,
      x.total,
      x.notary,
      x.guarantee,
      x.file,
      x.agency,
      x.works,
      x.furniture,
      x.downLM,
      x.downSC,
    ]);
  const signature = signatureOf(p);
  const input = (
    label: string,
    value: string,
    update: (s: string) => void,
    max = 1e8,
  ) => (
    <label>
      {label}
      <input
        type="number"
        step="any"
        min={0}
        max={max}
        value={value}
        onPaste={(e) => {
          const raw = e.clipboardData
            .getData("text")
            .replace(/[\s€%]/g, "")
            .replace(",", ".");
          if (/^\d+(?:\.\d+)?$/.test(raw)) {
            e.preventDefault();
            update(raw);
          }
        }}
        onChange={(e) => update(e.target.value)}
      />
    </label>
  );
  return (
    <div className="loc-cash">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="cash-panel"
        onClick={() => {
          if (!open && last !== signature) {
            setNotary(String(p.notary));
            setFile(String(p.file === defaults.file ? 900 : p.file));
            if (!last || calc?.patch.guarantee !== p.guarantee)
              setFixed(p.guarantee !== defaults.guarantee);
            setCost(String(p.guarantee));
          }
          toggle(!open);
        }}
      >
        {open ? "Fermer le calcul" : "Calculer mon apport"}
      </button>
      {!open && (
        <span role="status">
          {last === signature
            ? "Appliqué · Apport " +
              euro(p.capital) +
              " · Prêt " +
              euro(p.total - p.capital)
            : "À partir du prix hors frais"}
        </span>
      )}
      <div hidden={!open} id="cash-panel">
        <p>
          Le calcul suppose un prêt couvrant 100 % du prix hors frais. L’apport
          couvre les frais. Le montant demandé par la banque peut varier.
        </p>
        <div className="fields">
          {input("Prix du bien hors frais (€)", price, setPrice)}
          {input("Frais de notaire estimés (%)", notary, setNotary, 100)}
          <label>
            Calcul de la garantie
            <select
              value={fixed ? "fixed" : "rate"}
              onChange={(e) => setFixed(e.target.value === "fixed")}
            >
              <option value="rate">En % du prêt</option>
              <option value="fixed">Montant du devis</option>
            </select>
          </label>
          {fixed
            ? input("Garantie du prêt (€)", cost, setCost)
            : input("Garantie du prêt (%)", rate, setRate, 100)}
          {input("Frais de dossier (€)", file, setFile)}
        </div>
        {calc ? (
          <>
            <div className="cash-summary" aria-live="polite">
              <div>
                Notaire <b>{euro(calc.acquisition)}</b>
              </div>
              <div>
                Garantie <b>{euro(calc.patch.guarantee)}</b>
              </div>
              <div>
                Dossier <b>{euro(calc.patch.file)}</b>
              </div>
              {!!p.agency && (
                <div>
                  Agence à l’achat <b>{euro(p.agency)}</b>
                </div>
              )}
              {!!p.works && (
                <div>
                  Travaux <b>{euro(p.works)}</b>
                </div>
              )}
              {!!calc.furniture && (
                <div>
                  Mobilier <b>{euro(calc.furniture)}</b>
                </div>
              )}
              <div>
                Prêt immobilier <b>{euro(calc.loan)}</b>
              </div>
              <div>
                Projet frais inclus <b>{euro(calc.patch.total)}</b>
              </div>
              <div className="cash-total">
                Apport estimé <b>{euro(calc.patch.capital)}</b>
              </div>
            </div>
            <p>
              Référence en location {calc.furnished ? "meublée" : "nue"}.{" "}
              {p.same
                ? "En location nue, le prêt est réduit du mobilier."
                : !p.managementView
                  ? "À budget égal, le mobilier réduit le prix du bien meublé."
                  : ""}{" "}
              Les SCPI conservent le même budget global, sans frais de notaire.
            </p>
            <p>
              Le taux de garantie de 1 % est un exemple. Vérifiez le montant
              avec votre banque ou le{" "}
              <a
                href="https://www.creditlogement.fr/particuliers/simulateur-frais-de-garantie/"
                target="_blank"
                rel="noopener noreferrer"
              >
                simulateur Crédit Logement
              </a>
              . Garantie comptée sans restitution. Les travaux initiaux, le
              mobilier applicable et les frais d’agence à l’achat sont payés sur
              fonds propres.
            </p>
            {!!(p.distinct && (p.downLM || p.downSC)) && (
              <p>
                Les apports spécifiques seront remplacés par cet apport commun.
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                const next = { ...p, ...calc.patch };
                remember(signatureOf(next));
                apply(calc.patch);
                toggle(false);
              }}
            >
              Appliquer cet apport · {euro(calc.patch.capital)}
            </button>
          </>
        ) : (
          <p role="alert">
            Vérifiez le prix, les frais et les taux de 0 à 100 %. Le projet doit
            rester sous 100 M€ avec au moins 1 € d’apport.
          </p>
        )}
      </div>
    </div>
  );
}
