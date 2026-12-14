import { useState } from "react";
import RdvModal from "../components/RdvModal";
import { trackFunnelEvent } from "../utils/funnelAnalytics";
export function measure(
  event: "simulation_start" | "simulation_result" | "rdv_click",
) {
  trackFunnelEvent(event, {
    source: "simulateur_locatif",
    form_type: "lead_simulation",
  });
}
export function Contact({
  summary,
  amount,
  onContact,
}: {
  summary: string;
  amount: string;
  onContact: () => void;
}) {
  const [consent, agree] = useState(false),
    [opened, open] = useState(false);
  return (
    <>
      <details>
        <summary>Préparer le rendez-vous</summary>
        <p>{summary}</p>
        <label>
          <input
            style={{ display: "inline", width: "auto", height: "auto" }}
            type="checkbox"
            checked={consent}
            onChange={(e) => agree(e.target.checked)}
          />{" "}
          Je souhaite préremplir le formulaire du cabinet avec ce résumé. Je
          peux le modifier avant de l’envoyer. Calendly reçoit le nom et
          l’adresse e-mail lors de la prise de rendez-vous.
        </label>
      </details>
      <button
        aria-pressed="true"
        onClick={() => {
          measure("rdv_click");
          if (consent) open(true);
          else onContact();
        }}
      >
        Faire analyser mon projet immobilier
      </button>
      {opened && (
        <RdvModal
          isOpen
          onClose={() => open(false)}
          locatif={{ montant: amount, commentaire: summary }}
        />
      )}
    </>
  );
}
