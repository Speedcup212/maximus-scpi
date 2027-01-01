interface PilotSection {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: { caption: string; headers: string[]; rows: string[][] };
  links?: { href: string; label: string }[];
  note?: string;
}
interface PilotArticle { slug: string; title: string; description: string; sections: PilotSection[] }
export function renderPilotSectionHtml(section: PilotSection): string;
export function renderPilotArticleHtml(pilot: PilotArticle): string;
export function renderPilotMarkdown(pilot: PilotArticle): string;
