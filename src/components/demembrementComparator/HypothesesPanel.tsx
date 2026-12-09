import React from 'react';
import { FISCAL_REFERENCE_DATE, formatEuro, type ComparisonResult } from '../../utils/demembrementComparatorEngine';

type Level = 'certain' | 'probable' | 'a_verifier';

const LEVEL_STYLE: Record<Level, { label: string; cls: string }> = {
  certain: { label: 'Certain', cls: 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40' },
  probable: { label: 'Probable', cls: 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40' },
  a_verifier: { label: 'À vérifier', cls: 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/40' },
};

const Tag: React.FC<{ level: Level }> = ({ level }) => (
  <span className={`inline-block shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${LEVEL_STYLE[level].cls}`}>
    {LEVEL_STYLE[level].label}
  </span>
);

const Item: React.FC<{ level: Level; children: React.ReactNode }> = ({ level, children }) => (
  <li className="flex gap-3 items-start">
    <Tag level={level} />
    <span>{children}</span>
  </li>
);

const SOURCES: Array<{ label: string; href: string }> = [
  { label: 'Barème de l’impôt sur le revenu 2026 — Service-Public', href: 'https://www.service-public.gouv.fr/particuliers/actualites/A18045' },
  { label: 'Plus-values immobilières : prix d’acquisition — BOI-RFPI-PVI-20-10-20-10', href: 'https://bofip.impots.gouv.fr/bofip/309-PGP.html' },
  { label: 'Taxe sur les plus-values immobilières élevées — BOI-RFPI-TPVIE-20', href: 'https://bofip.impots.gouv.fr/bofip/8597-PGP.html' },
  { label: 'Élimination des doubles impositions — BOI-INT-DG-20-20-100', href: 'https://bofip.impots.gouv.fr/bofip/4877-PGP.html' },
  { label: 'Imposition des revenus de source étrangère — impots.gouv.fr', href: 'https://www.impots.gouv.fr/international-particulier/imposition-des-revenus-de-source-etrangere' },
  { label: 'Code général des impôts — art. 31, 150 UB, 150 VB, 150 VC, 154 quinquies, 1609 nonies G', href: 'https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006069577' },
];

const HypothesesPanel: React.FC<{ result: ComparisonResult }> = ({ result }) => {
  const np = result.nuePropriete;
  const dateFr = FISCAL_REFERENCE_DATE.split('-').reverse().join('/');
  return (
    <details className="group rounded-xl border border-gray-700 bg-gray-800/60" data-testid="hypotheses">
      <summary className="cursor-pointer select-none px-5 py-4 text-sm font-semibold text-white flex items-center justify-between">
        Hypothèses, formules et sources fiscales (vérifiées au {dateFr})
        <span className="text-gray-400 group-open:rotate-90 transition-transform" aria-hidden>▶</span>
      </summary>
      <div className="px-5 pb-5 space-y-6 text-sm text-gray-300 leading-relaxed">
        <section>
          <h4 className="font-semibold text-white mb-2">Formules</h4>
          <ul className="list-disc pl-5 space-y-1">
            <li>Mode « capital investi identique » : équivalent pleine propriété = capital ÷ clé (nue-propriété ou usufruit).</li>
            <li>Mode « valeur de pleine propriété identique » : capital investi = valeur de référence × clé.</li>
            <li>Revenu brut de l’année t = équivalent pleine propriété × (1 + revalorisation)<sup>t−1</sup> × taux de distribution. La 1re année est réduite du délai de jouissance (pleine propriété et usufruit, qui le supporte). Aucun délai après le remembrement.</li>
            <li>Valeur théorique à l’horizon = équivalent pleine propriété × (1 + revalorisation)<sup>horizon</sup>. Capital net estimé en cas de revente = valeur théorique × (1 − écart souscription/retrait).</li>
            <li>Gain net global = revenus nets cumulés + capital net de revente − capital investi. TRI : taux annuel qui annule la valeur actuelle des flux (investissement en t = 0, revenus nets en fin d’année, capital net à l’horizon), calculé par encadrement et bissection.</li>
            <li>Valeur théorique, valeur de retrait et capital effectivement récupérable sont distincts : la revente dépend de l’existence de contreparties (retraits compensés ou marché secondaire) et n’est jamais garantie.</li>
          </ul>
        </section>

        <section>
          <h4 className="font-semibold text-white mb-2">Fiscalité retenue (personne physique résidente de France, détention en direct)</h4>
          <ul className="space-y-2">
            <Item level="certain">Revenus fonciers de source française : impôt sur le revenu à la TMI (barème 2026 sur les revenus 2025 : 0 %, 11 %, 30 %, 41 %, 45 %) et prélèvements sociaux de 17,2 %. Les revenus fonciers et les plus-values immobilières sont exclus de la hausse de CSG prévue par la LFSS 2026.</Item>
            <Item level="certain">CSG déductible de 6,8 points (CGI art. 154 quinquies) intégrée ; son effet, réel l’année suivante, est approché la même année.</Item>
            <Item level="probable">Revenus de source européenne : pas d’impôt sur le revenu ni de prélèvements sociaux français supplémentaires lorsque la convention prévoit un crédit d’impôt égal à l’impôt français ou l’exemption avec taux effectif. L’effet de taux effectif sur vos autres revenus n’est pas modélisé. Chaque convention et chaque pays diffèrent : aucune fiscalité européenne uniforme n’est appliquée.</Item>
            <Item level="a_verifier">Impôt prélevé à l’étranger : paramètre libre ({result.inputs.impotEtrangerPct.toLocaleString('fr-FR')} % retenu). Il varie selon le pays et la SCPI ; reportez le taux indiqué dans le rapport annuel ou le bulletin de la SCPI.</Item>
            <Item level="certain">Usufruit temporaire détenu en direct : le prix d’acquisition de l’usufruit n’est ni déductible ni amortissable en revenus fonciers (CGI art. 31, liste limitative). L’extinction ne crée aucune moins-value imputable.</Item>
            <Item level="certain">Remembrement : la réunion de l’usufruit à la nue-propriété à l’arrivée du terme n’est pas une cession et ne donne lieu à aucune imposition à cette date.</Item>
            <Item level="certain">Plus-value en cas de revente : 19 % d’impôt et 17,2 % de prélèvements sociaux, abattements pour durée de détention (exonération d’impôt après 22 ans, de prélèvements sociaux après 30 ans), surtaxe de 2 % à 6 % au-delà de 50 000 € de plus-value nette imposable.</Item>
            <Item level="probable">
              Nue-propriété : prix d’acquisition retenu = valeur de la pleine propriété à la date d’achat de la nue-propriété (tolérance BOI-RFPI-PVI-20-10-20-10 § 220 ; réponse ministérielle publiée au JO AN le 30/06/2015) et durée de détention décomptée depuis cette date.
              {np.plusValueSansTolerance && (
                <> Sans cette tolérance, l’impôt sur la plus-value serait estimé à <strong className="text-white">{formatEuro(np.plusValueSansTolerance.total)}</strong> au lieu de {formatEuro(np.plusValue?.total ?? 0)}.</>
              )}
            </Item>
            <Item level="a_verifier">Une réforme des plus-values immobilières est en discussion dans le projet de loi de finances pour 2027 (abattements, taux, surtaxe). Les règles applicables seront celles en vigueur à la date de cession.</Item>
            <Item level="a_verifier">Base imposable = distribution brute. Le revenu foncier réellement déclaré par la SCPI (IFU) peut différer : charges, produits financiers, report à nouveau.</Item>
            <Item level="certain">Non modélisés : micro-foncier, déficit foncier, crédit et intérêts d’emprunt, CEHR / contribution différentielle sur les hauts revenus, IFI, investissement via une société à l’IS (amortissement de l’usufruit, impôt sur les sociétés, traitement de la nue-propriété), non-résidents.</Item>
            <Item level="a_verifier">Clés de démembrement : ce sont des clés économiques contractuelles propres à chaque SCPI et à chaque durée, publiées par la société de gestion. Elles ne doivent pas être confondues avec le barème fiscal de l’usufruit (CGI art. 669). Point de départ du démembrement et délai de jouissance selon la note d’information de la SCPI.</Item>
          </ul>
        </section>

        <section>
          <h4 className="font-semibold text-white mb-2">Sources officielles consultées</h4>
          <ul className="list-disc pl-5 space-y-1">
            {SOURCES.map((s) => (
              <li key={s.href}>
                <a href={s.href} target="_blank" rel="noopener noreferrer" className="text-emerald-300 underline underline-offset-2 hover:text-emerald-200">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
  );
};

export default HypothesesPanel;
