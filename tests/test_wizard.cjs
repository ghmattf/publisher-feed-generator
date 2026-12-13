(async () => {
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs'); const P = __dirname + '/../plugin/assets/js/';
const dom = new JSDOM('<div id="c"></div>', { runScripts: 'outside-only', url: 'https://phafe.com/' });
const w = dom.window; let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  :' : 'FAIL:', m); if (!c) fails++; };
w.eval(fs.readFileSync(P + 'pfg-core.js', 'utf8')); w.eval(fs.readFileSync(P + 'pfg-editor.js', 'utf8'));
const cfg = { feedBaseUrl: 'https://phafe.com/wp-content/pubfeeds/', urls: { lookupFeed: 'L/feed', lookupSearch: 'L/search' }, platform: [{ name: 'Phafe.com', address: 'phafe@phafe.com', split: 1, type: 'lnaddress' }, { name: 'musicindex.org', address: 'heycitizen@getalby.com', split: 1, type: 'lnaddress' }, { name: 'Podcastindex.org', address: 'podcastindex@getalby.com', split: 1, type: 'lnaddress' }], defaults: { method: 'lnaddress', suggested: '0.000033333' }, limits: { maxReleases: 200 }, mediums: ['music', 'podcast', 'publisher'], relTokens: ['artist', 'label', 'studio', 'host'] };
function h(tag, attrs, kids) { const el = w.document.createElement(tag); Object.keys(attrs || {}).forEach(k => { const v = attrs[k]; if (v == null || v === false) return; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }); [].concat(kids === undefined ? [] : kids).forEach(c => { if (c == null || c === false) return; el.appendChild(typeof c === 'string' ? w.document.createTextNode(c) : c); }); return el; }
const btn = (l, c, f, e) => h('button', Object.assign({ type: 'button', class: 'pfg-btn ' + (c || ''), onclick: f }, e || {}), l);
const note = (k, c) => h('div', { class: 'pfg-note pfg-note-' + k }, c); const clear = e => { while (e.firstChild) e.removeChild(e.firstChild); };
const tick = () => new Promise(r => setTimeout(r, 400));
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
const set = (sel, v) => { const e = typeof sel === 'string' ? $(sel) : sel; e.value = v; e.dispatchEvent(new w.Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
const click = t => $$('button').find(b => b.textContent === t).click();
const withRel = m => { m.releases = [{ feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/some_songs.xml', medium: 'music', title: 'Some Songs', feedImg: '', rel: ['label'], attrs: {} }]; return m; }; // a new feed needs a release before it can be saved (item 103)
const dl = { xml: null, name: null }; w.Blob = class { constructor(p) { dl.xml = p[0]; } }; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
// --- new feed is a wizard (TODO 141)
const vis = t => $$('#c button').filter(b => b.textContent === t && !b.hidden);
const tabNow = () => $$('.pfg-ftab').find(b => b.getAttribute('aria-selected') === 'true').textContent;
let saved = null;
const host = { getSession: () => ({ kind: 'extension', pubkey: 'ab' }), createFeed: async (slug, feed) => { saved = { slug, feed }; return { id: 4, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }; } };
{
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  await tick();
  const tabs = $$('.pfg-ftab').map(b => b.textContent).filter((t, i, a) => a.indexOf(t) === i);
  ok(tabNow() === 'Basics' && vis('Next').length === 1 && vis('Previous').length === 0 && vis('Save and publish').length === 0, 'wizard: the first tab has Next only (no Previous, no Save and publish)');
  click('Next'); await tick();
  ok(tabNow() === 'Basics' && /title|description/i.test($('#c').textContent), 'wizard: Next is blocked on Basics until title and description are filled in');
  set('#pfg-f-title', 'Zed Records'); set('#pfg-f-description', 'D'); set('#pfg-f-ownerEmail', 'a@b.co'); await tick();
  const seen = [];
  for (let i = 0; i < tabs.length - 1; i++) { click('Next'); await tick(); seen.push(tabNow()); }
  ok(seen.join('|') === tabs.slice(1).join('|'), 'wizard: Next steps through every tab in order (' + seen.join(' > ') + ')');
  ok(tabNow() === tabs[tabs.length - 1] && vis('Next').length === 0 && vis('Previous').length === 1 && vis('Save and publish').length === 1, 'wizard: the last tab shows Previous and Save and publish, no Next');
  click('Previous'); await tick();
  ok(tabNow() === tabs[tabs.length - 2] && vis('Next').length === 1 && vis('Save and publish').length === 0, 'wizard: Previous goes back and Save and publish disappears again');
  $$('.pfg-ftab')[0].click(); await tick();
  ok(tabNow() === 'Basics' && vis('Previous').length === 0, 'wizard: the tabs still work and the buttons follow them');
}
// a saved feed keeps its tabs and one Save button
{
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: 4 }, host, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  await tick();
  ok(vis('Save').length === 1 && vis('Next').length === 0 && vis('Previous').length === 0, 'wizard: a saved feed has just Save, no Next or Previous');
}
console.log(fails ? fails + ' FAILED' : 'wizard test passed'); process.exit(fails ? 1 : 0);
})();
