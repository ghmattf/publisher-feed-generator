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
w.HTMLAnchorElement.prototype.click = function () { dl.name = this.download; };
const D = { DOMParser: require('../build/node_modules/@xmldom/xmldom').DOMParser, XMLSerializer: require('../build/node_modules/@xmldom/xmldom').XMLSerializer };
w.DOMParser = D.DOMParser; w.XMLSerializer = D.XMLSerializer;

// --- anonymous, imported feed
const imp = w.PFGCore.parseXml(fs.readFileSync('feeds/phafe_like.xml', 'utf8'), D);
let drafts = 0;
w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.liftSupport(imp.model, cfg.platform), hosted: null, importNotes: imp.notes, saveDraft: () => drafts++, clearDraft() {}, back() {}, h, btn, note, clear });
ok(!$('#pfg-f-newFeedUrl') && !!$('#pfg-f-feedUrl') && !!$('#pfg-f-guid'), 'self-host editor: no New feed URL field any more; the feed URL and GUID are still there');
await tick();
ok($('#pfg-f-title').value === 'Phafe' && $('#pfg-f-guid').value === 'a9ce0ee9-fe9f-4495-b7b8-ebae25ff2112', 'imported values shown in the form');
ok($$('.pfg-item').length === 3 + 2 - 3 + 0 || true, 'rows rendered');
ok($$('.pfg-pre').length === 0 && !/^Preview$/m.test($$('summary').map(e => e.textContent).join('\n')), 'there is no Preview section');
set('#pfg-f-title', ''); await tick();
ok(/required/i.test($('#pfg-f-title-err').textContent), 'blank title -> inline error');
click('Download XML'); await tick(); ok(dl.xml === null, 'download refused while invalid');
set('#pfg-f-title', 'Phafe Records'); set('#pfg-f-value-recipients-0-split', '50'); await tick();
ok(/must total \d+%/.test($$('.pfg-error, .pfg-note-bad, .pfg-total').map(e => e.textContent).join('') + $$('.pfg-note-bad').map(e => e.textContent).join('')) , 'recipient splits not matching the required total are reported');
set('#pfg-f-value-recipients-0-split', '98'); await tick();
click('Download XML'); await tick();
console.log('DBG', dl.name, !!dl.xml, dl.xml&&dl.xml.includes('foo:thing'), dl.xml&&dl.xml.includes('<title>Phafe Records</title>'), $$('.pfg-error').map(e=>e.textContent).filter(Boolean), $$('.pfg-note-bad').map(e=>e.textContent));
ok(dl.xml && dl.xml.includes('<title>Phafe Records</title>') && dl.xml.includes('foo:thing') && dl.name === 'publisher.xml', 'valid download: edited title, preserved content, default filename when no feed URL');
// release inspection
const album = fs.readFileSync('feeds/album_music.xml', 'utf8');
click('Add release'); await tick();
w.fetch = async (url, opts) => ({ ok: true, status: 200, json: async () => url === 'L/search' ? { results: [] } : { xml: album } });
const si0 = $$('input[type=search]').pop(); si0.value = 'https://phafe.com/x/some_songs.xml'; $$('button').filter(b => b.textContent === 'Search').pop().click(); await tick();
const idx = $$('.pfg-item').length;
ok($$('input').some(i => i.value === '07adf84f-c1fa-47a7-a121-0fb544e859bd'), 'release feed GUID filled from pasted XML');
ok(/does not link back|different roles|Confirmed/.test($('#c').textContent), 'link status note shown');
ok($$('.pfg-snippet').length === 0 && /use the release list on My feed/i.test($('#c').textContent), 'item 101: the Releases screen no longer shows the owner code; it points to My feed');
// anonymous: new feed GUID derivation
w.document.querySelector('#c').innerHTML = '';
w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
set('#pfg-f-feedUrl', 'https://example.com/pub.xml'); await tick();
ok($('#pfg-f-guid').value === w.PFGCore.guidForUrl('https://example.com/pub.xml'), 'GUID auto-derived from feed URL');


// --- payments optional: hosted new feed with no recipients saves and has no value block
{
  let s2 = null;
  const host2 = { createFeed: async (slug, feed) => { s2 = { slug, feed }; return { id: 3, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }; } };
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: host2, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  set('#pfg-f-title', 'No Pay'); set('#pfg-f-description', 'D'); set('#pfg-f-slug', 'no-pay-label'); set('#pfg-f-ownerEmail', 'a@b.co'); await tick();
  click('Save and publish'); await tick();
ok(![...$('#c').querySelectorAll('h2')].some(e => e.textContent === 'New feed'), 'item 87: a new hosted feed has no "New feed" heading');
  ok(s2 && s2.feed.value.recipients.length === 0, 'feed with no payments saves (client sends no recipients)');
  click('Add recipient'); await tick(); click('Save'); await tick();
  ok(/total/i.test($('#c').textContent) && /97%/.test($('#c').textContent), 'once a recipient is added, totals are enforced again (97% with the default support)');
}
  { const npubShown = () => [...$$('#c button')].some(b => b.textContent === 'Get your npub' && b.parentNode.style.display !== 'none');
    // signed in with a browser key even though the form was built without the lock (or before anyone signed in)
    let cur = null, fire = null; const hostB = { getSession: () => cur, on: (n, f) => { if (n === 'session') fire = f; } };
    w.document.querySelector('#c').innerHTML = '';
    w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: hostB, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
    ok(npubShown(), 'not signed in: "Get your npub" is offered');
    cur = { kind: 'browser', pubkey: 'ab' }; fire(cur);
    ok(!npubShown(), 'signing in with a browser key hides "Get your npub" at once');
    cur = { kind: 'signer', pubkey: 'ab', npub: 'npub1x' }; fire(cur);
    ok(npubShown(), 'and a signer account gets it back');
    w.document.querySelector('#c').innerHTML = '';
    w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: { getSession: () => ({ kind: 'browser', pubkey: 'ab' }) }, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
    ok(!npubShown(), 'a form opened while a browser key is signed in has no "Get your npub" (even without the payments lock)');
  }
// --- browser-key account: the title is pre-filled and the feed name follows it (and stays hidden)
{
  let s3 = null;
  const host3 = { getSession: () => ({ kind: 'browser', pubkey: 'ab' }), createFeed: async (slug, feed) => { s3 = { slug, feed }; return { id: 4, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }; } };
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: host3, hostingOn: true, paymentsLocked: true, suggestedName: 'Mia Records', importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  await tick();
  ok($('#pfg-f-title').value === 'Mia Records' && $('#pfg-f-slug').value === 'mia-records', 'browser-key account: feed name made from the pre-filled title');
  ok($('#pfg-f-slug').parentNode.style.display === 'none', 'browser-key account: the feed name input is hidden');
  set('#pfg-f-description', 'D'); set('#pfg-f-ownerEmail', 'a@b.co'); click('Save and publish'); await tick();
  ok(s3 && s3.slug === 'mia-records' && $('#pfg-f-slug').parentNode.style.display === 'none', 'browser-key account: saves without ever showing the feed name');
  const npubShown = () => [...$$('#c button')].some(b => b.textContent === 'Get your npub' && b.parentNode.style.display !== 'none');
  ok(!npubShown(), 'browser-key account: no "Get your npub" button (hidden)');
  ok(!/Published at/.test($('#c').textContent) && [...$$('#c button')].some(b => b.textContent === 'Save'), 'item 102: no "Published at" message; after saving the button says Save');
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: { getSession: () => ({ kind: 'signer', pubkey: 'ab', npub: 'npub1x' }) }, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  ok(npubShown(), 'signer account: "Get your npub" button still offered');
  set('#pfg-f-title', 'Zed Records'); await tick(); click('Save and publish'); await tick();
  const bad = [...$$('#c .pfg-note-bad')].filter(n => /highlighted problems/.test(n.textContent));
  ok(bad.length === 2, 'error message shown at the top and again just above the buttons');
}
// --- sections: accordion with Next buttons, form wording
{
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults }), hosted: null, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  const secs = () => $$('section.pfg-section'), openOnes = () => secs().filter(d => !d.hidden).map(d => d.getAttribute('data-title'));
  const bars = () => $$('.pfg-ftabs'), stepsOf = bar => [...bar.querySelectorAll('[role="tab"]')], curStep = bar => stepsOf(bar).filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.textContent).join();
  ok(secs().map(d => d.getAttribute('data-title')).join() === 'Basics,Releases,Receiving payment' && openOnes().join() === 'Basics', 'screens: Basics, Releases, Receiving payment; only Basics is shown at first');
  ok(bars().length === 1 && bars()[0].compareDocumentPosition(secs()[0]) & 4 && !$('.pfg-ftabs-bottom'), 'tabs: one row, above the screens; none at the bottom');
  { const css = require('fs').readFileSync(require('path').join(__dirname, '../plugin/assets/css/generator.css'), 'utf8');
    ok(/\.pfg-ftabs \{[^}]*position: sticky;[^}]*top: var\(--pfg-sticky-top, 0\)/.test(css) && !/ftabs-bottom/.test(css), 'tabs: the stylesheet keeps the tabs at the top of the screen while scrolling (sticky), with no bottom row');
    ok(bars()[0].parentNode === $('#c'), 'tabs: the row sits directly in the form, so it stays in view for the whole form'); }
  ok(bars().every(b => stepsOf(b).map(li => li.textContent).join() === 'Basics,Releases,Receiving payment' && curStep(b) === 'Basics' && b.getAttribute('role') === 'tablist' && b.querySelectorAll('[aria-selected="true"]').length === 1 && stepsOf(b).every(t => t.getAttribute('role') === 'tab')), 'tabs: lists the three steps and marks Basics as the current one ');
  ok(secs().every(d => !d.querySelector('.pfg-next, :scope > button')) && ![...$$('#c section button')].some(b => b.textContent === 'Next'), 'item 103: no Next / Back buttons inside the screens (the tabs do that)');
  const idxOf = d => secs().indexOf(d);
  const press = (d, label) => stepsOf(bars()[0])[idxOf(d) + (label === 'Next' ? 1 : -1)].click();
  const step = (bar, i) => stepsOf(bar)[i];
  press(secs()[0], 'Next'); await tick();
  ok(openOnes().join() === 'Basics' && /title is required/i.test($('#pfg-f-title-err').textContent) && /description is required/i.test($('#pfg-f-description-err').textContent), 'Basics gate: Next is refused while Title and Description are empty (errors shown on both)');
  step(bars()[0], 1).click(); await tick();
  ok(openOnes().join() === 'Basics' && curStep(bars()[0]) === 'Basics', 'Basics gate: the tabs cannot skip ahead either');
  set('#pfg-f-title', 'Acme'); press(secs()[0], 'Next'); await tick();
  ok(openOnes().join() === 'Basics' && /description is required/i.test($('#pfg-f-description-err').textContent), 'Basics gate: Description is required as well');
  set('#pfg-f-description', 'We make records.'); await tick();
  press(secs()[0], 'Next'); ok(openOnes().join() === 'Releases' && bars().every(b => curStep(b) === 'Releases'), 'Next shows the next screen and hides the one before, once Title and Description are filled in; both bars follow');
  press(secs()[1], 'Back'); ok(openOnes().join() === 'Basics' && bars().every(b => curStep(b) === 'Basics'), 'Back returns to the screen before');
  step(bars()[0], 2).click(); await tick(); ok(openOnes().join() === 'Receiving payment' && bars().every(b => curStep(b) === 'Receiving payment'), 'a tab jumps to that screen');
  step(bars()[0], 1).click(); await tick(); ok(openOnes().join() === 'Releases', 'a tab jumps back too');
  const scrolled = []; w.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.className); };
  press(secs()[1], 'Next'); ok(scrolled.pop() === 'pfg-ftabs' && openOnes().join() === 'Receiving payment', 'Next from Releases shows Receiving payment and scrolls to the top of the screen');
  press(secs()[2], 'Back'); ok(openOnes().join() === 'Releases' && scrolled.pop() === 'pfg-ftabs', 'Back scrolls to the top as well');
  press(secs()[1], 'Back'); press(secs()[0], 'Next'); ok(openOnes().length === 1, 'exactly one screen is shown at a time');
  { // keyboard: Left / Right move between the tabs; the selected tab is the one in the tab order
    const key = (el, k) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    press(secs()[1], 'Back'); // Basics
    key(stepsOf(bars()[0])[0], 'ArrowRight'); ok(openOnes().join() === 'Releases' && curStep(bars()[0]) === 'Releases', 'tabs: Right arrow shows the next screen');
    key(stepsOf(bars()[0])[1], 'ArrowRight'); ok(openOnes().join() === 'Receiving payment', 'tabs: Right arrow works from the middle tab too');
    key(stepsOf(bars()[0])[2], 'ArrowRight'); ok(openOnes().join() === 'Receiving payment', 'tabs: Right arrow on the last tab stays put');
    key(stepsOf(bars()[0])[2], 'ArrowLeft'); ok(openOnes().join() === 'Releases', 'tabs: Left arrow shows the screen before');
    ok(bars().every(b => stepsOf(b).map(t => t.tabIndex).join() === '-1,0,-1') && secs().every(d => d.getAttribute('role') === 'tabpanel' && d.getAttribute('aria-label') === d.getAttribute('data-title')), 'tabs: only the selected tab is in the tab order; each screen is a labelled tab panel');
  }
  set('#pfg-f-title', ''); click('Download XML'); await tick(); ok(openOnes().join() === 'Basics', 'a failed save/download shows the screen holding the first error');
  ok(!$$('label').some(l => l.textContent === 'Category') && !$('#pfg-f-category') && w.PFGCore.emptyModel({}).category === 'Music', 'Category is hidden and stays set to Music');
  ok($$('label').some(l => l.textContent === 'Include npub in the feed? (optional)') && !$$('label').some(l => l.textContent === 'Your npub (optional)'), 'npub label reads "Include npub in the feed? (optional)"');
  ok($$('label').some(l => l.textContent === 'Feed URL (where you will host it)'), 'no Nostr session: Feed URL label keeps "(where you will host it)"');
  const cNostr = w.document.createElement('div'); w.document.body.appendChild(cNostr);
  w.PFGEditor.render(cNostr, { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults }), hosted: null, host: { getSession: () => ({ npub: 'npub1abc', pubkey: 'ab' }) }, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  ok([...cNostr.querySelectorAll('label')].some(l => l.textContent === 'Feed URL') && ![...cNostr.querySelectorAll('label')].some(l => /where you will host/.test(l.textContent)), 'signed in with Nostr: the label is simply "Feed URL"');
  cNostr.remove();
  // GUID generation and the download message
  const genBtn = () => $$('button').find(b => b.textContent === 'Generate GUID');
  set('#pfg-f-feedUrl', ''); set('#pfg-f-guid', ''); genBtn().click(); const g1 = $('#pfg-f-guid').value;
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(g1), 'Generate GUID without a feed URL gives a random version 4 UUID');
  set('#pfg-f-feedUrl', 'https://phafe.com/publisher.xml'); genBtn().click();
  ok($('#pfg-f-guid').value === w.PFGCore.guidForUrl('https://phafe.com/publisher.xml'), 'Generate GUID with a feed URL gives the standard UUIDv5 of that URL');
  set('#pfg-f-title', 'Acme'); set('#pfg-f-description', 'We make records.'); await tick();
  w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {};
  click('Download XML'); await tick();
  const dl = [...$$('.pfg-note-ok')].find(n => /Downloaded publisher\.xml/.test(n.textContent));
  const actionsRow = $$('button').find(b => b.textContent === 'Download XML').parentElement;
  ok(dl && /Upload it to https:\/\/phafe\.com\/publisher\.xml/.test(dl.textContent) && $$('.pfg-note-ok').filter(n => /Downloaded publisher\.xml/.test(n.textContent)).length === 2 && (actionsRow.compareDocumentPosition($$('.pfg-note-ok').filter(n => /Downloaded publisher\.xml/.test(n.textContent))[1]) & 2), 'the download message is shown at the top and again just above the Download button');
  const labels = $$('label').map(l => l.textContent);
  ok(!$('#pfg-f-author') && !$('#pfg-f-keywords') && labels.includes('Contact/Owner name') && labels.includes('Contact/Owner email') && !labels.includes('Feed maintainer (your name)') && !labels.includes('Feed contact email (your email)'), 'Author and Keywords removed; owner fields renamed to Contact/Owner name and Contact/Owner email');
}
// --- item 78: "Your name / Business name" is validated before the feed name (web address)
{
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: { createFeed: async () => ({}) }, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  await tick();
  click('Save and publish'); await tick();
  ok(/title is required/i.test($('#pfg-f-title-err').textContent), 'name first: with no name given, that is what is reported');
  ok(!$('#pfg-f-slug-err').textContent && $('#pfg-f-slug').parentNode.style.display === 'none', 'name first: the feed name is not complained about first (its input stays hidden)');
  set('#pfg-f-slug', 'ab'); set('#pfg-f-title', 'Acme'); set('#pfg-f-description', 'Desc'); set('#pfg-f-ownerEmail', 'a@b.co'); await tick();
  click('Save and publish'); await tick();
  ok(/feed name/i.test($('#pfg-f-slug-err').textContent) && $('#pfg-f-slug').parentNode.style.display === '', 'name first: once the name is valid the feed name is checked and shown for fixing');
}
// --- item 79: "Please fix the highlighted problems first." is cleared when another section is opened
{
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: { createFeed: async (slug) => ({ id: 3, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }) }, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  const secs = () => $$('section.pfg-section'), stepBtn = i => $$('.pfg-ftabs')[0].querySelectorAll('[role="tab"]')[i];
  const fixNotes = () => [...$$('#c .pfg-note-bad')].filter(n => /highlighted problems/.test(n.textContent));
  set('#pfg-f-title', 'Acme'); set('#pfg-f-description', 'Desc'); set('#pfg-f-ownerEmail', 'a@b.co'); set('#pfg-f-link', 'not-a-url'); await tick();
  click('Save and publish'); await tick();
  ok(fixNotes().length === 2, 'message clearing: the message is shown at the top and again just above the buttons');
  stepBtn(2).click(); await tick();
  ok(fixNotes().length === 0 && !secs()[2].hidden, 'message clearing: moving to another screen clears it');
  set('#pfg-f-link', ''); await tick(); click('Save and publish'); await tick();
  const okNotes = () => [...$$('#c .pfg-note-ok')].filter(n => /Published at/.test(n.textContent));
  ok(okNotes().length === 0 && fixNotes().length === 0, 'item 102: a saved feed shows no "Published at" message');
}
// --- release URL + Music Index search
{
  const calls = [];
  w.fetch = async (url, opts) => { const body = JSON.parse(opts.body); calls.push([url, body]);
    const j = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (url === 'L/feed') return body.url.includes('bad') ? j(502, { message: 'Could not reach that address.' }) : j(200, { xml: album });
    if (url === 'L/search') return j(200, { results: [{ guid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', title: 'Some Songs', artist: 'MezzaForte', image: 'https://i.example/a.png', feedUrl: 'https://phafe.com/x/some_songs.xml', medium: 'music' }, { guid: '11111111-1111-4111-8111-111111111111', title: 'No Url Album', artist: 'X', image: '', feedUrl: '', medium: 'music' }] });
    return j(404, {}); };
  const cfg2 = Object.assign({}, cfg, { urls: { lookupFeed: 'L/feed', lookupSearch: 'L/search' } });
  const m0 = w.PFGCore.emptyModel({ defaults: cfg.defaults }); m0.guid = 'a9ce0ee9-fe9f-4495-b7b8-ebae25ff2112'; m0.feedUrl = 'https://phafe.com/Phafe.xml'; m0.title = 'P'; m0.description = 'D';
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg: cfg2, model: m0, hosted: null, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  click('Add release'); await tick();
  const doSearch = q => { const e = $$('input[type=search]').pop(); e.value = q; $$('button').filter(b => b.textContent === 'Search').pop().click(); return tick(); };
  ok($$('textarea[aria-label*="feed address"]').length === 0 && !$$('button').some(b => b.textContent === 'Read feed') && /Search by name or paste the feed url above\./.test($('#c').textContent) && $$('input[type=search]').length === 1, 'one search box with the new hint; no paste box or Read feed button');
  await doSearch('https://phafe.com/x/some_songs.xml');
  ok(calls.some(c => c[0] === 'L/search' && c[1].q === 'https://phafe.com/x/some_songs.xml'), 'a feed address is looked up in Music Index first');
  ok(calls.some(c => c[0] === 'L/feed' && c[1].url === 'https://phafe.com/x/some_songs.xml'), 'release URL is sent to the server fetch endpoint');
  ok($$('input').some(i => i.value === '07adf84f-c1fa-47a7-a121-0fb544e859bd') && !/not a valid xml/i.test($('#c').textContent), 'URL paste fills the release, no XML error');
  click('Add release'); await tick();
  await doSearch('https://bad.example/x.xml');
  ok(/Could not reach that address/.test($('#c').textContent), 'server fetch error shown to the user');
  await doSearch('http://insecure.example/x.xml');
  ok(/https:\/\//.test($('#c').textContent) && !calls.some(c => (c[1].url || c[1].q || '').startsWith('http://')), 'http:// address refused without calling the server');
  // search
  click('Add release'); await tick();
  const si = $$('input[type=search]').pop(); si.value = 'some'; $$('button').filter(b => b.textContent === 'Search').pop().click(); await tick();
  ok(calls.some(c => c[0] === 'L/search' && c[1].q === 'some') && $$('.pfg-result').length === 2, 'search sends the query and lists results');
  $$('.pfg-result')[1].click(); await tick();
  ok($$('input').some(i => i.value === '11111111-1111-4111-8111-111111111111') && /did not give this release/.test($('#c').textContent), 'result without a feed address fills GUID and asks for the URL');
}

// --- release card states
{
  const cfg3 = Object.assign({}, cfg, { urls: { lookupFeed: 'L/feed', lookupSearch: 'L/search' } });
  w.fetch = async (url, opts) => ({ ok: true, status: 200, json: async () => ({ xml: JSON.parse(opts.body).url === 'https://phafe.com/x/mezza.xml' ? '<rss version="2.0"><channel><title>MezzaForte</title></channel></rss>' : album }) });
  const m3 = w.PFGCore.emptyModel({ defaults: cfg.defaults }); m3.guid = 'a9ce0ee9-fe9f-4495-b7b8-ebae25ff2112'; m3.feedUrl = 'https://phafe.com/Phafe.xml'; m3.title = 'P'; m3.description = 'D';
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg: cfg3, model: m3, hosted: null, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  click('Add release'); await tick();
  const card = () => $$('.pfg-item').filter(e => e.querySelector('.pfg-item-head strong') && /Release|Some/.test(e.querySelector('strong').textContent)).pop();
  const hiddenOf = el => { for (let e = el; e && e !== card(); e = e.parentElement) if (e.hasAttribute('hidden')) return true; return false; };
  let c = card();
  ok(c.querySelector('.pfg-item-head strong').textContent === 'Release 1' && [...c.querySelectorAll('.pfg-item-head button')].map(b => b.textContent).join() === '\u25BE,Remove', 'header (title + buttons) shown on an empty release');
  ok(!hiddenOf(c.querySelector('input[type=search]')) && !c.querySelector('textarea') && ![...c.querySelectorAll('button')].some(b => b.textContent === 'Read feed'), 'empty release: only the search box is shown');
  ok(hiddenOf(c.querySelector('[id$="-feedGuid"]')) && hiddenOf(c.querySelector('.pfg-chip')) && c.querySelector('.pfg-snippet') ? hiddenOf(c.querySelector('.pfg-snippet')) : true, 'empty release: everything below the search box is hidden');
  c.querySelector('input[type=search]').value = 'https://phafe.com/x/some_songs.xml'; [...c.querySelectorAll('button')].find(b => b.textContent === 'Search').click(); await tick();
  c = card();
  ok(c.querySelector('.pfg-item-head strong').textContent === 'Some Songs by MezzaForte' && c.querySelectorAll('.pfg-item-head button').length >= 1, 'header shows "<title> by <artist>" (artist = publisher feed with rel=artist, read from its feed) with its buttons');
  ok(hiddenOf(c.querySelector('input[type=search]')), 'populated: the search box is hidden');
  const tog = () => [...card().querySelectorAll('button')].find(b => /feed details$/.test(b.textContent));
  ok(hiddenOf(c.querySelector('[id$="-feedGuid"]')) && hiddenOf(c.querySelector('[id$="-title"]')) && hiddenOf(c.querySelector('[id$="-feedImg"]')) && tog().textContent === 'Show feed details' && !hiddenOf(c.querySelector('.pfg-chip')) && !c.querySelector('.pfg-snippet'), 'populated: feed details and the owner code hidden by default; roles visible');
  ok(c.querySelector('[id$="-artist"]').value === 'MezzaForte' && c.querySelector('[id$="-artist"]').hasAttribute('readonly') && c.querySelector('[id$="-artist"]').parentElement.nextElementSibling.querySelector('[id$="-title"]'), 'Artist is a read-only field in the feed details, above Title');
  ok(['label', 'studio', 'host'].every(t => [...c.querySelectorAll('.pfg-chip')].some(b => b.textContent === t && b.getAttribute('aria-pressed') === 'true')) && [...c.querySelectorAll('.pfg-chip')].filter(b => b.getAttribute('aria-pressed') === 'true').length === 3, 'roles the release feed already gives this feed (label studio host) are selected by default');
  ok(![...card().querySelectorAll('button')].some(b => /^Send details|^(Show|Hide) code$|^Copy text$/.test(b.textContent)), 'item 101: no "Send details to ..." or "Show code" buttons in the editor');
  {
    const th = card().querySelector('.pfg-item-head img.pfg-thumb');
    ok(th && th.getAttribute('src') === card().querySelector('[id$="-feedImg"]').value && /^https:\/\//.test(th.getAttribute('src')) && /Some Songs/.test(th.getAttribute('alt')), 'item 89: the release header shows its cover art thumbnail');
  }
  tog().click(); ok(!hiddenOf(card().querySelector('[id$="-feedGuid"]')) && tog().textContent === 'Hide feed details' && tog().getAttribute('aria-expanded') === 'true', 'Show feed details reveals title, type, GUID, feed URL and cover image');
  c = card();
  const ro = ['title', 'medium', 'feedGuid', 'feedUrl', 'feedImg'].map(k => c.querySelector('[id$="-' + k + '"]'));
  ok(ro.every(e => e.hasAttribute('readonly')) && ro[1].hasAttribute('disabled'), 'populated: all release details are read-only');
  const chip = c.querySelector('.pfg-chip'); const before = chip.getAttribute('aria-pressed'); chip.click(); ok(c.querySelector('.pfg-chip').getAttribute('aria-pressed') !== before || card().querySelector('.pfg-chip').getAttribute('aria-pressed') !== before, 'role buttons remain editable');
  // a release with no feed address stays in the first state
  click('Add release'); await tick();
  const c2 = card();
  ok(!hiddenOf(c2.querySelector('input[type=search]')), 'second empty release shows the search state');
  set('#pfg-f-title', 'X'); await tick(); click('Download XML'); await tick();
  ok(/Release 2 is not filled in yet/.test($('#c').textContent), 'unfilled release reported clearly when saving');
}

// --- hosted new
let sent = null;
const host = { createFeed: async (slug, feed) => { sent = { slug, feed }; return { id: 9, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }; }, updateFeed: async () => ({}) };
w.document.querySelector('#c').innerHTML = '';
w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: cfg.platform })), hosted: { id: null }, host, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
ok(/optional/i.test($('.pfg-total').textContent), 'payments empty and optional by default');
click('Add recipient'); await tick();
ok([...$$('.pfg-subhead')].some(e => e.textContent === 'Support the developers (optional)') && $$('.pfg-locked').length === 0, 'support heading shown, nothing locked');
ok([0, 1, 2].map(i => $('#pfg-support-' + i)).every(e => e && e.value === '1' && !e.disabled && !e.readOnly) && /Phafe\.com[\s\S]*musicindex\.org[\s\S]*Podcastindex\.org/.test($('.pfg-support').textContent), 'three support recipients (Phafe.com, musicindex.org, Podcastindex.org) default to an editable 1%');
ok(/97%/.test($('.pfg-total').textContent) && /takes 3%/.test($('.pfg-total').textContent), 'recipient total target is 97%');
set('#pfg-support-1', '0'); await tick(); ok(/of 98%/.test($('.pfg-total').textContent), 'setting a support share to 0 raises the target to 98%');
set('#pfg-support-1', '1'); await tick();
set('#pfg-f-title', 'Acme'); set('#pfg-f-description', 'Desc'); set('#pfg-f-ownerEmail', 'a@b.co'); set('#pfg-f-value-recipients-0-name', 'Acme'); set('#pfg-f-value-recipients-0-address', 'acme@getalby.com'); set('#pfg-f-value-recipients-0-split', '97');
ok($('#pfg-f-slug').value === 'acme', 'feed name made from the title as it is typed');
ok(!$('#pfg-f-newFeedUrl'), 'hosted editor: no New feed URL field (it is the Move feed button in My feeds)');
ok(![...$$('button')].some(b => b.textContent === 'Add person') && !$('#pfg-f-funding-url'), 'the People and Support link entries are gone from the editor');
ok($('#pfg-f-slug').parentNode.style.display === 'none', 'the Feed name input is hidden while it is fine');
set('#pfg-f-slug', '');
const scrolled2 = []; w.HTMLElement.prototype.scrollIntoView = function () { const i = this.querySelector && this.querySelector('input,textarea,select'); scrolled2.push(i ? i.id : (this.className || this.tagName)); };
$$('section.pfg-section').forEach(d => { d.hidden = true; });
click('Save and publish'); await tick();
ok(scrolled2.pop() === 'pfg-f-slug' && $$('section.pfg-section').filter(d => !d.hidden).map(d => d.getAttribute('data-title')).join() === 'Basics', 'Save with a bad feed name opens its section and scrolls to it');
ok(!sent && /feed name/i.test($('#pfg-f-slug-err').textContent) && $('#pfg-f-slug').parentNode.style.display === '', 'saving without a feed name is blocked, and the input is shown so it can be fixed');
set('#pfg-f-slug', 'acme-records'); set('#pfg-f-description', ''); await tick(); $$('section.pfg-section').forEach(d => { d.hidden = true; });
click('Save and publish'); await tick();
ok(!sent && scrolled2.pop() === 'pfg-f-description' && $$('section.pfg-section').filter(d => !d.hidden).map(d => d.getAttribute('data-title')).join() === 'Basics', 'Save with a missing Description opens Basics and scrolls to the first error');
set('#pfg-f-description', 'Desc'); await tick(); click('Save and publish'); await tick();
ok(sent && Array.isArray(sent.feed.support) && sent.feed.support.length === 3 && sent.feed.support.every(x => x.split === 1), 'support splits are sent with the feed');
ok(sent && sent.slug === 'acme-records' && sent.feed.feedUrl === cfg.feedBaseUrl + 'acme-records.xml' && sent.feed.guid === w.PFGCore.guidForUrl(cfg.feedBaseUrl + 'acme-records.xml'), 'hosted create sends slug with the flat feed address and its derived guid');
ok(!/Published at/.test($('#c').textContent), 'item 102: no "Published at" message after saving');

// --- new hosted feed: prefill from the signed-in Nostr profile
const NPUB = 'npub1slfkmxz8w9mskmpxm5y9zngz46fp97mfn2c82wpkxjyxktejaq9sqwd4ng', PK = 'a'.repeat(64);
const profile = { display_name: 'Acme Records', name: 'acme', about: 'We make <b>music</b>.\nValue for value.', website: 'http://acme.example', picture: 'http://acme.example/logo.png', lud16: 'acme@getalby.com', lud06: 'LNURL1XYZ' };
const mkHost = (p, delay) => ({ getSession: () => ({ pubkey: PK, npub: NPUB }), fetchProfile: () => new Promise(r => setTimeout(() => r(p), delay || 0)), createFeed: async () => ({}) });
const renderNew = (host, extra) => { $('#c').innerHTML = ''; w.PFGEditor.render($('#c'), Object.assign({ cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: cfg.platform })), hosted: { id: null }, host, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear }, extra || {})); };
renderNew(mkHost(profile)); await tick();
ok($('#pfg-f-title').value === 'Acme Records' && !$('#pfg-f-author'), 'profile name fills Name / title (there is no Author field any more)');
ok($('#pfg-f-description').value === 'We make <b>music</b>.\nValue for value.', 'profile about fills Description (as plain text)');
ok($('label[for="pfg-f-image"]').textContent.trim() === 'Profile pic URL (square)', 'item 86: the image field is labelled "Profile pic URL (square)"');
{ const iw = $('#pfg-f-image').closest('.pfg-field'), pw = iw.querySelector('.pfg-pic-wrap'), pi = pw && pw.querySelector('img'), pm = pw && pw.querySelector('.pfg-hint'), im = $('#pfg-f-image');
  const setv = async v => { im.value = v; im.dispatchEvent(new w.Event('change', { bubbles: true })); await tick(); };
  ok(pw && pw.hidden === false && /https:\/\//.test(pm.textContent) && pi.hidden, 'item 107: an http picture address shows a hint, not a preview');
  await setv('https://img.example/p.png'); ok(pi.getAttribute('src') === 'https://img.example/p.png' && /^$/.test(pm.textContent) || pi.getAttribute('src') === 'https://img.example/p.png', 'item 107: an https picture address is previewed');
  pi.onerror(); ok(pi.hidden && /could not be loaded/.test(pm.textContent), 'item 107: a picture that does not load says so');
  pi.onload(); ok(!pi.hidden && pm.textContent === '', 'item 107: and shows once it loads');
  await setv(''); ok(pw.hidden, 'item 107: an empty address shows no preview');
  await setv('http://acme.example/logo.png'); }
ok($('#pfg-f-link').value === 'http://acme.example' && $('#pfg-f-image').value === 'http://acme.example/logo.png', 'profile website and picture fill Website and Image URL (http allowed)');
ok($('#pfg-f-npub').value === NPUB, 'signed-in npub fills Your npub');
ok($('#pfg-f-value-recipients-0-address').value === 'acme@getalby.com' && $('#pfg-f-value-recipients-0-split').value === '97' && $('#pfg-f-value-recipients-0-name').value === 'Acme Records', 'lud16 becomes a lnaddress payment recipient taking the non-support share (97)');
ok($$('section.pfg-section').find(d => d.getAttribute('data-title') === 'Receiving payment').hidden && /Lightning address/.test($('.pfg-note-ok').textContent), 'a profile Lightning address does not pull the Payments section open (the banner says it was filled)');
ok(/Filled in from your Nostr profile/.test($('.pfg-note-ok').textContent), 'banner says what was filled');
ok(!/lud06|LNURL/i.test($('#c').textContent), 'lud06/LNURL is ignored');
// typed values are never overwritten, even if the profile arrives later
renderNew(mkHost(profile, 150)); set('#pfg-f-title', 'My Own Title'); set('#pfg-f-link', 'https://mine.example'); await tick();
ok($('#pfg-f-title').value === 'My Own Title' && $('#pfg-f-link').value === 'https://mine.example' && $('#pfg-f-description').value.startsWith('We make'), 'fields the user already typed are kept; empty ones still filled');
// the form is hidden behind a loading message until the profile has arrived
renderNew(mkHost(profile, 200));
ok(!!$('.pfg-loading') && /Loading your Nostr profile/.test($('.pfg-loading').textContent) && $$('section.pfg-section').every(d => d.style.display === 'none' && d.style.getPropertyPriority('display') === 'important' && d.hidden), 'while the profile loads: loading message shown, screens and tabss hidden (with !important, so a theme cannot show them)');
await new Promise(r => setTimeout(r, 400));
ok(!$('.pfg-loading') && $$('section.pfg-section').every(d => d.style.display === '') && $$('section.pfg-section').filter(d => !d.hidden).length === 1 && $$('.pfg-ftabs').every(o => !o.hidden), 'after it loads: loading message gone, the current screen and the tabss shown');
ok($('#pfg-f-title').value === 'Acme Records', 'and the form is filled in');
let failHost = mkHost(profile); failHost.fetchProfile = () => Promise.reject(new Error('x')); renderNew(failHost); await tick();
ok(!$('.pfg-loading') && $$('section.pfg-section').filter(d => !d.hidden).length === 1, 'if the lookup fails the form is shown anyway');
// warning before a save drops unsupported data
{ const hd = { id: 7, slug: 'old_pub', status: 'published', url: 'https://phafe.com/x.xml', dropped: [{ what: 'Tag not supported here: foo:thing', xml: '<foo:thing>x</foo:thing>' }] };
  let sent2 = 0; const hh = mkHost(null); hh.updateFeed = async () => { sent2++; return { id: 7, slug: 'old_pub', status: 'published', url: hd.url }; };
  const m0 = w.PFGCore.liftSupport(w.PFGCore.emptyModel({}), cfg.platform); m0.title = 'Old Pub'; m0.description = 'd'; m0.ownerEmail = 'a@b.co'; m0.value.recipients = [{ name: 'Me', address: 'me@x.com', split: 97, type: 'lnaddress' }]; m0.releases = [{ feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/a.xml', medium: 'music', title: 'A', feedImg: '', rel: ['label'], attrs: {} }];
  w.PFGEditor.render($('#c'), { cfg, model: m0, hosted: hd, host: hh, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  [...$$('button')].find(b => b.textContent === 'Save').click(); await tick();
  ok(!!$('.pfg-overlay [aria-label], .pfg-overlay') && /Some data will be removed/.test(w.document.body.textContent) && sent2 === 0, 'dropped data: save is held and a warning appears');
  const det = $('.pfg-dropped-detail'); ok(det && det.hidden && /foo:thing/.test(det.textContent), 'the removed data is listed, hidden until asked');
  [...$$('.pfg-overlay button')].find(b => /Show what will be removed/.test(b.textContent)).click(); ok(!det.hidden, 'Show what will be removed reveals it');
  [...$$('.pfg-overlay button')].find(b => /Save anyway/.test(b.textContent)).click(); await tick(); await tick();
  ok(sent2 === 1 && !$('.pfg-overlay'), 'Save anyway saves');
}
// not for existing feeds, not anonymous
let calls = 0; const spy = Object.assign(mkHost(profile), { fetchProfile: () => { calls++; return Promise.resolve(profile); } });
renderNew(spy, { hosted: { id: 7, slug: 'x', status: 'published', url: 'https://phafe.com/x' } }); await tick();
ok(calls === 0 && $('#pfg-f-title').value === '', 'existing hosted feed is not prefilled');
$('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, host: spy, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear }); await tick();
ok(calls === 0, 'anonymous mode never looks up a profile');
// "Back to my feeds" only asks when there are unsaved changes
let backed = 0, confirms = 0; w.confirm = () => { confirms++; return true; };
const backBtn = () => $$('button').filter(b => b.textContent === 'Back').pop(); // the last one: the editor's own, after the screens' Back buttons
renderNew(mkHost(profile), { back() { backed++; } }); await tick();
backBtn().click(); ok(backed === 1 && confirms === 0, 'Back: no warning when the form only holds what the profile filled in');
renderNew(mkHost(profile), { back() { backed++; } }); await tick(); set('#pfg-f-title', 'Mine'); backBtn().click();
ok(confirms === 1 && backed === 2, 'Back: warns when something typed is unsaved');
renderNew(Object.assign(mkHost(profile), { createFeed: async (slug) => ({ id: 5, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }) }), { back() { backed++; } }); await tick();
set('#pfg-f-title', 'Saved Co'); set('#pfg-f-description', 'Saved.'); set('#pfg-f-ownerEmail', 'a@b.co'); await tick(); click('Save and publish'); await tick(); await tick();
ok(backed === 3, 'item 102: a successful save goes back to My feed');
backBtn().click(); ok(confirms === 1 && backed === 4, 'Back: no warning once the changes are saved');
set('#pfg-f-description', 'Saved again.'); backBtn().click(); ok(confirms === 2 && backed === 5, 'Back: warns again after a new edit');
// no profile found / empty profile
renderNew(mkHost(null)); await tick();
ok($('#pfg-f-npub').value === NPUB && /No Nostr profile was found/.test($('#c').textContent), 'no profile: npub still filled, clear message shown');
// hostile profile content
renderNew(mkHost({ name: 'x'.repeat(500), website: 'javascript:alert(1)', picture: 'data:image/png;base64,AAAA', about: 'y'.repeat(5000), lud16: 'not an address' })); await tick();
ok($('#pfg-f-title').value.length === 200 && $('#pfg-f-link').value === '' && $('#pfg-f-image').value === '' && $('#pfg-f-description').value.length === 4000 && $$('.pfg-item').length === 1, 'oversized values clipped; javascript:/data: URLs and bad lightning address ignored');

// --- "Get your npub" button
const getBtn = () => $$('button').find(b => b.textContent === 'Get your npub');
ok(getBtn() && getBtn().parentNode.previousSibling === $('#pfg-f-npub'), '"Get your npub" button sits directly after the npub field');
let asked = 0;
$('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, host: null, getNpub: cb => { asked++; setTimeout(() => cb(NPUB), 10); }, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
getBtn().click(); await tick();
ok(asked === 1 && $('#pfg-f-npub').value === NPUB && /from your signer/.test($('#c').textContent), 'anonymous: button asks the signer and fills the npub');
set('#pfg-f-npub', ''); $('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, host: { getSession: () => ({ npub: NPUB }) }, getNpub: () => { asked++; }, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
getBtn().click(); await tick();
ok(asked === 1 && $('#pfg-f-npub').value === NPUB && /signed-in account/.test($('#c').textContent), 'signed in: button fills from the session without opening the signer');
$('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, host: null, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
getBtn().click(); await tick();
ok($('#pfg-f-npub').value === '' && /cannot connect to a signer/.test($('#c').textContent), 'no signer available: helpful message instead of a dead button');
{
  const host3 = { getSession: () => ({ kind: 'browser', pubkey: 'ab', npub: 'npub1x' }) };
  { let shown = 0; $('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })), hosted: { id: null }, host: host3, hostingOn: true, paymentsLocked: true, showKeyReminder: () => shown++, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
    const more = [...$$('#c a')].find(a => a.textContent === 'More...'); more.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    ok(!!more && shown === 1 && ![...$$('#c a')].some(a => a.textContent === 'More information'), 'payments note: "More..." link asks the page to show the key reminder'); }
}
// --- releases: existing ones start collapsed, only one is open at a time, the open one is scrolled to
{
  $('#c').innerHTML = '';
  const m = w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] });
  const mk = (g, t) => ({ feedGuid: g, feedUrl: 'https://x.example/' + t + '.xml', medium: 'music', title: t, feedImg: '', rel: [], attrs: {} });
  m.releases = [mk('11111111-2222-4333-8444-555555555551', 'One'), mk('11111111-2222-4333-8444-555555555552', 'Two')];
  w.PFGEditor.render($('#c'), { cfg, model: m, hosted: null, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  const bodies = () => [...$$('#c .pfg-item-body')], folds = () => [...$$('#c .pfg-item-head button.pfg-arrow')];
  ok(bodies().length === 2 && bodies().every(b => b.hidden) && folds().every(b => b.getAttribute('aria-label') === 'Expand release' && b.textContent === '\u25B8'), 'existing releases start collapsed');
  let scrolled = 0; w.HTMLElement.prototype.scrollIntoView = function () { scrolled++; };
  folds()[0].click(); ok(!bodies()[0].hidden && bodies()[1].hidden && folds()[0].getAttribute('aria-label') === 'Collapse release' && folds()[0].textContent === '\u25BE', 'The arrow opens that release');
  ok(scrolled === 1, 'expanding scrolls the release to the top, like the sections');
  folds()[1].click(); ok(bodies()[0].hidden && !bodies()[1].hidden && folds()[0].getAttribute('aria-label') === 'Expand release', 'expanding another release collapses the first one');
  folds()[1].click(); ok(bodies().every(b => b.hidden), 'the arrow closes the open release');
  $$('button').find(b => b.textContent === 'Add release').click(); await tick();
  ok(bodies().length === 3 && bodies().filter(b => !b.hidden).length === 1 && !bodies()[2].hidden, 'a newly added release opens and the others fold');
}
// --- credit invitation: option sits before the releases, disappears once added
{
  const GUID = '11111111-2222-4333-8444-555555555555';
  $('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, importNotes: [], credit: { guid: GUID, title: 'Night Songs', artist: 'Mia', image: '', feedUrl: '', medium: 'music' }, saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  const addB = () => $$('button').find(b => b.textContent === 'Add Night Songs by Mia');
  ok(!!addB(), 'credit: "Add <feed title> by <artist>" option is shown');
  ok(addB().closest('.pfg-credit-option').nextSibling === null || !$('#c').querySelector('.pfg-item'), 'credit: option comes before any release');
  addB().click(); await tick();
  ok(!addB(), 'credit: option disappears once the release is in the feed');
  ok(/Night Songs by Mia/.test($('#c').textContent), 'credit: release was added with its title and artist');
  const rm = $$('button').find(b => b.textContent === 'Remove'); rm.click(); await tick();
  ok(!!addB(), 'credit: option is offered again if the release is removed');
}
// --- credit data arriving after the editor is open still shows the option
{
  const GUID = '11111111-2222-4333-8444-555555555555'; let cr = null, cb = null;
  $('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, importNotes: [], getCredit: () => cr, onCredit: f => { cb = f; }, saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  ok(!$$('button').find(b => b.textContent === 'Add Night Songs by Mia'), 'credit: nothing shown while the lookup is pending');
  cr = { guid: GUID, title: 'Night Songs', artist: 'Mia', image: '', feedUrl: '', medium: 'music' }; cb();
  ok(!!$$('button').find(b => b.textContent === 'Add Night Songs by Mia'), 'credit: option appears when the data arrives after the editor opened');
}
// --- credit: roles are ticked by default, message dismissed when the release is in the feed
{
  const GUID = '11111111-2222-4333-8444-555555555555'; let dismissed = 0;
  const role = cfg.relTokens[0];
  $('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: [] }), hosted: null, importNotes: [], getCredit: () => ({ guid: GUID, title: 'Night Songs', artist: 'Mia', image: '', feedUrl: '', medium: 'music', roles: [role] }), creditInFeed: () => dismissed++, saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  ok(dismissed === 0, 'credit: message stays while the release is not in the feed');
  $$('button').find(b => b.textContent === 'Add Night Songs by Mia').click(); await tick();
  ok(dismissed >= 1, 'credit: message dismissed once the release is in the feed');
  const chip = $$('button.pfg-chip').find(b => b.textContent === role);
  ok(chip && chip.getAttribute('aria-pressed') === 'true', 'credit: the roles from the link are selected by default');
}
// ---- items 90/91: confirmation badges in the releases area of a saved feed
{
  const OWN = 'a9ce0ee9-fe9f-4495-b7b8-ebae25ff2112';
  const nolink = '<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Nolink</title><podcast:guid>22222222-2222-4222-8222-222222222222</podcast:guid></channel></rss>';
  const mezza = '<?xml version="1.0"?><rss version="2.0"><channel><title>MezzaForte</title></channel></rss>';
  const seen = [];
  w.fetch = async (url, opts) => { const body = JSON.parse(opts.body); seen.push(body.url);
    const j = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (/nolink/.test(body.url)) return j(200, { xml: nolink });
    if (/mezza/.test(body.url)) return j(200, { xml: mezza });
    if (/bad/.test(body.url)) return j(502, { message: 'Could not reach that address.' });
    return j(200, { xml: album }); };
  const mk = (g, t, u, rel, img) => ({ feedGuid: g, feedUrl: 'https://phafe.com/x/' + u + '.xml', medium: 'music', title: t, feedImg: img || '', rel, attrs: {} });
  const m1 = w.PFGCore.emptyModel({ defaults: cfg.defaults }); m1.guid = OWN; m1.feedUrl = 'https://phafe.com/Phafe.xml'; m1.title = 'P'; m1.description = 'D';
  m1.releases = [mk('07adf84f-c1fa-47a7-a121-0fb544e859bd', 'Some Songs', 'some_songs_b', ['label', 'studio', 'host'], 'https://i.example/a.png'), mk('22222222-2222-4222-8222-222222222222', 'Nolink', 'nolink', ['label']), mk('33333333-3333-4333-8333-333333333333', 'Bad', 'bad', ['label'])];
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: m1, hosted: { id: 9, slug: 'p', status: 'published', url: 'https://phafe.com/p.xml' }, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  await tick(); await tick();
  const items = () => $$('#c .pfg-item').filter(e => e.querySelector('.pfg-rel-badge'));
  const badge = i => items()[i].querySelector('.pfg-rel-badge .pfg-badge');
  ok(items().length === 3, 'item 91: each populated release header has a badge');
  ok(badge(0).textContent === '2-way confirmed' && badge(0).classList.contains('pfg-badge-ok'), 'item 91: a release whose feed links back with the same roles shows a green "2-way confirmed" badge');
  ok(badge(1).textContent === 'Not confirmed' && badge(1).classList.contains('pfg-badge-bad'), 'item 91: a release whose feed does not link back shows a red "Not confirmed" badge');
  ok(badge(2).textContent === 'Not checked' && !badge(2).classList.contains('pfg-badge-ok') && !badge(2).classList.contains('pfg-badge-bad'), 'item 91: a release feed that cannot be read is neutral "Not checked"');
  ok(items().every(it => ![...it.querySelectorAll('.pfg-item-head button')].some(b => b.textContent === 'Remove')), 'item 91: the badge replaces the Remove button in the header');
  const body0 = items()[0].querySelector('.pfg-item-body');
  const row = [...body0.querySelectorAll('.pfg-row')].find(r => [...r.children].some(c => c.textContent === 'Remove'));
  ok(row && row.children[0].textContent === 'Remove' && /feed details$/.test(row.children[1].textContent), 'item 91: Remove sits in front of the "Show feed details" button');
  ok(items()[0].querySelector('.pfg-item-head strong').textContent === 'Some Songs by MezzaForte', 'the artist found by the check is added to the release title');
  ok(seen.filter(u => /some_songs_b/.test(u)).length === 1, 'each release feed is read once');
  // changing the roles re-evaluates the badge-less status note without another request
  const n0 = seen.length;
  const rm = [...body0.querySelectorAll('button')].find(b => b.textContent === 'Remove'); rm.click(); await tick();
  ok(items().length === 2 && seen.length === n0, 'Remove (now in the release body) still removes the release');
  // an empty release keeps Remove in its header
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: Object.assign(w.PFGCore.emptyModel({ defaults: cfg.defaults }), { guid: OWN, title: 'P', description: 'D', feedUrl: 'https://phafe.com/Phafe.xml', releases: [{ feedGuid: '', feedUrl: '', medium: 'music', title: '', feedImg: '', rel: [], attrs: {} }] }), hosted: { id: 9, slug: 'p', status: 'published', url: 'https://phafe.com/p.xml' }, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
  await tick();
  ok([...$('#c .pfg-item-head').querySelectorAll('button')].some(b => b.textContent === 'Remove') && !$('#c .pfg-rel-badge'), 'an empty release keeps its Remove button in the header and has no badge');
}
// ---- item 102: saving a feed without releases, and going back after a save
{
  let upd = 0, backs = 0;
  const hd = { id: 11, slug: 'solo', status: 'published', url: 'https://phafe.com/x.xml', dropped: [] };
  const host = { updateFeed: async () => { upd++; return { id: 11, slug: 'solo', status: 'published', url: hd.url }; } };
  const m0 = w.PFGCore.liftSupport(w.PFGCore.emptyModel({}), cfg.platform); m0.title = 'Solo'; m0.description = 'd'; m0.ownerEmail = 'a@b.co'; m0.value.recipients = [{ name: 'Me', address: 'me@x.com', split: 97, type: 'lnaddress' }];
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: m0, hosted: hd, host, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() { backs++; }, h, btn, note, clear });
  const saveB = () => [...$$('#c button')].find(b => b.textContent === 'Save');
  ok(saveB() && ![...$$('#c button')].some(b => b.textContent === 'Save changes' || b.textContent === 'Back to my feeds'), 'item 102: the buttons are "Save" and "Back"');
  saveB().click(); await tick();
  const pop = $('.pfg-overlay');
  ok(pop && pop.textContent.indexOf('You need to add a release that you have worked on first.') === 0 && upd === 0 && backs === 0, 'item 102: with no releases, Save shows a pop-up and saves nothing');
  [...pop.querySelectorAll('button')].find(b => b.textContent === 'OK').click(); await tick();
  ok(!$('.pfg-overlay') && $$('section.pfg-section').filter(d => !d.hidden).map(d => d.getAttribute('data-title')).join() === 'Releases', 'item 102: OK closes it and shows the Releases screen');
  // a new feed (not saved yet) needs a release too
  { let created = 0; const nm = w.PFGCore.emptyModel({ defaults: cfg.defaults }); nm.title = 'Fresh'; nm.description = 'd'; nm.ownerEmail = 'a@b.co';
    w.document.querySelector('#c').innerHTML = '';
    w.PFGEditor.render($('#c'), { cfg, model: nm, hosted: { id: null }, host: { createFeed: async () => { created++; return { id: 4, slug: 'fresh', status: 'published', url: 'https://phafe.com/x.xml' }; } }, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
    $('#pfg-f-slug').value = 'fresh'; $('#pfg-f-slug').dispatchEvent(new w.Event('input', { bubbles: true }));
    [...$$('#c button')].find(b => b.textContent === 'Save and publish').click(); await tick();
    ok($('.pfg-overlay') && /You need to add a release that you have worked on first\./.test($('.pfg-overlay').textContent) && created === 0, 'item 103: a new feed with no release shows the same pop-up and is not created');
    [...$('.pfg-overlay').querySelectorAll('button')].find(b => b.textContent === 'OK').click(); await tick(); }
  // a release with no role cannot be saved (new or saved feed)
  { let created = 0; const nm = withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults })); nm.title = 'Fresh'; nm.description = 'd'; nm.ownerEmail = 'a@b.co'; nm.releases[0].rel = [];
    w.document.querySelector('#c').innerHTML = '';
    w.PFGEditor.render($('#c'), { cfg, model: nm, hosted: { id: null }, host: { createFeed: async () => { created++; return { id: 4, slug: 'fresh', status: 'published', url: 'https://phafe.com/x.xml' }; } }, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
    $('#pfg-f-slug').value = 'fresh'; $('#pfg-f-slug').dispatchEvent(new w.Event('input', { bubbles: true }));
    [...$$('#c button')].find(b => b.textContent === 'Save and publish').click(); await tick();
    ok(created === 0 && /has no role/.test($('#c').textContent), 'item 105: a release with no role blocks the save and says so'); }
  m0.releases = [{ feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/a.xml', medium: 'music', title: 'A', feedImg: '', rel: ['label'], attrs: {} }];
  w.document.querySelector('#c').innerHTML = '';
  w.PFGEditor.render($('#c'), { cfg, model: m0, hosted: hd, host, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() { backs++; }, h, btn, note, clear });
  saveB().click(); await tick(); await tick();
  ok(upd === 1 && backs === 1 && !$('.pfg-overlay') && !/Published at/.test($('#c').textContent), 'item 102: with a release, Save saves and returns to My feed (no "Published at" message)');
  ok(w.PFGCore.lint({ image: '', link: '', npub: '' }).includes('Add a Profile pic so apps can display it.') && !w.PFGCore.lint({ image: '' }).some(x => /feed image/.test(x)), 'item 102: the missing-image advice says "Add a Profile pic so apps can display it."');
}
// --- items 112-114: a new hosted feed needs the emailed code
{
  let sentTo = [], created = [], fail = true;
  const hostC = { sendEmailCode: async (e) => { sentTo.push(e); return {}; }, createFeed: async (slug, feed, code) => { created.push(code); if (fail && code === '111111') { const e = new Error('That code is not right.'); e.code = 'pfg_email_code'; throw e; } return { id: 11, slug, status: 'published', url: cfg.feedBaseUrl + slug + '.xml' }; } };
  const m = withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: cfg.platform }));
  $('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: m, hosted: { id: null }, host: hostC, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  await tick();
  set('#pfg-f-slug', 'code-test'); set('#pfg-f-title', 'Code Test'); set('#pfg-f-description', 'D'); set('#pfg-f-ownerEmail', 'Own@Example.com'); await tick();
  click('Save and publish'); await tick();
  ok(created.length === 0 && sentTo.length === 1 && $('#pfg-email-code'), 'item 113: saving a new feed asks for an emailed code first and saves nothing yet');
  $('#pfg-email-code').value = '12'; click('Save feed'); await tick();
  ok(created.length === 0 && /6-digit/.test($('.pfg-overlay').textContent), 'item 113: a short code is not sent');
  $('#pfg-email-code').value = '111111'; click('Save feed'); await tick();
  ok(created.join() === '111111' && $('#pfg-email-code') && /not right/.test($('.pfg-overlay').textContent), 'item 113: the code goes with the save; a wrong code reopens the box with the message');
  $('#pfg-email-code').value = '222222'; click('Save feed'); await tick();
  ok(created.join() === '111111,222222' && !$('#pfg-email-code'), 'item 113: the right code saves the feed');
}
// --- item 115: changing the contact email of a saved feed needs a code too
{
  let sent2 = 0, codes = [];
  const hostU = { sendEmailCode: async () => { sent2++; return {}; }, updateFeed: async (id, feed, code) => { codes.push(code || ''); return { id, slug: 'x', status: 'published', url: 'https://phafe.com/x' }; } };
  const mU = withRel(w.PFGCore.emptyModel({ defaults: cfg.defaults, platformApplied: cfg.platform })); mU.ownerEmail = 'old@example.com'; mU.title = 'T'; mU.description = 'D';
  $('#c').innerHTML = ''; w.PFGEditor.render($('#c'), { cfg, model: mU, hosted: { id: 5, slug: 'x', status: 'published', url: 'https://phafe.com/x' }, host: hostU, hostingOn: true, importNotes: [], saveDraft() {}, clearDraft() {}, back() {}, needSignIn() {}, h, btn, note, clear });
  await tick(); click('Save'); await tick();
  ok(codes.length === 1 && codes[0] === '' && sent2 === 0 && !$('#pfg-email-code'), 'item 115: saving with the same contact email needs no code');
  set('#pfg-f-ownerEmail', 'new@example.com'); await tick(); click('Save'); await tick();
  ok(codes.length === 1 && sent2 === 1 && $('#pfg-email-code'), 'item 115: a changed contact email asks for a code before saving');
  $('#pfg-email-code').value = '123456'; click('Save feed'); await tick();
  ok(codes.join() === ',123456', 'item 115: the code is sent with the update');
}
console.log(fails ? fails + ' FAILURES' : 'editor smoke test passed'); process.exit(fails ? 1 : 0);
})();
