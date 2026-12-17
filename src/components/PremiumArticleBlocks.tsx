import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { buildCalendlyUrl } from '../config/calendly';

const AMF_SCPI = 'https://www.amf-france.org/fr/espace-epargnants/comprendre-les-produits-financiers/placements-collectifs/scpi-un-autre-moyen-dinvestir-dans-limmobilier';

export function ArticleRiskNotice() {
  return <aside className="pa-risk" aria-label="Risques SCPI"><strong>Avant d’investir :</strong> les SCPI présentent un risque de perte en capital. Les revenus, le prix et le délai de revente ne sont pas garantis. Ce contenu est informatif et ne constitue pas un conseil personnalisé. <a href={AMF_SCPI} target="_blank" rel="noopener noreferrer">Comprendre les risques avec l’AMF</a>.</aside>;
}

export function ArticleAuthor({ readingTime }: { readingTime?: string }) {
  return <div className="pa-author"><img src="/images/eric-192.webp" alt="" width={42} height={42} /><div><strong>Éric Bellaiche, CGP-CIF</strong><span>MaximusSCPI{readingTime ? ` · ${readingTime}` : ''}</span></div></div>;
}

export function ArticleMobileContents({ sections }: { sections: { id: string; title: string }[] }) {
  const toc = sections.filter(section => section.title.trim());
  if (!toc.length) return null;
  return <details className="pa-mobile-toc"><summary>Dans cet article</summary><nav aria-label="Sommaire mobile"><ul>{toc.map(section => <li key={section.id}><a href={`#article-${section.id}`}>{section.title}</a></li>)}</ul></nav></details>;
}

export function ArticleNextSteps({ slug, sections, rail = false, onContactClick, simulatorHref = '/simulateurs/', simulatorLabel = 'Utiliser les simulateurs', contextPath }: { slug: string; sections?: { id: string; title: string }[]; rail?: boolean; onContactClick?: () => void; simulatorHref?: string; simulatorLabel?: string; contextPath?: string }) {
  const toc = sections?.filter(section => section.title.trim());
  const booking = buildCalendlyUrl(contextPath || `articles/${slug}`);
  return <aside className={rail ? 'pa-rail' : 'pa-next'} aria-label={rail ? 'Navigation et outils' : 'Poursuivre votre projet SCPI'}>
    {rail && !!toc?.length && <nav className="pa-toc" aria-label="Sommaire"><h2>Dans cet article</h2><ul>{toc.map(section => <li key={section.id}><a href={`#article-${section.id}`}>{section.title}</a></li>)}</ul></nav>}
    <h2>{rail ? 'Passer de la lecture à l’analyse' : 'Construisons votre réflexion SCPI'}</h2>
    <p>Comparez les caractéristiques, estimez les effets des modes de détention, puis échangez sur votre situation si nécessaire.</p>
    <div className="pa-actions">
      {simulatorHref !== "/comparateur-scpi/" && <a className="pa-btn" href="/comparateur-scpi/">Comparer les SCPI <ArrowUpRight size={15} aria-hidden /></a>}
      <a className="pa-btn" href={simulatorHref}>{simulatorLabel} <ArrowUpRight size={15} aria-hidden /></a>
      {onContactClick ? <button type="button" className="pa-btn pa-btn-primary" onClick={onContactClick}>Échanger avec Éric</button> : <a className="pa-btn pa-btn-primary" href={booking} rel="noopener">Échanger avec Éric <ArrowUpRight size={15} aria-hidden /></a>}
    </div>
    <p className="pa-note">Premier échange sans engagement. Toute recommandation nécessite l’analyse de votre situation.</p>
  </aside>;
}
