// Source unique pour le rendu React, HTML statique et Markdown des guides pilotes.
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const safeHref = href => {
  if (typeof href !== 'string' || !(/^(\/[^/\\]|https:\/\/)/.test(href)) || /[\s\u0000-\u001f]/.test(href)) throw new Error('URL éditoriale invalide');
  return href;
};
export function renderPilotSectionHtml(section) {
  const {paragraphs=[], bullets=[], table, links=[], note} = section;
  const tableHtml = table ? `<div class="pa-pilot-table" role="region" aria-label="${esc(table.caption)}" tabindex="0"><table><caption>${esc(table.caption)}</caption><thead><tr>${table.headers.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${table.rows.map(row=>`<tr>${row.map((cell,i)=>i===0?`<th scope="row">${esc(cell)}</th>`:`<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  return `<div class="pa-pilot-content" data-pilot-section-content="${esc(section.id)}">${paragraphs.map(p=>`<p>${esc(p)}</p>`).join('')}${bullets.length?`<ul>${bullets.map(b=>`<li>${esc(b)}</li>`).join('')}</ul>`:''}${tableHtml}${note?`<aside class="pa-pilot-note">${esc(note)}</aside>`:''}${links.length?`<ul class="pa-pilot-links">${links.map(l=>`<li><a href="${esc(safeHref(l.href))}">${esc(l.label)}</a></li>`).join('')}</ul>`:''}</div>`;
}
export function renderPilotArticleHtml(pilot) {
  return `<div data-pilot-article="${esc(pilot.slug)}">${pilot.sections.map(s=>`<section id="article-${esc(s.id)}"><h2>${esc(s.title)}</h2>${renderPilotSectionHtml(s)}</section>`).join('')}</div>`;
}
export function renderPilotMarkdown(pilot) {
  const cell = v => String(v).replace(/\|/g,'\\|').replace(/\n/g,' ');
  const out = [`# ${pilot.title}`, pilot.description];
  for (const s of pilot.sections) {
    out.push(`## ${s.title}`, ...(s.paragraphs || []));
    if(s.bullets?.length) out.push(s.bullets.map(b=>`- ${b}`).join('\n'));
    if(s.table) out.push(s.table.caption, [s.table.headers, s.table.headers.map(()=> '---'), ...s.table.rows].map(row=>`| ${row.map(cell).join(' | ')} |`).join('\n'));
    if(s.note) out.push(`> ${s.note}`);
    if(s.links?.length) out.push(s.links.map(l=>`- [${l.label}](${safeHref(l.href)})`).join('\n'));
  }
  out.push(`Source : https://maximusscpi.com/articles/${pilot.slug}/`, 'Les SCPI comportent un risque de perte en capital ; revenus et liquidité ne sont pas garantis.');
  return out.join('\n\n')+'\n';
}
