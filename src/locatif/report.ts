import type { Outcome } from "./decision";
import { headings, type Inputs } from "./engine";
import { law } from "./fiscal";
export async function makeReport(
  results: Outcome[],
  p: Inputs,
  title: string,
  scenario: string,
  details: string[],
  thresholds: string[][],
) {
  const names = headings(p);
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const clean = (s: string) =>
    s
      .replace(/[\u202f\u00a0]/g, " ")
      .replace(/−/g, "-")
      .replace(/[’]/g, "'")
      .replace(/[→]/g, ">")
      .replace(/≈/g, "~")
      .replace(/[≤]/g, "<=")
      .replace(/[≥]/g, ">=")
      .replace(/[^\x20-\xff€]/g, " ");
  const money = (x: number) =>
    clean(Math.round(x).toLocaleString("fr-FR") + " €");
  const rate = (x: number | null) =>
    x === null ? "n.d." : x.toFixed(2) + " %";
  let y = 0;
  function page(heading: string) {
    if (y) doc.addPage();
    doc
      .setFillColor(12, 37, 67)
      .rect(0, 0, 210, 29, "F")
      .setTextColor(130, 236, 215)
      .setFontSize(10)
      .text("MAXIMUSSCPI    /    SIMULATION PRIVÉE", 15, 11);
    doc
      .setTextColor(255, 255, 255)
      .setFontSize(16)
      .text(clean(heading), 15, 22);
    doc
      .setTextColor(65, 85, 104)
      .setFontSize(8)
      .text(
        "Capital, revenus et liquidité non garantis. Illustration sans recommandation personnalisée.",
        15,
        287,
      );
    doc.text(String(doc.getNumberOfPages()), 194, 287, { align: "right" });
    y = 39;
  }
  function line(s: string, bold = false) {
    const text = doc
      .setFontSize(bold ? 11 : 9)
      .setFont("helvetica", bold ? "bold" : "normal")
      .splitTextToSize(clean(s), 178);
    if (y + text.length * 5 > 278) page("Suite");
    doc.setTextColor(21, 51, 75).text(text, 15, y);
    y += 5 * text.length + 2;
  }
  page("Immobilier locatif ou SCPI");
  line(title.slice(0, 90) || "Mon projet", true);
  line(
    new Date().toLocaleDateString("fr-FR") +
      "   /   " +
      scenario +
      "   /   " +
      p.years +
      " ans   /   Capital " +
      money(p.capital) +
      "   /   Inflation " +
      p.inflation +
      " %",
  );
  for (const [i, r] of results.entries()) {
    line(names[i], true);
    if (typeof r === "string") {
      line(r);
      continue;
    }
    line(
      (i === 2
        ? "Gestion intégrée aux distributions"
        : "Gestion " + money(r.managementCost)) +
        "   |   Temps " +
        r.time +
        " h/mois   |   Gain après temps valorisé " +
        money(r.economic),
    );
    line(
      "Prix investi " +
        money(r.invested) +
        "   |   Apport " +
        money(r.down) +
        "   |   Emprunt " +
        money(r.debt),
    );
    line(
      "Flux mensuel an 1 " +
        money(r.rows[0].Mensuel) +
        (p.equal
          ? "   |   Réserve supplémentaire "
          : "   |   Besoin cumulé maximal ") +
        money(r.peak) +
        "   |   Effort cumulé " +
        money(r.last.Effort),
    );
    line(
      "Capital final " +
        money(r.last.Total) +
        "   |   Enrichissement " +
        money(r.last.Gain) +
        "   |   En euros constants " +
        money(r.last.GainRéel),
    );
    line(
      "TRI net " +
        rate(r.tri) +
        "   |   TRI réel " +
        rate(r.realTri) +
        "   |   Délai de sortie " +
        r.delay +
        " mois",
    );
    y += 3;
  }
  if (
    p.managementView &&
    typeof results[0] !== "string" &&
    typeof results[1] !== "string"
  ) {
    const cost = results[0].last.Gain - results[1].last.Gain,
      time = (p.hours - p.delegatedHours) * 12 * p.years;
    line(
      "Délégation / écart net par rapport au direct " +
        money(-cost) +
        " / temps libéré " +
        time.toLocaleString("fr-FR") +
        " h" +
        (time > 0 && cost > 0
          ? " / seuil " +
            (cost / time).toFixed(2).replace(".", ",") +
            " € par heure"
          : ""),
    );
  }
  line("Limites de la projection", true);
  line(
    "Fiscalité " +
      law.version +
      " figée, TMI approchée, revenus étrangers estimés. Vérifier les conventions, la revente, les amortissements et les prêts. Les impôts sont provisionnés en fin d’année. Le prix de revente et le délai effectif ne sont pas garantis.",
  );
  if (thresholds.length) {
    page("Seuils indicatifs");
    line(
      p.credit
        ? "Prix à loyer fixe et financement variable. Travaux financés par crédit supplémentaire."
        : "Prix plafonné à l’enveloppe disponible. Solde non rémunéré. Travaux couverts par un apport complémentaire.",
    );
    for (const row of thresholds) line(row.join("   /   "));
  }
  page("Hypothèses saisies");
  for (const d of details) line(d);
  for (const [i, r] of results.entries()) {
    if (typeof r === "string") continue;
    page(names[i] + "   /   Projection annuelle en euros");
    line(
      "Flux après financement, impôts courants et capital net en cas de sortie. Montants arrondis.",
      false,
    );
    const table = [
      ["An", "Brut", "Impôts", "Flux", "Dette", "Sortie nette", "Gain"],
      ...r.rows.map((a) =>
        [
          a.Année,
          a.Brut,
          a.IR + a.PS + a.Étranger + a.IFI + a["Dont taxe d’habitation"],
          a.Flux,
          a.Dette,
          a.Récupérable,
          a.Gain,
        ].map((x) => String(Math.round(x))),
      ),
    ];
    table.forEach((row, j) => {
      if (j % 2 === 0)
        doc.setFillColor(231, 242, 246).rect(14, y - 4, 182, 6.6, "F");
      row.forEach((v, k) =>
        doc
          .setFontSize(v.length > 10 ? 6 : 8)
          .text(v, [23, 48, 75, 102, 131, 164, 193][k], y, { align: "right" }),
      );
      y += 6.7;
    });
  }
  doc.save("MaximusSCPI-comparaison.pdf");
}
