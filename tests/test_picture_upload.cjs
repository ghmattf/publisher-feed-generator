// TODO 150: profile picture upload in the editor (choose, crop, upload, fill in the address).
(async () => {
const { JSDOM } = require('../build/node_modules/jsdom');
const fs = require('fs'); const P = __dirname + '/../plugin/assets/js/';
const dom = new JSDOM('<div id="c"></div>', { runScripts: 'outside-only', url: 'https://phafe.com/' });
const w = dom.window; let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  :' : 'FAIL:', m); if (!c) fails++; };
w.eval(fs.readFileSync(P + 'pfg-core.js', 'utf8')); w.eval(fs.readFileSync(P + 'pfg-editor.js', 'utf8'));
const cfg = { feedBaseUrl: 'https://phafe.com/wp-content/pfeeds/', picturesAvailable: true, urls: { lookupFeed: 'L/feed', lookupSearch: 'L/search' }, platform: [], defaults: { method: 'lnaddress', suggested: '0.000033333' }, limits: { maxReleases: 200 }, mediums: ['music', 'podcast', 'publisher'], relTokens: ['artist'], companyRelTokens: ['artist'], personFeeds: true, personRoles: [] };
function h(tag, attrs, kids) { const el = w.document.createElement(tag); Object.keys(attrs || {}).forEach(k => { const v = attrs[k]; if (v == null || v === false) return; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }); (kids || []).forEach(c => { if (c == null || c === false) return; el.appendChild(typeof c === 'string' ? w.document.createTextNode(c) : c); }); return el; }
const btn = (l, c, f, e) => h('button', Object.assign({ type: 'button', class: 'pfg-btn ' + (c || ''), onclick: f }, e || {}), [l]);
const note = (k, c) => h('div', { class: 'pfg-note pfg-note-' + k }, [c]); const clear = e => { while (e.firstChild) e.removeChild(e.firstChild); };
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
let revoked = 0; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => { revoked++; };
let drawn = null; w.HTMLCanvasElement.prototype.getContext = function () { return { fillRect() {}, drawImage(...a) { drawn = { size: this.canvas.width, a }; }, set fillStyle(v) {} , canvas: this }; };
w.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,QUJD';
const uploads = []; let failNext = false;
const host = { uploadPicture: async b64 => { uploads.push(b64); if (failNext) { failNext = false; throw new Error('Too many requests.'); } return { url: 'https://phafe.com/wp-content/pfeeds/img/pic-0123456789abcdef0123.jpg' }; } };
const pm = w.PFGCore.emptyModel({ defaults: { method: 'lnaddress', suggested: '' } }); pm.title = 'Acme';
w.PFGEditor.render($('#c'), { cfg, model: pm, hosted: { id: null, slug: 'acme', status: '', url: '' }, host, hostingOn: true, saveDraft() {}, clearDraft() {}, back() {}, h, btn, note, clear });
await tick();
const up = () => $$('.pfg-pic-up button')[0];
ok(!!up() && up().textContent === 'Upload a picture', 'the Profile pic field has an "Upload a picture" button on a hosted feed');
// not offered when the server cannot process pictures, or when the feed is not a hosted one
{ const d2 = new JSDOM('<div id="c"></div>', { runScripts: 'outside-only', url: 'https://phafe.com/' }); const w2 = d2.window; w2.eval(fs.readFileSync(P + 'pfg-core.js', 'utf8')); w2.eval(fs.readFileSync(P + 'pfg-editor.js', 'utf8'));
  const hh = (t, a, k) => { const e = w2.document.createElement(t); Object.keys(a || {}).forEach(x => { if (x === 'class') e.className = a[x]; else if (x === 'text') e.textContent = a[x]; else if (a[x] != null && a[x] !== false && !x.startsWith('on')) e.setAttribute(x, a[x]); }); (k || []).forEach(c => c && e.appendChild(typeof c === 'string' ? w2.document.createTextNode(c) : c)); return e; };
  w2.PFGEditor.render(w2.document.querySelector('#c'), { cfg: Object.assign({}, cfg, { picturesAvailable: false }), model: w2.PFGCore.emptyModel({ defaults: { method: 'lnaddress', suggested: '' } }), hosted: { id: null, slug: 'acme', status: '', url: '' }, host, hostingOn: true, saveDraft() {}, clearDraft() {}, back() {}, h: hh, btn: (l, c, f) => { const b = hh('button', { class: c }); b.textContent = l; b.onclick = f; return b; }, note: (k, c) => hh('div', {}, [c]), clear });
  await tick(); ok(!w2.document.querySelector('.pfg-pic-up'), 'no upload button when the server has no image library (picturesAvailable false)'); }
// file checks
const choose = async (file) => { const inp = $('.pfg-pic-up input[type=file]'); Object.defineProperty(inp, 'files', { value: [file], configurable: true }); inp.dispatchEvent(new w.Event('change', { bubbles: true })); await tick(); };
await choose({ type: 'image/gif', size: 1000 });
ok(/JPG, PNG or WebP/.test($('.pfg-pic-up').textContent) && !$('.pfg-crop-back'), 'a GIF is refused before anything opens');
await choose({ type: 'image/png', size: 3 * 1024 * 1024 + 1 });
ok(/larger than 3 MB/.test($('.pfg-pic-up').textContent) && !$('.pfg-crop-back'), 'a file over 3 MB is refused before anything opens');
await choose({ type: 'image/png', size: 3 * 1024 * 1024 });
ok(!!$('.pfg-crop-back') && $('.pfg-crop-back').getAttribute('role') === 'dialog', 'a 3 MB PNG opens the crop dialog (exactly 3 MB is allowed)');
// the picture is 1200 x 800: at zoom 1 the square is covered, and it starts centred
const img = $('.pfg-crop-img'); Object.defineProperty(img, 'naturalWidth', { value: 1200 }); Object.defineProperty(img, 'naturalHeight', { value: 800 });
img.dispatchEvent(new w.Event('load')); await tick();
const px = s => parseFloat(img.style[s]);
ok(Math.round(px('height')) === 280 && Math.round(px('width')) === 420 && Math.round(px('left')) === -70 && px('top') === 0, 'at zoom 1 the shorter side fills the square and the picture is centred (420 x 280, 70 px off to the left)');
const stage = $('.pfg-crop-stage'), ev = (t, x, y) => { const e = new w.Event(t, { bubbles: true }); e.clientX = x; e.clientY = y; e.pointerId = 1; return e; };
stage.dispatchEvent(ev('pointerdown', 100, 100)); stage.dispatchEvent(ev('pointermove', 400, 100)); stage.dispatchEvent(ev('pointerup', 400, 100));
ok(px('left') === 0, 'dragging cannot pull the picture off the square (left edge stops at 0)');
stage.dispatchEvent(ev('pointerdown', 100, 100)); stage.dispatchEvent(ev('pointermove', -400, 100)); stage.dispatchEvent(ev('pointerup', 0, 0));
ok(Math.round(px('left')) === -140, 'and the right edge stops at the square\'s right edge');
const zoom = $('.pfg-crop-zoom input'); zoom.value = '2'; zoom.dispatchEvent(new w.Event('input', { bubbles: true }));
ok(Math.round(px('height')) === 560 && Math.round(px('width')) === 840, 'zoom 2 doubles the picture');
// save: crop area is sent, the address is filled in, the field and its preview follow
const saveB = $$('.pfg-crop-box button').find(b => b.textContent === 'Save picture'); saveB.click(); await tick();
ok(uploads.length === 1 && uploads[0] === 'QUJD' && drawn && drawn.size === 400 && Math.round(drawn.a[3]) === 400, 'the cropped square (400 x 400 pixels of the original at zoom 2) is drawn on a canvas and sent as base64');
const inp = $('#pfg-f-image');
ok(inp.value === 'https://phafe.com/wp-content/pfeeds/img/pic-0123456789abcdef0123.jpg' && !$('.pfg-crop-back') && revoked === 1, 'the Profile pic URL is filled in, the dialog closes and the temporary link is released');
ok(up().textContent === 'Replace picture' && /Save the feed/.test($('.pfg-pic-up').textContent), 'the button now says "Replace picture", and the user is told to save the feed');
ok(/\?v=\d+$/.test($('.pfg-pic-preview').getAttribute('src') || ''), 'the preview asks for the replaced file afresh');
// a failed upload keeps the dialog open with the reason
await choose({ type: 'image/jpeg', size: 5000 }); { const i2 = $('.pfg-crop-img'); Object.defineProperty(i2, 'naturalWidth', { value: 800 }); Object.defineProperty(i2, 'naturalHeight', { value: 800 }); i2.dispatchEvent(new w.Event('load')); } failNext = true;
$$('.pfg-crop-box button').find(b => b.textContent === 'Save picture').click(); await tick();
ok(!!$('.pfg-crop-back') && /Too many requests/.test($('.pfg-crop-box').textContent) && !$$('.pfg-crop-box button').some(b => b.disabled), 'a failed upload keeps the dialog open, shows the reason and lets the user try again');
$$('.pfg-crop-box button').find(b => b.textContent === 'Cancel').click();
ok(!$('.pfg-crop-back'), 'Cancel closes the dialog');
process.exit(fails ? 1 : 0);
})();
