// Source commune au HTML initial et à la page interactive.
const site = 'https://maximusscpi.com';
export const slug = 'simulateur-immobilier-locatif-vs-scpi';
export const url = site + '/' + slug + '/';
export const title = 'Immobilier locatif ou SCPI ? Simulateur net | MaximusSCPI';
export const description = 'Comparez gestion directe, agence ou conciergerie longue durée et SCPI. Simulez les revenus nets, le temps de gestion et la revente, en location nue ou LMNP.';
export const h1 = 'Immobilier locatif ou SCPI : comparez votre rentabilité réelle';
export const intro = 'À apport et horizon identiques, comparez le revenu mensuel après charges, impôts estimés et crédit, puis le capital net à la revente. Le temps de gestion est évalué séparément.';
export const sections = [
  ['Comment comparer un appartement et des parts de SCPI ?', 'Partez du même apport et de la même durée. Pour le logement, retranchez des loyers la vacance, les charges, les travaux et les honoraires. Pour la SCPI, tenez compte du délai avant les premiers revenus et des conditions de retrait. Le taux de distribution d’une SCPI et le rendement locatif brut ne suffisent pas pour départager les deux projets.'],
  ['Combien coûte la gestion déléguée ?', 'Exemple fictif avec 10 000 € de loyers hors charges encaissés sur un an et un mandat à 6 % TTC. Les honoraires représentent 600 € avant incidence fiscale et frais fixes. Si vous gagnez deux heures par mois, cela revient à 25 € par heure libérée. Le simulateur recalcule ce seuil sur toute la durée à partir de l’écart net entre les deux modes de gestion.'],
  ['Comment tester la location nue et le LMNP ?', 'Sélectionnez « Location nue ou LMNP ? » pour comparer un logement nu, une location meublée non professionnelle de longue durée et les SCPI. Ajustez le mobilier, les loyers et les charges. La conciergerie concerne ici les baux de longue durée. Les nuitées touristiques ne sont pas modélisées.'],
  ['Pourquoi distinguer trésorerie et enrichissement ?', 'Un remboursement de capital réduit la trésorerie disponible et la dette restante. Un projet peut donc demander un effort mensuel tout en créant du patrimoine. Examinez le besoin de trésorerie maximal avant de comparer le capital final et le taux de rendement interne.'],
  ['Que se passe-t-il si la revente prend du temps ?', 'Testez une baisse du prix, plusieurs mois de vacance ou un délai de retrait des parts. Vérifiez si vous pouvez encore régler les échéances. La revente des parts peut être impossible au moment souhaité. Capital, revenus et liquidité ne sont pas garantis.'],
  ['Comment interpréter les résultats fiscaux ?', 'Les montants sont indicatifs. Vérifiez les charges admises, les amortissements et la fiscalité de la cession selon votre situation. Pour les revenus étrangers, rapprochez vos hypothèses du relevé fiscal de la société de gestion et de la convention applicable. Cette simulation ne constitue pas un conseil personnalisé.']
];
export const links = [
  ['/simulateurs/', 'Tous les simulateurs'],
  ['/comparateur-scpi/', 'Comparer les SCPI'],
  ['/methodologie-donnees-scpi/', 'Méthodologie des données'],
  ['/risques-scpi/', 'Risques des SCPI'],
  ['https://www.impots.gouv.fr/particulier/les-regimes-dimposition', 'Régimes fiscaux sur impots.gouv.fr']
];
export const schema = {
  '@context':'https://schema.org',
  '@graph': [
    {'@type':'WebPage','@id':url+'#page',url,name:h1,description,inLanguage:'fr-FR',mainEntity:{'@id':url+'#outil'},breadcrumb:{'@id':url+'#fil'}},
    {'@type':'BreadcrumbList','@id':url+'#fil',itemListElement:[
      ['Accueil', site+'/'],['Simulateurs',site+'/simulateurs/'],[h1,url]
    ].map(([name,item],i)=>({'@type':'ListItem',position:i+1,name,item}))},
    {'@type':'WebApplication','@id':url+'#outil',url,name:'Simulateur immobilier locatif ou SCPI',description,applicationCategory:'FinanceApplication',operatingSystem:'Web',inLanguage:'fr-FR',isAccessibleForFree:true,offers:{'@type':'Offer',price:0,priceCurrency:'EUR'}},
    {'@type':'FAQPage','@id':url+'#questions',isPartOf:{'@id':url+'#page'},mainEntity:sections.map(([name,text])=>({'@type':'Question',name,acceptedAnswer:{'@type':'Answer',text}}))}
  ]
};
