// TODO 132: the public page's script keeps "Checking…" for releases the server has not finished, asks again only while the
// server says "pending", and leaves "Checking…" (never a blank badge) when a request fails.
(async () => {
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../plugin/includes/class-pfg-page.php', 'utf8');
const script = src.slice(src.indexOf("<<<'JS'\n") + 8, src.indexOf('\nJS;', src.indexOf("<<<'JS'\n")));
let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  :' : 'FAIL:', m); if (!c) fails++; };
const tick = () => new Promise(r => setTimeout(r, 20));
const A = 'aaaaaaaa-1111-4111-8111-111111111111', B = 'bbbbbbbb-2222-4222-8222-222222222222';
const html = `<section id="releases" data-src="https://x.example/releases">` +
  [A, B].map(g => `<li class="rel" data-guid="${g}"><span class="rt-by"></span><div class="stat"><span class="badge wait">Checking…</span></div><div data-role="producer"><span>Producer</span><span class="badge wait">Checking…</span></div></li>`).join('') + `</section>`;
async function run(responses) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://x.example/pubfeed/acme/' });
  const w = dom.window; let n = 0;
  w.setTimeout = f => setTimeout(f, 2);
  w.fetch = async () => { const r = responses[Math.min(n++, responses.length - 1)]; return r; };
  w.eval(script);
  for (let i = 0; i < 40; i++) await tick();
  const q = g => w.document.querySelector(`[data-guid="${g}"] .stat`).textContent;
  const rq = g => w.document.querySelector(`[data-guid="${g}"] [data-role] .badge`).textContent;
  return { n, q, rq };
}
const J = (releases, pending) => ({ ok: true, status: 200, json: async () => ({ releases, pending }) });
const conf = { status: 'confirmed', artist: 'Acme', roles: ['producer'] };
let r = await run([J({ [A]: conf }, true), J({ [A]: conf, [B]: { status: 'missing', artist: '', roles: [] } }, false)]);
ok(r.n === 2 && r.q(A) === '2-way confirmed' && r.q(B) === 'Not confirmed' && r.rq(A) === 'Confirmed' && r.rq(B) === 'Not confirmed', 'asks again while pending, then shows every badge and stops');
r = await run([J({ [A]: conf }, true), J({ [A]: conf }, true), J({ [A]: conf, [B]: conf }, false)]);
ok(r.n === 3, 'keeps asking until the server says it is done');
r = await run([J({ [A]: conf }, true)]);
ok(r.n === 8 && r.q(B) === 'Checking…' && r.rq(B) === 'Checking…' && r.q(A) === '2-way confirmed', 'asks at most 8 times; a release that never arrived still says "Checking…" (not blank)');
r = await run([{ ok: false, status: 429, json: async () => ({}) }]);
ok(r.n === 1 && r.q(A) === 'Checking…' && r.q(B) === 'Checking…' && r.rq(A) === 'Checking…', 'on 429 it stops quietly and leaves "Checking…" everywhere');
r = await run([J({ [A]: conf }, false)]);
ok(r.n === 1 && r.q(B) === '', 'when the server says done, a release it does not list is cleared (as before)');
r = await run([J([], true), J({}, false)]);
ok(r.n === 2, 'an empty list ([] from older servers) is handled');
process.exit(fails ? 1 : 0);
})();
