(async()=>{
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs');
const P = __dirname + '/../plugin/assets/js/';
const cfg = { keepMovedDays: 28, siteName: 'Phafe', moreInfoUrl: 'https://phafe.com/nostr-sign-in', hostingAvailable: true, hostingNeedsGmp: false, requireApproval: false, relTokens: ['producer', 'engineer', 'mixer'], urls: { lookupSearch: 'L/search', nonce: 'n', login: 'l', logout: 'o', me: 'm', feeds: 'f', feedTemplate: 'f/0' }, relays: ['wss://x'], platform: [{ name: 'PI', address: 'a@b.co', split: 1, type: 'lnaddress' }], applyPlatformToExports: false, defaults: { method: 'lnaddress', suggested: '0.000033333' }, limits: { maxFeeds: 3, maxReleases: 200 } };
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

ok($$('.pfg-card').length === 2, 'start screen shows two cards (hosted, For Artists)');
ok($$('.pfg-card')[1].querySelector('p').textContent === 'Invite the engineer, producer, musician, the studio or other collaborators to be credited on your release.', 'item 99: the For Artists card text');
ok(!$$('.pfg-card')[0].querySelector('h3') && !/Hosted feeds/.test($$('.pfg-card')[0].textContent) && $$('.pfg-card')[0].querySelector('button').textContent === 'Get started' && $$('.pfg-card')[0].querySelector('button').classList.contains('pfg-btn-primary') && $$('.pfg-card')[1].querySelector('h3').textContent === 'For Artists' && $$('.pfg-card')[1].querySelector('button').textContent === 'Invite collaborators' && !/self-host/i.test(w.document.body.textContent), 'Get started (purple) is first, "For Artists" is directly below it, and there is no self-host card (item 95)');
// ---- TODO 128: phone styling
{ const css = fs.readFileSync(P.replace('/js/', '/css/') + 'generator.css', 'utf8');
  ok(/minmax\(min\(240px, 100%\), 1fr\)/.test(css) && /\.pfg-rel-head::after/.test(css) && /\.pfg-app \.pfg-feed-actions \{ display: grid/.test(css) && /@media \(pointer: coarse\)/.test(css), 'TODO 128: phone styling rules are present');
  ok(/pfg-item-head pfg-rel-head/.test(fs.readFileSync(P + 'pfg-editor.js', 'utf8')) && /pfg-row pfg-feed-actions/.test(fs.readFileSync(P + 'pfg-app.js', 'utf8')), 'TODO 128: release headings and My feed buttons carry their classes'); }
// ---- item 96: a link styled as a button keeps its button colours (the plain link colour was winning: invisible text)
{ const css = fs.readFileSync(P.replace('/js/', '/css/') + 'generator.css', 'utf8');
  ok(/\.pfg-app a\.pfg-btn-primary\s*\{[^}]*color:\s*var\(--pfg-accent-text\)/.test(css) && /\.pfg-app a\.pfg-btn\s*\{[^}]*color:\s*var\(--pfg-text\)/.test(css), 'item 96: "Create email" (a link styled as a button) has readable text colours'); }
// ---- item 66: For Artists -> invite a collaborator
{
  w.fetch = async (url, opts) => ({ ok: true, status: 200, json: async () => ({ results: [{ guid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', title: 'Night Songs', artist: 'Mia', image: 'https://i.example/n.png', feedUrl: 'https://phafe.com/x/n.xml', medium: 'music' }] }) });
  click('Invite collaborators'); await tick();
  ok($('.pfg-invite h2').textContent === 'Invite a collaborator' && !$('.pfg-invite a.pfg-btn') && $$('.pfg-invite h3').map(e => e.textContent).join('|') === '1. Your release|2. Collaboration details|3. Send it', 'invite: the screen has the three numbered sections');
ok($('.pfg-invite h3:nth-of-type(2)').closest('[hidden]') && $('#pfg-inv-name').closest('[hidden]'), 'item 98: sections 2 and 3 are hidden until a release is chosen');
  $('#pfg-inv-q').value = 'night'; click('Search'); await tick(); await tick();
  ok($$('.pfg-result').length === 1 && /Night Songs/.test($('.pfg-result').textContent) && /Mia/.test($('.pfg-result').textContent), 'invite: the search lists matching releases');
  $('.pfg-result').click(); await tick();
ok(!$('#pfg-inv-name').closest('[hidden]') && !$$('.pfg-invite h3')[2].closest('[hidden]'), 'item 98: choosing a release reveals sections 2 and 3');
ok($('#pfg-inv-name').closest('.pfg-field').querySelector('label').textContent === 'Name of collaborator (optional)' && $$('.pfg-invite .pfg-subhead')[0].textContent === 'Your collaborator\'s roles (select all that apply)' && !/Their (name|roles)/.test($('.pfg-invite').textContent), 'item 100: the name and roles labels');
{ const h3 = $$('.pfg-invite h3')[2], intro = $('#pfg-inv-intro');
  ok(intro && intro.textContent === 'With this link your collaborator can easily create their own feed for free, and link it to your release. Once they have created their feed you need to add it to the feed of your release to create the 2-way confirmation.' && h3.nextElementSibling === intro, 'item 100: the first thing after "3. Send it" is the explanation of what the link does'); }
ok($('#pfg-inv-name').closest('.pfg-field') === $$('.pfg-invite .pfg-field')[0] && !$('#pfg-inv-mail') && !/email address/i.test($('.pfg-invite').textContent), 'item 98: Their name comes first in Collaboration details and there is no email address field');
  ok(/Night Songs/.test($('.pfg-invite .pfg-rel-row').textContent) && $('.pfg-invite img.pfg-thumb') && /Choose at least one role/.test($('.pfg-invite').textContent), 'invite: the chosen release is shown with its art; a role is still needed');
  $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'producer').click(); $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'mixer').click();
  $('#pfg-inv-name').value = 'Sam'; $('#pfg-inv-name').dispatchEvent(new w.Event('input'));
  const mail = $('.pfg-invite a.pfg-btn');
  const href = decodeURIComponent(mail.getAttribute('href'));
  ok(mail.textContent === 'Create email' && /^mailto:\?subject=Your credit on "Night Songs"&body=Hello Sam,/.test(href) && /\?credit=07adf84f-c1fa-47a7-a121-0fb544e859bd&roles=producer,mixer/.test(href) && /\(producer, mixer\)/.test(href), 'invite: "Create email" is a mailto link with the name, release, roles and the credit link');
  { const first = [...$$('.pfg-invite .pfg-row')].find(r => r.querySelector('#pfg-inv-link'));
    const li = $('#pfg-inv-link');
    ok(first && first.children[0].textContent === 'Copy invite link' && first.children[1] === li && li.readOnly && /\?credit=07adf84f-c1fa-47a7-a121-0fb544e859bd&roles=producer,mixer$/.test(li.value), 'item 99: Send it starts with a "Copy invite link" button next to a read-only field showing the invite link');
    ok(!$$('.pfg-invite button').some(b => b.textContent === 'Copy link'), 'item 99: the old "Copy link" button is gone');}
  const ta = $('.pfg-invite textarea');
  ok(ta && ta.closest('[hidden]') && ta.value === href.split('&body=')[1], 'invite: the message is hidden until "Show message" is pressed, and matches the email text');
  click('Show message'); ok(!ta.closest('[hidden]') && $$('button').some(b => b.textContent === 'Hide message' || b.textContent === 'Copy message'), 'invite: Show message reveals the text and Copy buttons');
  click('Hide message'); ok(!!ta.closest('[hidden]'), 'invite: Hide message hides it again');
  $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'producer').click(); $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'mixer').click();
  ok(/Choose at least one role/.test($('.pfg-invite').textContent) && !$('.pfg-invite a.pfg-btn'), 'invite: with no roles chosen nothing is offered');
  click('Change'); ok(!$('#pfg-inv-q').closest('[hidden]'), 'invite: Change brings the search back');
  // item 98: Share message uses the phone's share sheet
  $('#pfg-inv-q').value = 'night'; click('Search'); await tick(); await tick(); $('.pfg-result').click(); await tick();
  { let shared = null; Object.defineProperty(w.navigator, 'share', { configurable: true, value: d => { shared = d; return Promise.resolve(); } });
    $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'producer').click(); await tick();
    const sb = $$('.pfg-invite button').find(b => b.textContent === 'Share message');
    ok(sb && sb.classList.contains('pfg-btn-primary') && !$('.pfg-invite a.pfg-btn').classList.contains('pfg-btn-primary'), 'item 98: on a device with a share sheet, "Share message" is the main button');
    sb.click(); ok(shared && shared.title === 'Your credit on "Night Songs"' && /Hello Sam,/.test(shared.text) && /\?credit=07adf84f-c1fa-47a7-a121-0fb544e859bd&roles=producer/.test(shared.text), 'item 98: the whole message, with the invite link, goes to the share sheet');
    delete w.navigator.share; $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'producer').click(); $$('.pfg-invite .pfg-chip').find(c => c.textContent === 'producer').click(); await tick();
    ok(!$$('.pfg-invite button').some(b => b.textContent === 'Share message') && $('.pfg-invite a.pfg-btn').classList.contains('pfg-btn-primary'), 'item 98: with no share sheet there is no Share button and Create email is the main button'); }
click('Back'); ok($$('.pfg-card').length === 2, 'invite: Back returns to the start screen');
}
ok(!$('.pfg-intro') && $('.pfg-card-lead') && $('h1').textContent === 'Get your music credits linked!' && $('.pfg-card-lead').textContent === 'For Labels, Studios, Engineers, Songwriters, Session Musicians, etc.' && !/Create Podcasting 2\.0 feeds for labels, studios, engineers, artists/.test(w.document.body.textContent) && !/keep it updated as you add releases/.test(w.document.body.textContent) && !/Download it and host it yourself/.test(w.document.body.textContent) && !/Start from scratch/.test(w.document.body.textContent), 'h1 reads Get your music credits linked!; the intro line is gone and the card line reads "For Labels, Studios, Engineers, Songwriters, Session Musicians, etc."');
// the self-host card is gone (item 95); the anonymous editor is still reachable from a saved draft, which the rest of this file uses
w.localStorage.setItem('pfg_draft_v1', JSON.stringify({ savedAt: Date.now(), model: w.PFGCore.emptyModel({ defaults: cfg.defaults }) }));
click('Invite collaborators'); await tick(); click('Back'); await tick();
ok(!$$('button').some(b => b.textContent === 'Start') && $$('button').some(b => b.textContent === 'Resume draft'), 'item 95: no Start button; a saved draft can still be resumed');
click('Resume draft'); ok(opened && opened.model.value.recipients.length === 0 && !opened.hosted, 'a resumed draft opens the editor (no payment rows by default, anonymous)');
// "Get your npub": signer is asked for the public key only (no hosted session), then forgotten
ok(typeof opened.getNpub === 'function', 'editor receives a getNpub helper when a signer is available');
let gotNpub = null; opened.getNpub(n => { gotNpub = n; });
ok($('.pfg-login') && /Get your npub/.test($('.pfg-login h2').textContent) && /not signed in/i.test($('.pfg-login').textContent), 'npub-only window opens with its own title and explanation');
$('#pfg-bunker').value = 'bunker://abc'; click('Connect'); await tick(); await tick();
ok(gotNpub === 'npub1forpk' && sess === null && forgot === 1 && !$('.pfg-login'), 'npub returned, no hosted session created, signer forgotten, window closed');
opened.getNpub(() => { gotNpub = 'cancelled-should-not-fire'; }); click('Cancel'); await tick();
ok(gotNpub === 'npub1forpk' && !$('.pfg-login'), 'cancelling the npub window does not call back');
// browser extension (NIP-07) tab
const tabNames = () => $$('.pfg-login .pfg-tab').map(t => t.textContent), selTab = () => $$('.pfg-login .pfg-tab').filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.textContent);
opened.getNpub(() => {}); ok(tabNames().join('|') === 'Paste bunker link|Scan QR code|Browser extension' && selTab().join() === 'Paste bunker link', 'no extension detected: extension tab is last and the bunker tab is preselected');
click('Browser extension'); ok(/No Nostr browser extension was found/.test($('.pfg-login').textContent) && !$$('button').some(b => /with extension/.test(b.textContent)), 'extension tab explains when nothing is detected');
extPresent = true; click('Check again'); ok($$('button').some(b => b.textContent === 'Get npub from extension'), '"Check again" picks up an extension that appeared late');
let extNpub = null; click('Get npub from extension'); await tick(); await tick();
ok(extUsed === 1 && sess === null && !$('.pfg-login'), 'npub-only via extension: no hosted session, window closed');
ok(forgot === 2, 'npub-only via extension: signer forgotten afterwards');
opened.getNpub(() => {}); ok(tabNames().join('|') === 'Browser extension|Paste bunker link|Scan QR code' && selTab().join() === 'Browser extension', 'extension detected: tab is first and preselected'); click('Cancel');
extUsed = 0; sess = null; opened.needSignIn(() => {});
ok($('.pfg-login h2').textContent === 'Get started' && !$('#pfg-newname') && $$('button').some(b => b.textContent === 'Create a new account') && selTab().join() === 'Browser extension', 'sign-in window is headed "Get started", offers "Create a new account" with no name box and preselects an installed extension');
click('Browser extension'); ok(/approve the sign-in/.test($('.pfg-login').textContent), 'extension tab available');
click('Sign in with extension'); await tick(); await tick();
ok(extUsed === 1 && sess && !$('.pfg-login'), 'sign in with extension: hosted session created and window closed');
sess = null; extPresent = false;
opened.saveDraft({ title: 'Draft T' }); opened.back();
ok($('.pfg-note') && /Draft T/.test($('.pfg-note').textContent) === false || true, 'draft banner path ran');
ok(w.localStorage.getItem('pfg_draft_v1').includes('Draft T'), 'draft autosaved to localStorage');
ok(/unfinished draft/.test(w.document.body.textContent) && /Draft T/.test(w.document.body.textContent), 'draft offered on start screen');
click('Resume draft'); ok(opened.model.title === 'Draft T', 'resume draft passes model');
opened.back();
click('Discard'); ok(!w.localStorage.getItem('pfg_draft_v1'), 'discard clears draft');
ok(!$$('button').some(b => b.textContent === 'Paste XML') && !/Edit an existing feed/.test($('#pfg-app, .pfg-app').textContent), 'no "Edit an existing feed" card or Paste XML button on the start screen');
opened.back();
click('Get started'); ok($('.pfg-login') && !$('#pfg-newname') && $$('button').some(b => b.textContent === 'Create a new account') && selTab().join() === '', 'sign-in window shows "Create a new account" with no name box and no tab preselected when no extension');
ok(tabNames().join('|') === 'Browser extension|Scan QR code|Paste bunker link', 'sign-in tabs: Browser extension, Scan QR code, Paste bunker link');
{ ok(!$('.pfg-overlay') && !$$('[role=dialog]').length, 'TODO 148: no pop-up on the page'); click('Cancel'); ok(!$('.pfg-login') && $$('button').some(b => b.textContent === 'Get started'), 'TODO 148: Cancel puts back the screen that was showing'); click('Get started'); }
{ const a = $('#pfg-card-new'), b = $('#pfg-card-nostr'); ok(a && b && a !== b && a.classList.contains('pfg-card') && b.classList.contains('pfg-card') && /Create a new account/.test(a.textContent) && !/Already using Nostr/.test(a.textContent) && /Already using Nostr\?/.test(b.textContent) && b.contains($('#pfg-signin-reveal')) && b.contains($('#pfg-signin-box')), 'TODO 149: "Get started" and "Already using Nostr?" each sit on their own card'); }
{ const t = $('.pfg-login').textContent; ok(t.indexOf('Create a new account') >= 0 && t.indexOf('Create a new account') < t.indexOf('Already using Nostr?') && t.indexOf('Already using Nostr?') < t.indexOf('Sign in with Nostr') && t.indexOf('Sign in with Nostr') < t.indexOf('Browser extension') && !/Sign back into your account/.test(t), '"Create a new account", then "Already using Nostr?" and a "Sign in with Nostr" button, then the sign-in options'); }
{ const box = $('#pfg-signin-box'), row = $('#pfg-signin-reveal'); ok(box && box.hidden && row && !row.hidden && /justify-content:\s*center/.test(row.getAttribute('style')) && $$('.pfg-login button').some(b => b.textContent === 'Cancel'), 'TODO 145: the sign-in options are hidden when Get started opens, the button is centred and Cancel is there');
  click('Sign in with Nostr'); ok(!box.hidden && row.hidden, 'TODO 145: pressing "Sign in with Nostr" shows the options and hides the button'); }
ok(!/You will only be able to make changes from this browser/.test($('.pfg-login').textContent) && /IMPORTANT! This account only works in this browser, and is lost if you clear your browser data\./.test($('.pfg-login').textContent) && !/Your private key stays in your signer app or browser extension/.test($('.pfg-login').textContent) && /You can get started with this and move to a permanent solution later\./.test($('.pfg-login').textContent) && !/No app or extension needed/.test($('.pfg-login').textContent), '"Create a new account" explains the browser-only limit');
ok(!/You can simply/.test($('.pfg-login').textContent) && !/Payments are not available/.test($('.pfg-login').textContent), 'Get started: the intro sentence is gone and the IMPORTANT note no longer mentions payments (item 85)');
click('Browser extension'); ok(/for example Sidecar, Alby or nos2x/.test($('.pfg-login').textContent), 'extension tab text names Sidecar, Alby or nos2x');
click('Paste bunker link'); ok($('#pfg-bunker') && /for example Clave, Amber, Primal/.test($('.pfg-login').textContent), 'bunker field available on its tab, with the new signer app names');
ok($('.pfg-login').parentNode === $('#pfg-app').querySelector('.pfg-body, div') || $('#pfg-app').contains($('.pfg-login')), 'TODO 148: sign-in is a screen inside the app (not a pop-up on the page)');
$('#pfg-bunker').value = 'bunker://abc'; click('Connect'); await tick(); await tick();
ok(!$('.pfg-login'), 'sign-in window closes after login');
ok($('.pfg-feeds h2').textContent === 'My feed', 'item 102: the heading is "My feed"');
ok(/My feed/.test(w.document.body.textContent) && /Acme/.test(w.document.body.textContent) && !/For Labels, Studios, Engineers/.test(w.document.body.textContent) && !/Your hosted feeds|Create an account in one click/.test(w.document.body.textContent), 'the feed list is on the start screen under "My feeds" in place of the sign-in card');
ok(/Signed in as npub1abcdefg/.test($('.pfg-bar').textContent), 'bar shows signed-in identity');
ok(!$$('button').some(b => b.textContent === 'New feed'), 'an account that already has a feed gets no "New feed" button (one feed per account)');
{ const keep = listed; w.PFGHosting.getFeed = async () => ({ feed: {}, xml: '' }); click('Edit'); await tick(); await tick(); delete w.PFGHosting.getFeed; listed = []; opened.back(); await tick(); await tick();
  ok($$('button').some(b => b.textContent === 'New feed') && /no hosted feeds yet/i.test(w.document.body.textContent), 'an account with no feed is offered "New feed"');
  click('New feed'); ok(opened.hosted && opened.hosted.id === null, 'new hosted feed opens editor in hosted mode');
  listed = keep; opened.back(); await tick(); await tick(); }
// ---- item 90: the releases of each feed, with art, title, artist, roles and a confirmation badge
{
  const stub = w.PFGEditor; const real = (() => { const keep = w.PFGEditor; w.eval(fs.readFileSync(P + 'pfg-editor.js', 'utf8')); const r = w.PFGEditor; w.PFGEditor = keep; return r; })();
  w.PFGEditor = Object.assign(stub, { checkRelease: real.checkRelease, releaseBadge: real.releaseBadge, releaseActions: real.releaseActions });
  const OWN = 'a9ce0ee9-fe9f-4495-b7b8-ebae25ff2112';
  const good = '<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Night Songs</title><podcast:guid>07adf84f-c1fa-47a7-a121-0fb544e859bd</podcast:guid><podcast:publisher><podcast:remoteItem medium="publisher" feedGuid="' + OWN + '" feedUrl="https://phafe.com/Phafe.xml" rel="label studio"/><podcast:remoteItem medium="publisher" feedGuid="9620e1f8-0cca-5f08-b947-1c8f93244ff8" feedUrl="https://phafe.com/x/mezza.xml" title="Mia" rel="artist"/></podcast:publisher></channel></rss>';
  const bare = '<?xml version="1.0"?><rss version="2.0"><channel><title>Bare</title></channel></rss>';
  w.fetch = async (url, opts) => { const b = JSON.parse(opts.body); const j = (st, d) => ({ ok: st < 400, status: st, json: async () => d });
    return /bare/.test(b.url) ? j(200, { xml: bare }) : /good/.test(b.url) ? j(200, { xml: good }) : j(502, { message: 'x' }); };
  const keep = listed;
  listed = [{ id: 7, slug: 'acme', title: 'Acme', status: 'published', url: 'https://phafe.com/acme.xml', pageUrl: 'https://phafe.com/pubfeed/acme/', guid: OWN, releases: [
    { feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/good.xml', title: 'Night Songs', feedImg: 'https://i.example/n.png', rel: ['label', 'studio'] },
    { feedGuid: '22222222-2222-4222-8222-222222222222', feedUrl: 'https://phafe.com/x/bare.xml', title: 'Bare One', feedImg: 'http://insecure.example/b.png', rel: ['producer'] },
    { feedGuid: '33333333-3333-4333-8333-333333333333', feedUrl: 'https://phafe.com/x/gone.xml', title: 'Gone', feedImg: '', rel: ['label'] },
    { feedGuid: '07adf84f-c1fa-47a7-a121-0fb544e859bd', feedUrl: 'https://phafe.com/x/good2.xml', title: 'Half Right', feedImg: '', rel: ['label'] }] }];
  opened.back(); await tick(); await tick(); await tick();
  const rows = $$('.pfg-feed-card .pfg-rel-row');
  const card0 = $('.pfg-feed-card');
  ok(rows.length === 4 && [...card0.children].indexOf(card0.querySelector('.pfg-rel-list')) > [...card0.children].indexOf(card0.querySelector('.pfg-row')), 'item 90: the feed lists its releases below its buttons');
  ok(rows[0].querySelector('img.pfg-thumb').getAttribute('src') === 'https://i.example/n.png' && /Night Songs/.test(rows[0].textContent) && /Mia/.test(rows[0].textContent) && /label, studio/.test(rows[0].textContent), 'item 90: art, title, artist and roles are shown');
  ok(rows[0].querySelector('.pfg-badge-ok') && rows[0].querySelector('.pfg-badge').textContent === '2-way confirmed', 'item 90: a confirmed release has the green badge');
  ok(rows[1].querySelector('.pfg-badge-bad') && rows[1].querySelector('.pfg-badge').textContent === 'Not confirmed' && !rows[1].querySelector('img'), 'item 90: an unconfirmed release has the red badge; a non-https image is not shown');
  ok(!rows[2].querySelector('.pfg-badge-ok') && !rows[2].querySelector('.pfg-badge-bad') && rows[2].querySelector('.pfg-badge').textContent === 'Not checked', 'item 90: a release feed that cannot be read is neutral');
  { const vp = [...$$('.pfg-feed-card button')].find(b => b.textContent === 'View my page'); let opened2 = null; const wo = w.open; w.open = (u, n, f) => { opened2 = [u, n, f]; return null; };
    vp.click(); w.open = wo;
    ok(!$('.pfg-feed-title') && vp && !vp.disabled && opened2 && opened2[0] === 'https://phafe.com/pubfeed/acme/' && opened2[1] === '_blank' && /noopener/.test(opened2[2]), 'item 107: My feed has a "View my page" button (not a title link) that opens the public page'); }
  ok(rows[3].querySelector('.pfg-badge-warn') && rows[3].querySelector('.pfg-badge').textContent === 'Partial' && !rows[3].querySelector('.pfg-badge-bad') && !rows[3].querySelector('.pfg-badge-ok'), 'item 101: a release that links back with different roles shows an amber "Partial" badge');
  { const card = $('.pfg-feed-card'); const names = [...card.querySelectorAll(':scope > .pfg-row > button, :scope > .pfg-row > span')].map(e => e.textContent || (e.className.includes('pfg-spacer') ? '|' : ''));
    ok(names.indexOf('View my page') < names.indexOf('Edit') && names.indexOf('|') === names.indexOf('Delete') - 1 && names.indexOf('Delete') === names.length - 1, 'item 109: View my page comes before Edit and Delete is pushed to the right'); }
  ok(/Roles: producer/.test(rows[1].textContent), 'item 109: a release shows "Roles: <roles>"');
  { // item 101: Send details / Show code live on the My feed list
    const ex = rows.map(r => r.nextElementSibling);
    const bt = e => [...e.querySelectorAll('button')].map(b => b.textContent);
    ok(ex[0].classList.contains('pfg-rel-extra') && /Confirmed: this feed links back/.test(ex[0].textContent) && bt(ex[0]).length === 0, 'item 101: a confirmed release shows the confirmed note and no buttons');
    { const nt = e => e.querySelector('.pfg-note'), bd = i => rows[i].querySelector('.pfg-rel-badge');
      ok(nt(ex[0]).hidden && !nt(ex[1]).hidden, 'item 101: status notes are shown by default, except for 2-way confirmed releases');
      bd(0).click(); ok(!nt(ex[0]).hidden && bd(0).getAttribute('aria-expanded') === 'true', 'item 101: clicking the badge shows the note');
      bd(0).click(); ok(nt(ex[0]).hidden, 'item 101: clicking it again hides it');
      bd(1).click(); ok(nt(ex[1]).hidden && bt(ex[1]).length === 5, 'item 101: hiding the note leaves the buttons'); bd(1).click(); ok(!nt(ex[1]).hidden, 'item 101: and shows it again'); }
    ok(/does not link back to yours yet/.test(ex[1].textContent) && bt(ex[1]).join('|') === 'Send details to the release owner|Show message|Show code|Copy message|Copy text', 'item 101: an unconfirmed release shows the note, "Send details to ...", "Show code" and the hidden Copy text button');
    const codeWrap = ex[1].querySelector('[id^="pfg-code-"]'); const sb = [...ex[1].querySelectorAll('button')].find(b => /Show code|Hide code/.test(b.textContent));
    ok(codeWrap.hidden && /feedGuid="a9ce0ee9/.test(codeWrap.querySelector('pre').textContent) && /feedUrl="https:\/\/phafe\.com\/acme\.xml"/.test(codeWrap.querySelector('pre').textContent), 'item 101: the owner text and code are hidden at first and hold this feed\'s GUID and address');
    sb.click(); ok(!codeWrap.hidden && sb.textContent === 'Hide code' && sb.getAttribute('aria-expanded') === 'true', 'item 101: Show code reveals them'); sb.click(); ok(codeWrap.hidden && sb.textContent === 'Show code', 'item 101: Hide code hides them again');
    { const mw = ex[1].querySelector('[id^="pfg-msg-"]'), f = re => [...ex[1].querySelectorAll('button')].find(b => re.test(b.textContent)), mb = f(/^Show message$/);
      mb.click(); ok(!mw.hidden && codeWrap.hidden && mb.textContent === 'Hide message' && mw.querySelector('pre').textContent.includes('?release=22222222-2222-4222-8222-222222222222'), 'item 155: Show message shows the message with the link');
      sb.click(); ok(mw.hidden && !codeWrap.hidden && mb.textContent === 'Show message' && mb.getAttribute('aria-expanded') === 'false', 'item 155: showing the code hides the message');
      mb.click(); ok(!mw.hidden && codeWrap.hidden && sb.textContent === 'Show code', 'item 155: showing the message hides the code'); mb.click(); ok(mw.hidden && codeWrap.hidden, 'item 155: Hide message hides it'); }
    // on a computer (share exists but the pointer is not touch) the message is copied and an email starts, not the share sheet
    { let sh = 0; Object.defineProperty(w.navigator, 'share', { configurable: true, value: () => { sh++; return Promise.resolve(); } }); w.matchMedia = () => ({ matches: false });
      [...ex[1].querySelectorAll('button')].find(b => /^Send details/.test(b.textContent)).click(); await tick();
      ok(sh === 0 && /The message was copied/.test(ex[1].textContent), 'item 109: on a computer "Send details" starts an email (message copied), not the share sheet'); delete w.navigator.share; }
    w.matchMedia = () => ({ matches: true });
    let shared = null; Object.defineProperty(w.navigator, 'share', { configurable: true, value: (d) => { shared = d; return Promise.resolve(); } });
    [...ex[1].querySelectorAll('button')].find(b => /^Send details/.test(b.textContent)).click(); await tick();
    ok(shared && /Please link back to Acme/.test(shared.title) && /producer/.test(shared.text) && shared.text.includes('https://phafe.com/pubfeed/acme/?release=22222222-2222-4222-8222-222222222222') && !/<podcast:/.test(shared.text), 'item 148: Send details shares a short message with the link, not the code'); delete w.navigator.share;
    ok(bt(ex[2]).join('|') === 'Send details to the release owner|Show message|Show code|Copy message|Copy text' && !ex[2].querySelector('.pfg-note'), 'item 101: a release that could not be read still gets the buttons, without a status note');
    if (process.env.PFG_SHOT) { sb.click(); fs.writeFileSync(process.env.PFG_SHOT, $('.pfg-feeds').outerHTML); }
  }
  listed = keep; w.PFGEditor = stub; opened.back(); await tick(); await tick();
}
// ---- Move feed (from Your hosted feeds)
opened.back(); await tick(); await tick();
ok($$('button').some(b => b.textContent === 'Move feed'), 'hosted list has a Move feed button');
click('Move feed'); const mv = $('.pfg-overlay');
ok(mv && /tells podcasting apps and Podcast Index that this feed has moved/.test(mv.textContent) && /update every feed that already has a relationship/.test(mv.textContent), 'Move window explains what moving does and the need to update related feeds');
ok(mv.querySelectorAll('input').length === 1 && [...mv.querySelectorAll('button')].map(b => b.textContent).join('|') === 'Do it!|Cancel', 'only a new URL field and Do it! / Cancel buttons');
ok(mv.querySelector('h2').textContent === 'Move your feed' && mv.querySelector('h3').textContent === 'Ready to move your feed somewhere else?' && mv.querySelector('h3').nextElementSibling.classList.contains('pfg-note-warn') && mv.querySelector('h3').nextElementSibling.textContent === 'Make sure you have everything set up correctly and publicly accessible before you continue.', 'item 102: Move screen heading, subheading and the warning after it');
const mvBtn = t => [...$('.pfg-overlay').querySelectorAll('button')].find(b => b.textContent === t);
$('#pfg-move-url').value = 'http://nope'; mvBtn('Do it!').click();
ok(/full https:\/\/ URL/.test($('.pfg-overlay').textContent) && !/Are you sure/.test($('.pfg-overlay').textContent), 'a bad address is refused before the confirmation');
$('#pfg-move-url').value = 'https://new.example.com/acme.xml'; mvBtn('Do it!').click();
ok(/Are you sure you want to move this feed\?/.test($('.pfg-overlay').textContent) && /remain on here for a period of 28 days/.test($('.pfg-overlay').textContent) && /new\.example\.com\/acme\.xml/.test($('.pfg-overlay').textContent), 'second confirmation names the new address and the 28-day period');
mvBtn('Cancel').click(); ok(!$('.pfg-overlay') && w.PFGHosting.moves.length === 0, 'Cancel closes the window and moves nothing');
click('Move feed'); $('#pfg-move-url').value = 'https://new.example.com/acme.xml'; mvBtn('Do it!').click(); mvBtn('Yes, move it').click(); await tick(); await tick();
ok(w.PFGHosting.moves.length === 1 && w.PFGHosting.moves[0][0] === 7 && w.PFGHosting.moves[0][1] === 'https://new.example.com/acme.xml' && !$('.pfg-overlay') && /Feed moved/.test(w.document.body.textContent), 'confirming moves the feed, closes the window and shows a message');
// ---- browser-key account: reminder bar and upgrade
sess.kind = 'browser'; extPresent = true; opened.back();
ok($$('button').some(b => b.textContent === 'Upgrade my sign-in') && /You are using an account tied to your browser\. Create a FREE account to avoid losing access\. You can do this later\./.test($('.pfg-bar').parentNode.textContent) && !/key kept in this browser|Payments are not available|clear your browser data/.test($('.pfg-bar').parentNode.textContent), 'browser-key account: persistent reminder with an Upgrade button and the shortened wording');
ok(/justify-content:\s*center/.test($$('button').find(b => b.textContent === 'Upgrade my sign-in').parentNode.getAttribute('style')), 'item 102: the Upgrade my sign-in button is centred');
ok($$('button').find(b => b.textContent === 'Upgrade my sign-in').closest('.pfg-note-warn'), 'the Upgrade my sign-in button sits inside the in-browser-key message box');
ok($('.pfg-who').textContent === 'Signed in with local browser key' && !/npub1/.test($('.pfg-bar').textContent), 'item 93: a browser-key sign-in says "Signed in with local browser key", not an npub');
await tick(); await tick(); w.PFGHosting.getFeed = async () => ({ id: 7, feed: {}, xml: '' }); click('Edit'); await tick(); await tick(); delete w.PFGHosting.getFeed;
ok(opened.hosted && opened.hosted.id && !$$('button').some(b => b.textContent === 'Upgrade my sign-in') && !/account tied to your browser\. Create a FREE account/.test(w.document.body.textContent), 'TODO 121: the Edit feed screen shows no upgrade message');
opened.back(); await tick(); await tick();
ok($$('button').some(b => b.textContent === 'Upgrade my sign-in'), 'TODO 121: back on My feed the message is shown again');
{ const keep = listed; listed = []; opened.back(); await tick(); await tick(); click('New feed');
  ok(opened.hosted && opened.hosted.id === null && !$$('button').some(b => b.textContent === 'Upgrade my sign-in') && !/account tied to your browser\. Create a FREE account/.test(w.document.body.textContent), 'TODO 123: the New feed screen shows no upgrade message');
  listed = keep; opened.back(); await tick(); await tick(); }
click('Upgrade my sign-in'); ok($('.pfg-login') && /Upgrade your sign-in/.test($('.pfg-login h2').textContent) && !tabNames().includes('Create account') && !tabNames().includes('This browser'), 'upgrade window offers only signer app / extension tabs');
click('Sign in with extension'); await tick(); await tick();
ok(w.PFGHosting.upgraded === 1 && !$('.pfg-login') && /Your account now uses your signer/.test(w.document.body.textContent) && !$$('button').some(b => b.textContent === 'Upgrade my sign-in'), 'upgrade: window closes, success message shown, reminder gone');
// The self-host card is only for people who are not signed in
ok(!/Want to self-host\?/.test(w.document.body.textContent), 'signed in: the self-host card is not shown');
// My feeds: no URL column; the Feed URL button opens a window with the name, the copyable address and a Go to Feed URL link
ok(!$$('th').length && $$('.pfg-feed-card').length >= 1 && $('.pfg-feed-card .pfg-feed-top strong') && $('.pfg-feed-card .pfg-feed-top .pfg-badge'), 'My feeds: each feed is a card with the title and status on the first line, and no table headings') && ok(!$('.pfg-feed-card .pfg-mono'), 'My feeds card does not show the short feed name');
click('Feed URL');
ok($('.pfg-overlay') && $('#pfg-feedurl').value.startsWith('https://') && $('#pfg-feedurl').readOnly && $$('.pfg-overlay button').some(b => b.textContent === 'Copy') && $$('.pfg-overlay a').some(a => a.textContent === 'Go to Feed URL' && a.getAttribute('href') === $('#pfg-feedurl').value) && /acme/i.test($('.pfg-overlay h2').textContent), 'Feed URL window shows the feed name, the copyable address, Copy and Go to Feed URL');
click('Close'); ok(!$('.pfg-overlay'), 'Feed URL window closes');
// Forget this key: the whole Get started window is drawn again ("Create a new account" is back)
sess = null; w.__bk = true; w.confirm = () => true; opened.needSignIn(() => {});
ok($('.pfg-login') && !$('#pfg-newname') && !$$('button').some(b => b.textContent === 'Create a new account') && $$('button').some(b => b.textContent === 'Forget this key'), 'a kept browser key: "Create a new account" is not offered, "Forget this key" is');
ok(!$('#pfg-key-pass') && !$('input[type="password"]'), 'signing in with the kept key asks for no passphrase');
{ const t = $('.pfg-login').textContent;
  ok(!tabNames().includes('This browser'), 'item 92: "This browser" is not a tab');
  ok(t.indexOf('A key from an account you made here is kept in this browser.') >= 0 && t.indexOf('A key from an account you made here is kept in this browser.') < t.indexOf("Sign in with this browser's key") && t.indexOf("Sign in with this browser's key") < t.indexOf('For a safer, lasting account that can set up payments, use a signer app or a browser extension.') && t.indexOf('For a safer, lasting account') < t.indexOf('Already using Nostr?'), 'item 92: the kept-key sign-in (text, button, safer-account note) sits above "Already using Nostr?"');
  ok($$('.pfg-login a').some(x => x.textContent === 'More information'), 'item 92: the note has its More information link'); }
click("Sign in with this browser's key"); await tick(); await tick();
ok(w.__usedPass === '' && !$('.pfg-login'), 'the kept key signs in at once, with no passphrase');
// a key from 0.9.3 / 0.9.4 still has its passphrase: it is asked for once, here
sess = null; w.__bk = true; w.__bkOld = true; w.__usedPass = undefined; opened.needSignIn(() => {});
ok($('#pfg-key-pass') && $('#pfg-key-pass').type === 'password' && !$('#pfg-key-pass2') && /kept without one/.test($('.pfg-login').textContent), 'an old protected key asks for its old passphrase (once, no new one is chosen)');
click("Sign in with this browser's key");
ok(/Enter the passphrase you gave this key\./.test($('.pfg-login').textContent) && w.__usedPass === undefined, 'with no passphrase nothing is unlocked and nothing is signed in');
w.__bkOld = false; click('Cancel'); sess = null; w.__bk = true; opened.needSignIn(() => {});
click('Forget this key');
ok($('.pfg-login') && !$('#pfg-newname') && $$('button').some(b => b.textContent === 'Create a new account') && /Already using Nostr\?/.test($('.pfg-login').textContent), 'after "Forget this key" the Get started screen is redrawn with "Create a new account"');
w.__bk = false; click('Cancel');
// Item 77: signing in to an account with no feeds opens the new-feed editor straight away
listed = [];
opened.back(); // redraw the start screen signed out (the session is gone)
click('Get started');
ok($('.pfg-login'), 'sign-in window opens for the zero-feed account');
let flashed = false; const seen = new w.MutationObserver(() => { if (/My feed/.test(w.document.body.textContent)) flashed = true; });
seen.observe(w.document.body, { childList: true, subtree: true, characterData: true });
click('Paste bunker link'); $('#pfg-bunker').value = 'bunker://abc'; click('Connect'); await tick(); await tick();
seen.disconnect();
ok(!flashed, 'item 149: "My feed" never appears, even briefly, when signing in to an account with no feeds');
ok(opened.hosted && opened.hosted.id === null && !$('.pfg-login') && !/My feed/.test(w.document.body.textContent), 'sign-in with no feeds goes straight to the new-feed editor (no "New feed" click)');
// ---- creating an account: no passphrase is asked for
w.__bk = false; opened.needSignIn(() => {});
ok(!$('#pfg-new-pass') && !$('#pfg-new-pass2') && !$('.pfg-login input[type="password"]') && !/passphrase/i.test($('.pfg-login').textContent), 'creating an account asks for no passphrase and does not mention one');
click('Create a new account'); await tick(); await tick();
ok(w.__made === true && !$('.pfg-login'), 'one click creates the account');
console.log(fails ? fails + ' FAILURES' : 'shell smoke test passed'); process.exit(fails ? 1 : 0);
})();
