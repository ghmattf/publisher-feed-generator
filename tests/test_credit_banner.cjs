// TODO 108: an invite link (?credit=GUID) shows "Congratulations!" - unless that release is already in the signed-in person's feed.
(async () => {
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs');
const P = __dirname + '/../plugin/assets/js/';
const G = 'e88a4a67-877c-5e03-b8fd-a70cebc821af';
let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  :' : 'FAIL:', m); if (!c) fails++; };
const tick = () => new Promise(r => setTimeout(r, 30));
async function run(releases) {
  const cfg = { keepMovedDays: 28, siteName: 'Phafe', hostingAvailable: true, hostingNeedsGmp: false, requireApproval: false, relTokens: ['studio'], urls: { lookupGuid: 'https://phafe.com/lg', lookupSearch: 'https://phafe.com/ls', lookupFeed: 'https://phafe.com/lf' } };
  const dom = new JSDOM(`<div id="pfg-app"></div><script type="application/json" id="pfg-config">${JSON.stringify(cfg)}</script>`, { runScripts: 'outside-only', url: 'https://phafe.com/roles-feed-generator/?credit=' + G + '&roles=studio' });
  const w = dom.window; w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {};
  const sess = { npub: 'npub1abcdefghijklmnopqrstuvwxyz', csrf: 'c', feeds: [], kind: 'signer' };
  w.PFGNostr = {};
  w.PFGHosting = { init: () => true, hasBrowserKey: () => false, setUnlockUi() {}, on() {}, getSession: () => sess, resume: async () => sess, logout: async () => {}, listFeeds: async () => [{ id: 7, slug: 'acme', title: 'Acme', status: 'published', url: 'https://phafe.com/acme.xml', guid: 'g', releases }], hasExtension: () => false, npubOf: () => 'npub1x', forgetSigner() {}, login: async () => sess };
  w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ feed: { guid: G, title: 'Night Songs', artist: 'Mia', image: '', feedUrl: 'https://x.example/n.xml', medium: 'music' } }) });
  w.eval(fs.readFileSync(P + 'pfg-core.js', 'utf8'));
  w.PFGEditor = { render() {} };
  w.eval(fs.readFileSync(P + 'pfg-app.js', 'utf8'));
  for (let i = 0; i < 6; i++) await tick();
  return w.document.body.textContent;
}
const t1 = await run([]);
ok(/Congratulations!/.test(t1) && /wants to credit you for your work on Night Songs/.test(t1), 'a release that is not in the feed yet gets the congratulations message');
const t2 = await run([{ feedGuid: G.toUpperCase(), feedUrl: 'https://x.example/n.xml', title: 'Night Songs', feedImg: '', rel: ['studio'] }]);
ok(!/Congratulations!/.test(t2) && !/wants to credit you/.test(t2), 'a release that is already in the feed does not');
console.log(fails ? fails + ' FAILURES' : 'credit banner test passed'); process.exit(fails ? 1 : 0);
})();
