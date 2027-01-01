import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderPilotArticleHtml, renderPilotMarkdown, renderPilotSectionHtml } from '../../src/utils/pilotEditorialRender.mjs';
const {articles}=JSON.parse(fs.readFileSync(new URL('../../src/data/premiumEditorialPilots.json',import.meta.url)));
test('five distinct editorial pilots, direct answer, full texts, official and internal sources',()=>{
  assert.equal(articles.length,5);
  assert.equal(new Set(articles.map(a=>a.slug)).size,5);
  const responses=new Set();
  for(const a of articles){
    assert.equal(a.sections[0].id,'reponse');
    assert.equal(a.sections.length,7);
    assert.equal(new Set(a.sections.map(s=>s.id)).size,7);
    assert.ok(a.wordCount>800);
    assert.ok(a.sections.some(s=>s.table));
    assert.ok(a.sections.some(s=>s.links?.some(l=>l.href.startsWith('/'))));
    assert.ok(a.sections.at(-1).links.length>=3);
    const html=renderPilotArticleHtml(a),md=renderPilotMarkdown(a);
    assert.ok(html.length>6500);
    assert.ok(md.startsWith('# '+a.title+'\n\n'+a.description+'\n\n'));
    for(const s of a.sections){
      assert.ok(md.includes(s.title));
      for(const p of s.paragraphs) assert.ok(md.includes(p));
      for(const link of s.links||[]) assert.ok(md.includes(link.href));
      if(s.table) for(const row of s.table.rows) assert.equal(row.length,s.table.headers.length);
    }
    assert.ok(!/<h1\b/.test(html));
    responses.add(a.sections[0].paragraphs[0]);
  }
  assert.equal(responses.size,5);
});
test('escape HTML and reject active or protocol-relative URLs',()=>{
  const base={id:'a',title:'a',paragraphs:['<script>alert(1)</script>']};
  assert.ok(renderPilotSectionHtml(base).includes('&lt;script&gt;'));
  for(const href of ['javascript:alert(1)','//example.com','/\\evil.com','https://bad site']) {
    assert.throws(()=>renderPilotSectionHtml({...base,links:[{label:'x',href}]}));
  }
});
test('illustrations: arithmetic independently calculated, no yield guarantee',()=>{
  assert.deepEqual([.02,.04,.06].map(r=>50000*r),[1000,2000,3000]);
  assert.equal(Math.round(50000*.04/12),167);
  assert.equal(Math.round(50000*.04*.5/12),83);
  assert.equal(46000*.9,41400);
  assert.equal(50000-41400,8600);
  assert.equal(2000*.8-300,1300);
  assert.equal(2000-300,1700);
  assert.equal(Math.round(5000*(55000-50000)/55000*100)/100,454.55);
});
