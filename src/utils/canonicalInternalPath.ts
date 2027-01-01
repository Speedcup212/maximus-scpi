import managerCanonicalRoutes from '../data/managerCanonicalRoutes.json';

const managers: Record<string, string> = managerCanonicalRoutes.managers;
const hubs: Record<string, string> = managerCanonicalRoutes.hubs;

/** Adresse unique d'une ancienne page gestionnaire (`sofidy-scpi` -> `/societe-gestion/sofidy/`). */
export const legacyManagerTarget = (path: string): string | null => {
  const slug = path.replace(/^\/+|\/+$/g, '');
  if (managers[slug]) return `/societe-gestion/${managers[slug]}/`;
  return hubs[slug] ?? null;
};

/**
 * Lien interne direct : barre finale et adresse canonique, sans passer par une redirection.
 * Les liens externes, ancres, fichiers et paramètres ne changent pas.
 */
export const canonicalInternalPath = (href: string): string => {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  const cut = href.search(/[?#]/);
  const path = cut === -1 ? href : href.slice(0, cut);
  const suffix = cut === -1 ? '' : href.slice(cut);
  const target = legacyManagerTarget(path);
  if (target) return target + suffix;
  if (path === '/' || path.endsWith('/') || /\.[a-z0-9]+$/i.test(path)) return href;
  return `${path}/${suffix}`;
};
