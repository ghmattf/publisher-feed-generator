(async()=>{
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs');
const P = __dirname + '/../plugin/assets/js/';
const cfg = { keepMovedDays: 28, siteName: 'Phafe', moreInfoUrl: 'https://phafe.com/nostr-sign-in', hostingAvailable: true, personFeeds: true, hostingNeedsGmp: false, requireApproval: false, relTokens: ['producer', 'engineer', 'mixer'], urls: { lookupSearch: 'L/search', nonce: 'n', login: 'l', logout: 'o', me: 'm', feeds: 'f', feedTemplate: 'f/0' }, relays: ['wss://x'], platform: [{ name: 'PI', address: 'a@b.co', split: 1, type: 'lnaddress' }], applyPlatformToExports: false, defaults: { method: 'lnaddress', suggested: '0.000033333' }, limits: { maxFeeds: 3, maxReleases: 200 } };
const dom = new JSDOM(`<div id="pfg-app"></div><script type="application/json" id="pfg-config">${JSON.stringify(cfg)}</script>`, { runScripts: 'outside-only', url: 'https://phafe.com/page/' });
const w = dom.window;
w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {};
let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  :' : 'FAIL:', m); if (!c) fails++; };
// fake nostr + hosting
w.PFGNostr = {};
let forgot = 0, extPresent = false, extUsed = 0, sess = null, listed = [{ id: 7, slug: 'acme', title: 'Acme', status: 'published', url: 'https://phafe.com/acme.xml', guid: 'g' }];
w.PFGHosting = { init: () => true, upgraded: 0, upgradeAccount: async (p) => { await p; w.PFGHosting.upgraded++; sess = { npub: 'npub1abcdefghijklmnopqrstuvwxyz', csrf: 'c', feeds: [], kind: 'signer' }; return sess; }, moves: [], moveFeed: async (id, u) => { w.PFGHosting.moves.push([id, u]); }, hasBrowserKey: () => w.__bk === true, forgetBrowserKey: () => { w.__bk = false; }, browserKeyName: () => "", browserKeyNeedsOldPassphrase: () => w.__bkOld === true, setUnlockUi: fn => { w.__unlockUi = fn; }, unlockBrowserKey: async p => { w.__usedPass = p; return 'a'.repeat(64); }, createBrowserAccount: async (n, p) => { w.__made = true; w.__madePass = p; return {}; }, connectBrowserKey: async p => { w.__usedPass = p; return {}; }, on() {}, getSession: () => sess, resume: async () => null, logout: async () => { sess = null; },
  listFeeds: async () => listed, connectBunker: async () => 'pk', hasExtension: () => extPresent, connectExtension: async () => { extUsed++; return 'pk'; }, npubOf: pk => 'npub1for' + pk, forgetSigner: () => { forgot++; }, login: async () => { sess = { npub: 'npub1abcdefghijklmnopqrstuvwxyz', csrf: 'c', feeds: [] }; return sess; },
  startNostrConnect: () => ({ uri: 'nostrconnect://x', qr: '<svg></svg>', done: new Promise(() => {}), cancel() {} }) };
w.eval(fs.readFileSync(P + 'pfg-core.js', 'utf8'));
let opened = null;
w.PFGEditor = { render: (el, ctx) => { opened = ctx; el.textContent = 'EDITOR'; } };
w.eval(fs.readFileSync(P + 'pfg-app.js', 'utf8'));
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
const click = t => $$('button').find(b => b.textContent === t).click();
const tick = () => new Promise(r => setTimeout(r, 20));

listed = [];
click('Get started'); click('Paste bunker link'); $('#pfg-bunker').value = 'bunker://abc'; click('Connect'); await tick(); await tick();
ok(!opened && /Who is this feed for\?/.test(w.document.body.textContent) && $$('button').some(b => b.textContent === 'An individual') && $$('button').some(b => b.textContent === 'An artist, band, label, studio or other company'), 'person feeds on: signing in with no feeds asks who the feed is for before opening any editor');
click('An individual'); await tick();
ok(opened && opened.hosted && opened.hosted.id === null && opened.model.kind === 'person', 'choosing "An individual" opens the editor with a person feed');
opened.back(); await tick(); await tick(); opened = null;
if (!/Who is this feed for\?/.test(w.document.body.textContent)) { click('New feed'); }
click('An artist, band, label, studio or other company');
ok(opened && opened.hosted && opened.hosted.id === null && opened.model.kind === 'publisher', 'choosing the company option opens the usual hosted editor with a publisher feed');
opened.back(); await tick(); await tick();
ok($$('button').some(b => b.textContent === 'New feed'), 'the zero-feed My feed screen offers New feed');
click('New feed'); ok(/Who is this feed for\?/.test(w.document.body.textContent) && $$('.pfg-kind').length === 1, 'the New feed button asks who the feed is for as well');
// TODO 146: no "Upgrade my sign-in" reminder on this screen, but it is there on the others
sess = { npub: 'npub1abcdefghijklmnopqrstuvwxyz', csrf: 'c', feeds: [], kind: 'browser' };
click('Back'); await tick();
{ const b = () => $$('button').find(x => x.textContent === 'Upgrade my sign-in');
  ok(b() && !b().closest('[hidden]'), 'TODO 146: the "Upgrade my sign-in" reminder shows on My feed');
  click('New feed'); await tick();
  ok(/Who is this feed for\?/.test(w.document.body.textContent) && b() && b().closest('[hidden]'), 'TODO 146: it is hidden on "Who is this feed for?"');
  click('Back'); await tick(); ok(b() && !b().closest('[hidden]'), 'TODO 146: and it comes back on My feed'); }
console.log(fails ? fails + ' FAILED' : 'all ok'); process.exit(fails ? 1 : 0);
})();
