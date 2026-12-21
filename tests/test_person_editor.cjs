(async () => {
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs'); const P = __dirname + '/../plugin/assets/js/';
const dom = new JSDOM('<div id="c"></div>', { runScripts: 'outside-only', url: 'https://phafe.com/' });
const w = dom.window; let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  :' : 'FAIL:', m); if (!c) fails++; };
w.eval(fs.readFileSync(P + 'pfg-core.js', 'utf8')); w.eval(fs.readFileSync(P + 'pfg-editor.js', 'utf8'));
const cfg = { feedBaseUrl: 'https://phafe.com/wp-content/pfeeds/', urls: { lookupFeed: 'L/feed', lookupSearch: 'L/search' }, platform: [{ name: 'Phafe.com', address: 'phafe@phafe.com', split: 1, type: 'lnaddress' }, { name: 'musicindex.org', address: 'heycitizen@getalby.com', split: 1, type: 'lnaddress' }, { name: 'Podcastindex.org', address: 'podcastindex@getalby.com', split: 1, type: 'lnaddress' }], defaults: { method: 'lnaddress', suggested: '0.000033333' }, limits: { maxReleases: 200 }, mediums: ['music', 'podcast', 'publisher'], relTokens: ['artist', 'label', 'studio', 'host'] };
function h(tag, attrs, kids) { const el = w.document.createElement(tag); Object.keys(attrs || {}).forEach(k => { const v = attrs[k]; if (v == null || v === false) return; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }); [].concat(kids === undefined ? [] : kids).forEach(c => { if (c == null || c === false) return; el.appendChild(typeof c === 'string' ? w.document.createTextNode(c) : c); }); return el; }
const btn = (l, c, f, e) => h('button', Object.assign({ type: 'button', class: 'pfg-btn ' + (c || ''), onclick: f }, e || {}), l);
const note = (k, c) => h('div', { class: 'pfg-note pfg-note-' + k }, c); const clear = e => { while (e.firstChild) e.removeChild(e.firstChild); };
const tick = () => new Promise(r => setTimeout(r, 400));
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
const set = (sel, v) => { const e = typeof sel === 'string' ? $(sel) : sel; e.value = v; e.dispatchEvent(new w.Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
const click = t => $$('button').find(b => b.textContent === t).click();
const withRel = m => { m.releases = [{ feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/some_songs.xml', medium: 'music', title: 'Some Songs', feedImg: '', rel: ['label'], attrs: {} }]; return m; }; // a new feed needs a release before it can be saved (item 103)
const dl = { xml: null, name: null }; w.Blob = class { constructor(p) { dl.xml = p[0]; } }; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
w.HTMLAnchorElement.prototype.click = function () { dl.name = this.download; };
const D = { DOMParser: require('../build/node_modules/@xmldom/xmldom').DOMParser, XMLSerializer: require('../build/node_modules/@xmldom/xmldom').XMLSerializer };
w.DOMParser = D.DOMParser; w.XMLSerializer = D.XMLSerializer;

// --- person feed (TODO 131, chunk 3), anonymous mode
{
  const pm = w.PFGCore.emptyModel({ defaults: { method: 'lnaddress', suggested: '' } }); pm.kind = 'person';
  pm.title = 'Jane Doe'; pm.description = 'Mixing engineer.'; pm.guid = 'b2f3c4d5-0000-5000-8000-000000000001'; pm.feedUrl = 'https://jane.example/jane.xml';
  pm.links = ['https://bsky.app/profile/jane.example', 'https://en.wikipedia.org/wiki/Jane_Doe']; // links already in a feed are kept
  pm.releases = [{ feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/some_songs.xml', medium: 'music', title: 'Some Songs', feedImg: '', rel: [], attrs: {} }];
  w.PFGEditor.render($('#c'), { cfg: Object.assign({}, cfg, { personFeeds: true, companyRelTokens: ['artist', 'label', 'studio'], personRoles: [{ role: 'producer', group: 'creative direction' }, { role: 'musician', group: 'cast' }] }), model: pm, hosted: null, saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  await tick();
  const tabs = $$('.pfg-ftab').map(b => b.textContent).filter((t, i, a) => a.indexOf(t) === i);
  ok(tabs.join('|') === 'Basics|Credits', 'person editor: screens are Basics, Credits (got ' + tabs.join('|') + ')');
  ok(!$('#pfg-f-links') && /Your name/.test($('#pfg-f-title').parentNode.textContent), 'item 153: the Links screen is hidden; "Your name"');
  ok(/Your role on this release/.test($('#c').textContent) && $$('.pfg-chip').length === 2 && $$('.pfg-badge').length === 1 && /Not checked/.test($$('.pfg-badge')[0].textContent), 'person editor: no role chips; each credit shows a confirmation badge (not checked yet when unsaved)');
  $$('.pfg-chip').find(c => c.textContent === 'producer').click(); await tick();
  ok($$('.pfg-chip').find(c => c.textContent === 'producer').getAttribute('aria-pressed') === 'true', 'person editor: a role chip records the role on the release');
  { const n = $('.pfg-public-note'), after = n && n.nextElementSibling;
    ok(n && n.textContent === 'All details entered will be published publicly.' && after && n.parentNode === $('#c') && [...$('#c').children].indexOf(n) > [...$('#c').children].indexOf($$('.pfg-section').pop()) && !/pfg-note/.test(n.previousElementSibling.className), 'item 151: the public-details note sits after the form, above the warnings, errors and buttons'); }
  { const item = () => $('.pfg-item'), body = () => item().querySelector('.pfg-item-body'), arrow = () => item().querySelector('.pfg-arrow');
    if (body().hidden) arrow().click();
    const set1 = [...body().querySelectorAll('button')].find(b => b.textContent === 'Set');
    ok(set1 && body().lastElementChild.contains(set1), 'item 159: "Set" is at the bottom of the expanded release');
    set1.click(); ok(body().hidden && arrow().getAttribute('aria-expanded') === 'false', 'item 159: "Set" collapses the release');
    arrow().click(); ok(!body().hidden && $$('.pfg-chip').find(c => c.textContent === 'producer').getAttribute('aria-pressed') === 'true', 'item 159: it opens again with the role still chosen'); }
  click('Download XML'); await tick();
  ok(dl.xml && /<podcast:medium>person<\/podcast:medium>/.test(dl.xml) && /<atom:link rel="me" href="https:\/\/bsky\.app\/profile\/jane\.example" \/>/.test(dl.xml) && /<podcast:remoteItem feedGuid="07adf84f[^>]*\/>/.test(dl.xml) && !/ rel="[a-z ]+" \/>\s*\n\s*<podcast:block/.test(dl.xml), 'person editor: the downloaded feed is a person feed with rel="me" links and a credit without roles');
}
// --- company feed with person feeds on: company roles only (roles already chosen stay visible)
{
  clear($('#c'));
  const cm = w.PFGCore.emptyModel({ defaults: { method: 'lnaddress', suggested: '' } });
  cm.title = 'Acme'; cm.description = 'A label.'; cm.releases = [{ feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/some_songs.xml', medium: 'music', title: 'Some Songs', feedImg: '', rel: ['musician'], attrs: {} }];
  w.PFGEditor.render($('#c'), { cfg: Object.assign({}, cfg, { personFeeds: true, relTokens: ['artist', 'label', 'musician', 'producer', 'studio'], companyRelTokens: ['artist', 'label', 'studio'] }), model: cm, hosted: null, saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  await tick();
  const tabs = $$('.pfg-ftab').map(b => b.textContent).filter((t, i, a) => a.indexOf(t) === i);
  ok(tabs.join('|') === 'Basics|Releases', 'company editor: the screens are Basics, Releases');
  const chips = $$('.pfg-chip').map(c => c.textContent);
  ok(chips.includes('label') && chips.includes('studio') && chips.includes('artist') && !chips.includes('producer') && chips.includes('musician'), 'company editor: only company roles are offered, but a role already chosen stays (got ' + chips.join(',') + ')');
}
// --- credit confirmation (TODO 131, chunk 4)
{
  const C = w.PFGCore, ownG = 'b2f3c4d5-0000-5000-8000-000000000001', ownU = 'https://jane.example/jane.xml';
  const wrap = body => '<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Some Songs</title>' + body + '<item><title>T1</title>%ITEM%</item></channel></rss>';
  const linked = wrap('').replace('%ITEM%', '<podcast:person role="Mixing Engineer" group="Audio Post-Production" feedGuid="' + ownG + '">Jane Doe</podcast:person>');
  let i = C.inspectPersonCredit(linked, D, ownG, ownU, 'Jane Doe');
  ok(i.status === 'confirmed' && i.role === 'mixing engineer' && i.group === 'audio post-production', 'credit: a track-level person tag with our feedGuid is confirmed, role and group read');
  i = C.inspectPersonCredit(wrap('<podcast:person feedUrl="' + ownU + '">Jane D.</podcast:person>').replace('%ITEM%', ''), D, ownG, ownU, 'Jane Doe');
  ok(i.status === 'confirmed' && i.role === '', 'credit: an album-level tag matched by feedUrl is confirmed (no role given)');
  i = C.inspectPersonCredit(wrap('<podcast:person role="producer">jane doe</podcast:person>').replace('%ITEM%', ''), D, ownG, ownU, 'Jane Doe');
  ok(i.status === 'name-only' && i.role === 'producer', 'credit: same name without our link is partial');
  i = C.inspectPersonCredit(wrap('<podcast:person>Someone Else</podcast:person>').replace('%ITEM%', ''), D, ownG, ownU, 'Jane Doe');
  ok(i.status === 'missing', 'credit: not credited is missing');
  ok(C.inspectPersonCredit('not xml', D, ownG, ownU, 'Jane').error, 'credit: unreadable feed reports an error');
  const mk = (st, k) => { const e = w.PFGEditor.releaseBadge(h, st, k); return e.textContent; };
  ok(mk('confirmed', 'person') === 'Credit confirmed' && mk('name-only', 'person') === 'Partial' && mk('missing', 'person') === 'Not confirmed' && mk('confirmed', '') === '2-way confirmed', 'credit: person badges are worded for credits, company badges unchanged');
  const res = w.PFGEditor.releaseActions({ h, btn, note }, { guid: ownG, feedUrl: ownU, title: 'Jane Doe', kind: 'person' }, { title: 'Some Songs', rel: [] }, { status: 'confirmed', info: C.inspectPersonCredit(linked, D, ownG, ownU, 'Jane Doe') }, 0, null);
  ok(/credits you as mixing engineer \(audio post-production\)/.test(res.textContent), 'credit: the note shows the release\'s own role and group');
  const sn = C.personCreditSnippet({ guid: ownG, feedUrl: ownU, title: 'Jane & Co', link: 'https://jane.example', image: 'https://jane.example/j.png' }, ['mixing engineer', 'producer'], { 'mixing engineer': 'audio post-production', producer: 'creative direction' });
  ok(sn === '<podcast:person role="mixing engineer" group="audio post-production" href="https://jane.example" img="https://jane.example/j.png" feedGuid="' + ownG + '" feedUrl="' + ownU + '">Jane &amp; Co</podcast:person>\n<podcast:person role="producer" group="creative direction" href="https://jane.example" img="https://jane.example/j.png" feedGuid="' + ownG + '" feedUrl="' + ownU + '">Jane &amp; Co</podcast:person>', 'snippet: one person tag per role, always role and group, with website, picture and feed link');
  const rs = w.PFGEditor.releaseActions({ h, btn, note }, { guid: ownG, feedUrl: ownU, title: 'Jane Doe', kind: 'person', pageUrl: 'https://phafe.com/?pubfeed=jane', groupOf: { producer: 'creative direction' } }, { feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', title: 'Some Songs', rel: [], roles: ['producer'] }, { status: 'missing', info: i }, 0, null);
  ok(/Send details/.test(rs.textContent) && /role="producer" group="creative direction"/.test(rs.textContent) && /Show code/.test(rs.textContent), 'credit: a missing credit offers the text for the release owner');
  const rn = w.PFGEditor.releaseActions({ h, btn, note }, { guid: ownG, feedUrl: ownU, title: 'Jane Doe', kind: 'person' }, { title: 'Some Songs', rel: [], roles: [] }, { status: 'missing', info: i }, 0, null);
  ok(/Choose your role on this release/.test(rn.textContent) && !/Send details/.test(rn.textContent), 'credit: with no role picked it asks you to choose one first');
  const res2 = w.PFGEditor.releaseActions({ h, btn, note }, { guid: ownG, feedUrl: ownU, title: 'Jane Doe', kind: 'person' }, { title: 'Some Songs', rel: [] }, { status: 'missing', info: i }, 0, null);
  ok(/does not credit you yet/.test(res2.textContent) && /Choose your role/.test(res2.textContent), 'credit: with no role picked, no snippet is offered yet');
}
console.log(fails ? fails + ' FAILED' : 'person editor test passed'); process.exit(fails ? 1 : 0);
})();
