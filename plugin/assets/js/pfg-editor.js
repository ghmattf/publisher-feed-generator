/**
 * Publisher Feed Generator: the feed editor form.
 * window.PFGEditor.render(container, ctx) is called by pfg-app.js.
 * One editor serves both modes: anonymous (download/copy) and hosted (save).
 */
(function () {
  'use strict';

  var Core = window.PFGCore;
  var SLUG_RE = /^[a-z0-9][a-z0-9_-]{2,39}$/;

  function getPath(obj, path) { return path.split('.').reduce(function (o, k) { return o == null ? o : o[k]; }, obj); }
  function setPath(obj, path, val) {
    var ks = path.split('.'), last = ks.pop();
    var t = ks.reduce(function (o, k) { return o[k]; }, obj);
    t[last] = val;
  }

  /* ---------- link-back check shared by the editor and the My feeds list ---------- */
  var FEED_TTL = 300000;          // a release feed read is remembered for 5 minutes
  var feedCache = new Map();      // https address -> { at, p }
  var feedQueue = [], feedActive = 0;
  function feedPump() {
    while (feedActive < 3 && feedQueue.length) { feedActive++; feedQueue.shift()(function () { feedActive--; feedPump(); }); }
  }
  /** Read a feed through the server (it fetches it), at most three at a time. Resolves with the XML. */
  function fetchFeedXml(cfg, url) {
    var c = feedCache.get(url);
    if (c && Date.now() - c.at < FEED_TTL) return c.p;
    var p = new Promise(function (resolve, reject) {
      feedQueue.push(function (done) {
        fetch(cfg.urls.lookupFeed, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ url: url }) })
          .then(function (res) { return res.json().catch(function () { return null; }).then(function (d) { if (!res.ok) throw new Error((d && d.message) || 'Request failed (' + res.status + ').'); return d.xml; }); })
          .then(resolve, reject).then(done, done);
      });
      feedPump();
    });
    feedCache.set(url, { at: Date.now(), p: p });
    p.catch(function () { feedCache.delete(url); }); // a failure is not remembered
    return p;
  }
  /**
   * Does this release's own feed link back to ours? Resolves with { status, info, xml, artist }; status is
   * 'confirmed', 'missing', 'rel-mismatch' or 'unknown' (the feed could not be read).
   */
  function checkRelease(cfg, r, ownGuid, ownTitle, person) { // `person` ({ url }): this is a person feed, so check for a credit instead of a back-link
    if (!Core.isUuid(r.feedGuid || '') || !Core.isHttpsUrl(r.feedUrl || '')) return Promise.resolve({ status: 'unknown', info: null, xml: '', artist: '' });
    var dom = { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer };
    return fetchFeedXml(cfg, r.feedUrl).then(function (xml) {
      var info = person ? Core.inspectPersonCredit(xml, dom, ownGuid, person.url, ownTitle) : Core.inspectReleaseFeed(xml, dom, ownGuid, r.rel, ownTitle);
      if (info.error) return { status: 'unknown', info: null, xml: '', artist: '' };
      var out = { status: info.status, info: info, xml: xml, artist: info.artist || '' };
      if (out.artist || !info.artistUrl) { out.artist = out.artist || info.person || ''; return out; }
      return fetchFeedXml(cfg, info.artistUrl).then(function (ax) { return Core.channelTitle(ax, dom); }).catch(function () { return ''; }).then(function (t) { out.artist = t || info.person || ''; return out; });
    }, function () { return { status: 'unknown', info: null, xml: '', artist: '' }; });
  }
  /** The badge for a release: green "2-way confirmed", amber "Partial" (links back with different roles), red "Not confirmed" ('checking' and unknown are neutral). */
  function releaseBadge(h, status, kind) {
    if (kind === 'person') {
      if (status === 'confirmed') return h('span', { class: 'pfg-badge pfg-badge-ok', text: 'Credit confirmed', title: 'The release feed credits you and links to this feed.' });
      if (status === 'name-only') return h('span', { class: 'pfg-badge pfg-badge-warn', text: 'Partial', title: 'The release feed lists your name but does not link to this feed yet.' });
      if (status === 'missing') return h('span', { class: 'pfg-badge pfg-badge-bad', text: 'Not confirmed', title: 'The release feed does not credit you yet.' });
    }
    if (status === 'confirmed') return h('span', { class: 'pfg-badge pfg-badge-ok', text: '2-way confirmed', title: 'The release feed links back to this feed with the same roles.' });
    if (status === 'missing') return h('span', { class: 'pfg-badge pfg-badge-bad', text: 'Not confirmed', title: 'The release feed does not link back to this feed yet.' });
    if (status === 'rel-mismatch') return h('span', { class: 'pfg-badge pfg-badge-warn', text: 'Partial', title: 'The release feed links back, but with different roles.' });
    if (status === 'checking') return h('span', { class: 'pfg-badge', text: 'Checking\u2026' });
    return h('span', { class: 'pfg-badge', text: 'Not checked', title: 'The release feed could not be read.' });
  }

  function copyTextTo(h, t, done) {
    function fallback() { var ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } document.body.removeChild(ta); done(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fallback); else fallback();
  }
  /** The note under a release: confirmed, different roles, or not linked back yet. `where` says where the details are sent from. */
  function releaseStatusNote(note, status, info, where, kind) {
    if (!info) return null;
    if (kind === 'person') {
      var their = info.role ? ' as ' + info.role + (info.group ? ' (' + info.group + ')' : '') : '';
      if (status === 'confirmed') return note('ok', 'Confirmed: this release credits you' + their + ' and links to your feed.');
      if (status === 'name-only') return note('warn', 'This release lists your name' + their + ' but does not link to your feed yet. Ask its owner to add your feed address to your credit.');
      if (status === 'missing') return note('warn', 'This release does not credit you yet. ' + where);
      return null;
    }
    if (status === 'confirmed') return note('ok', 'Confirmed: this feed links back to yours' + (info.theirRel.length ? ' with the same roles.' : '.'));
    if (status === 'rel-mismatch') return note('warn', 'This feed links back to yours, but ' + (info.theirRel.length ? 'with different roles (' + info.theirRel.join(' ') + ')' : 'without any roles') + '. Apps ignore the link until both sides list the same roles.');
    if (status === 'missing') return note('warn', 'This feed does not link back to yours yet. ' + where);
    return null;
  }
  /** The message sent to the release owner: who is asking, and the text their feed needs. */
  function detailsMessage(feed, r, txt, artist) {
    var rel = (r.rel || []).join(', ');
    if (feed.kind === 'person') {
      var roles = (r.roles || []).join(', ');
      return {
        subject: 'Please credit ' + (feed.title || 'me') + (r.title ? ' on "' + r.title + '"' : ''),
        body: 'Hello' + (artist ? ' ' + artist : '') + ',\n\nCould you credit ' + (feed.title || 'me') + (roles ? ' (' + roles + ')' : '') + ' on ' + (r.title ? '"' + r.title + '"' : 'your release')
          + '? Please add this to your release feed:\n\n' + txt + '\n\nThanks!',
      };
    }
    return {
      subject: 'Please link back to ' + (feed.title || 'my publisher feed') + (r.title ? ' from "' + r.title + '"' : ''),
      body: 'Hello' + (artist ? ' ' + artist : '') + ',\n\n'
        + (feed.title || 'I') + ' would like to be credited on ' + (r.title ? '"' + r.title + '"' : 'your release') + (rel ? ' (' + rel + ')' : '')
        + '. Please add this to your release feed, so the link is confirmed both ways:\n\n' + txt + '\n\nThanks!',
    };
  }
  /** Share the details with the release owner: the device's share sheet when there is one, otherwise a new email. */
  /** The share sheet suits a phone or tablet; on a computer the person expects an email to start. */
  function canShareHere() {
    if (typeof navigator === 'undefined' || !navigator.share) return false;
    try { if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true; } catch (e) { /* ignore */ }
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  }
  function sendDetailsTo(h, feed, r, txt, artist, say) {
    var msg = detailsMessage(feed, r, txt, artist);
    function viaEmail() { // no share sheet here (a computer): copy the message and open the email app
      copyTextTo(h, msg.body, function () { say('The message was copied. Paste it into a message, or finish it in your email app.'); });
      try { window.location.href = 'mailto:?subject=' + encodeURIComponent(msg.subject) + '&body=' + encodeURIComponent(msg.body); } catch (e) { /* the copy above still worked */ }
    }
    if (canShareHere()) {
      navigator.share({ title: msg.subject, text: msg.body }).catch(function (e) { if (e && e.name !== 'AbortError') viaEmail(); });
      return;
    }
    viaEmail();
  }
  /**
   * What the My feed list shows under a release: the status note, "Send details to ..." and "Show code" (the text, the code and
   * "Copy text" stay hidden until "Show code"). `feed` is { guid, feedUrl, title }; `res` is the checkRelease result.
   */
  function releaseActions(ctx, feed, r, res, idx, badgeEl) {
    var h = ctx.h, btn = ctx.btn, note = ctx.note;
    var box = h('div', { class: 'pfg-rel-actions' });
    var isP = feed.kind === 'person';
    var sn = releaseStatusNote(note, res.status, res.info, isP ? 'Ask its owner to add you to their release feed.' : 'Send its owner the details with the buttons below.', isP ? 'person' : '');
    if (sn) {
      box.appendChild(sn);
      // Clicking the badge shows or hides the note: shown unless the release is already 2-way confirmed.
      sn.hidden = res.status === 'confirmed';
      if (badgeEl) {
        badgeEl.setAttribute('role', 'button'); badgeEl.setAttribute('tabindex', '0'); badgeEl.style.cursor = 'pointer';
        badgeEl.setAttribute('aria-expanded', sn.hidden ? 'false' : 'true'); badgeEl.setAttribute('title', 'Show or hide the details');
        var flip = function () { sn.hidden = !sn.hidden; badgeEl.setAttribute('aria-expanded', sn.hidden ? 'false' : 'true'); };
        badgeEl.addEventListener('click', flip);
        badgeEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
      }
    }
    if (res.status === 'confirmed') return box; // nothing left to send
    if (!feed.guid) return box;
    if (isP && !(r.roles || []).length) { box.appendChild(h('p', { class: 'pfg-hint', text: 'Choose your role on this release in the editor, and the text for its owner appears here.' })); return box; }
    var txt = isP ? Core.personCreditSnippet(feed, r.roles, feed.groupOf) : Core.snippetFor({ guid: feed.guid, feedUrl: feed.feedUrl, title: feed.title }, r.rel);
    var artist = (res.artist || '').trim();
    var oops = h('span', { class: 'pfg-hint', role: 'status' });
    var b = btn('Copy text', 'pfg-btn-small', function () { copyTextTo(h, txt, function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy text'; }, 1500); }); });
    var send = btn('Send details to ' + (artist || 'the release owner'), 'pfg-btn-small pfg-btn-primary', function () { sendDetailsTo(h, feed, r, txt, artist, function (t) { oops.textContent = t; }); });
    var codeId = 'pfg-code-' + idx;
    var codeWrap = h('div', { id: codeId, hidden: true }, [h('div', { class: 'pfg-label', text: 'Text for the release owner to add to their feed' }), h('pre', { class: 'pfg-snippet', text: txt }), h('div', { class: 'pfg-row' }, [b])]);
    var codeBtn = btn('Show code', 'pfg-btn-small', function () {
      var on = codeWrap.hidden; codeWrap.hidden = !on; codeBtn.textContent = on ? 'Hide code' : 'Show code'; codeBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    codeBtn.setAttribute('aria-controls', codeId); codeBtn.setAttribute('aria-expanded', 'false');
    box.appendChild(h('div', { class: 'pfg-row' }, [send, codeBtn, oops]));
    box.appendChild(codeWrap);
    return box;
  }

  function render(container, ctx) {
    var h = ctx.h, btn = ctx.btn, note = ctx.note, clear = ctx.clear, cfg = ctx.cfg;
    var hosted = ctx.hosted; // null (anonymous) or { id|null, slug, status, url }
    var savedEmail = String((ctx.model && ctx.model.ownerEmail) || '').trim().toLowerCase(); // the contact address as last saved
    var m = JSON.parse(JSON.stringify(ctx.model));
    var isPerson = m.kind === 'person'; // a person feed: credits without roles, profile links, no role chips
    m.releases = m.releases || [];
    m.persons = m.persons || [];
    if (!m.created) m.created = Math.floor(Date.now() / 1000); // creation date for <pubDate>; kept in the draft; hosted feeds get the server's date
    m.value = m.value || { method: 'lnaddress', suggested: '', recipients: [] };
    m.funding = m.funding || { url: '', text: '' };
    var platform = cfg.platform || []; // configured "Support the developers" recipients; the creator chooses each split (m.support)
    m.support = Core.ensureSupport(m.support, platform);
    function pTotal() { return Core.platformTotal(Core.activePlatform(platform, m.support)); }
    var slug = hosted && hosted.slug ? hosted.slug : '';
    var fields = {};      // path -> {wrap, err}
    var showDet = new Set(); // releases whose feed details are expanded
    var relEls = new Map();   // release -> { badge, title, artist } (updated in place when a check finishes)
    var openRel = null; // the one release shown in full; all the others are folded up to their heading
    var relFolds = []; // {r, set(on)} for the releases drawn now
    var ui = new Map();   // release object -> {status, info, open}
    var timer = null, saving = false, slugMsg = '', dirty = false; // dirty: changed since the last save
    var slugAuto = !!(hosted && !hosted.id); // the feed name follows the title until the user types their own

    /* ---------- model <-> options ---------- */
    // A new feed lives straight in the feed folder: wp-content/pubfeeds/{name}.xml. A feed that already has a
    // folder of its own keeps it (its address is registered already) and the server sends that address as hosted.url.
    function hostedUrl() { return cfg.feedBaseUrl + slug + '.xml'; }
    function syncHostedIdentity() {
      if (!hosted) return;
      if (hosted.id) { m.feedUrl = hosted.url; return; }
      m.feedUrl = SLUG_RE.test(slug) ? hostedUrl() : '';
      m.guid = m.feedUrl ? Core.guidForUrl(m.feedUrl) : '';
    }
    function normOpts() {
      var o = { hosted: !!hosted, platform: platform, maxReleases: cfg.limits.maxReleases, defaultMethod: cfg.defaults.method, allowAttrs: !hosted };
      if (hosted) { o.guid = m.guid; o.feedUrl = m.feedUrl; }
      return o;
    }
    function clean() { return Core.normalize(m, normOpts()); }

    /* ---------- field builders ---------- */
    function field(label, path, o) {
      o = o || {};
      var id = 'pfg-f-' + path.replace(/\./g, '-');
      var val = getPath(m, path);
      var input;
      if (o.select) {
        var sopts = o.select.map(function (opt) { return typeof opt === 'string' ? { value: opt, label: opt } : opt; });
        var cur = val === undefined || val === null ? '' : String(val);
        var hit = sopts.filter(function (x) { return x.value.toLowerCase() === cur.toLowerCase(); })[0];
        // A value the list does not know (for example from an imported feed) stays selectable instead of being lost.
        if (o.keepUnknown && cur !== '' && !hit) { hit = { value: cur, label: cur + ' (current value)' }; sopts.push(hit); }
        input = h('select', { id: id }, sopts.map(function (opt) { return h('option', { value: opt.value, text: opt.label }); }));
        input.value = hit ? hit.value : sopts[0].value;
      } else if (o.textarea) {
        input = h('textarea', { id: id, rows: o.rows || 4 });
        input.value = val || '';
      } else {
        input = h('input', { id: id, type: o.type || 'text', autocomplete: 'off', spellcheck: 'false' });
        input.value = val === undefined || val === null ? '' : val;
        if (o.type === 'number') { input.setAttribute('min', '1'); input.setAttribute('max', '100'); input.setAttribute('step', '1'); }
      }
      if (o.readonly) { input.setAttribute('readonly', ''); if (o.select) input.setAttribute('disabled', ''); }
      if (o.placeholder) input.setAttribute('placeholder', o.placeholder);
      var err = h('div', { class: 'pfg-error', id: id + '-err' });
      var hintEl = o.hint ? h('div', { class: 'pfg-hint', text: o.hint }) : null;
      // A picture field shows what the address points to, so a wrong link is obvious straight away.
      var prevEl = null;
      if (o.preview) {
        var pimg = h('img', { class: 'pfg-pic-preview', alt: 'Preview of the profile pic', width: 96, height: 96 }), pmsg = h('div', { class: 'pfg-hint', role: 'status' });
        prevEl = h('div', { class: 'pfg-pic-wrap' }, [pimg, pmsg]);
        var ptimer = null;
        var showPrev = function () {
          var v = Core.line(input.value);
          pmsg.textContent = ''; pimg.hidden = true; prevEl.hidden = !v;
          if (!v) return;
          if (!Core.isHttpsUrl(v)) { pmsg.textContent = 'Use a full https:// address to see a preview.'; return; }
          pimg.onload = function () { pimg.hidden = false; pmsg.textContent = ''; };
          pimg.onerror = function () { pimg.hidden = true; pmsg.textContent = 'This image could not be loaded. Check the address.'; };
          pimg.src = v;
        };
        input.addEventListener('input', function () { clearTimeout(ptimer); ptimer = setTimeout(showPrev, 400); });
        input.addEventListener('change', function () { clearTimeout(ptimer); showPrev(); });
        input._pfgRefresh = showPrev;
        showPrev();
      }
      var kids = [h('label', { for: id, text: label }), input, hintEl, prevEl, err];
      // Language: the hint comes first, then the chosen language in bold with a Change button; the
      // drop-down itself stays hidden until Change is pressed.
      var changeRow = null;
      if (o.changeLabel && o.select) {
        function currentLabel() { var opt = input.options[input.selectedIndex]; return opt ? opt.text : ''; }
        var shown = h('strong', { class: 'pfg-lang-cur', text: currentLabel() });
        changeRow = h('div', { class: 'pfg-row pfg-lang-row' }, [shown, btn('Change', 'pfg-btn-small', function () {
          changeRow.hidden = true; input.hidden = false;
        })]);
        input.hidden = true;
        // Picking a language returns the field to its resting state: the new language in bold plus the Change button.
        input.addEventListener('change', function () { shown.textContent = currentLabel(); changeRow.hidden = false; input.hidden = true; });
        kids = [h('label', { for: id, text: label }), hintEl, changeRow, input, err];
      }
      var wrap = h('div', { class: 'pfg-field' + (o.wide ? ' pfg-wide' : '') }, kids);
      input.setAttribute('aria-describedby', id + '-err');
      var ev = o.select ? 'change' : 'input';
      input.addEventListener(ev, function () {
        var v = input.value;
        if (o.type === 'number') v = v === '' ? '' : parseInt(v, 10);
        setPath(m, path, v);
        if (o.onchange) o.onchange(v, input);
        changed();
      });
      fields[path] = { wrap: wrap, err: err, input: input };
      return wrap;
    }
    function check(label, path) {
      var cb = h('input', { type: 'checkbox', id: 'pfg-c-' + path });
      cb.checked = !!getPath(m, path);
      cb.addEventListener('change', function () { setPath(m, path, cb.checked); changed(); });
      return h('label', { class: 'pfg-check pfg-wide', for: 'pfg-c-' + path }, [cb, label]);
    }
    // The form is a short process of screens (Basics, Releases, Receiving payment): one is shown at a time, with a
    // a row of tabs that stays at the top of the screen while scrolling, and Back / Next buttons. Moving forward from a screen with a gate is blocked
    // until it passes; moving back is always allowed.
    var sectionList = [], current = null, stepBars = [];
    function updateSteps() {
      var at = sectionList.indexOf(current);
      stepBars.forEach(function (bar) {
        [].forEach.call(bar.querySelectorAll('[role="tab"]'), function (t, i) {
          t.setAttribute('aria-selected', i === at ? 'true' : 'false');
          t.tabIndex = i === at ? 0 : -1;
        });
      });
    }
    function showScreen(d) {
      sectionList.forEach(function (x) { x.hidden = x !== d; });
      current = d; updateSteps();
    }
    function screenTitle(d) { return d.getAttribute('data-title') || ''; }
    // A screen can have a gate: you cannot move forward from it until it passes.
    function mayLeave(d) { return !d || !d._gate || d._gate(); }
    /** Go to a screen. Returns false (and stays put) when leaving the current screen forwards is not allowed yet. */
    function goTo(d, scroll) {
      if (!d || d === current) return true;
      if (sectionList.indexOf(d) > sectionList.indexOf(current) && !mayLeave(current)) return false;
      clearFixBanner(); // the problems belong to the screen being left
      showScreen(d);
      if (scroll !== false && stepBars[0]) { try { stepBars[0].scrollIntoView({ block: 'start' }); } catch (e) { /* not essential */ } }
      return true;
    }
    function stepsBar() {
      var bar = h('div', { class: 'pfg-ftabs', role: 'tablist', 'aria-label': 'Sections of the feed' });
      // Left / Right move between the tabs, as in any tab list.
      bar.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
        var at = sectionList.indexOf(current), to = sectionList[at + (ev.key === 'ArrowRight' ? 1 : -1)];
        if (to && goTo(to, false)) { var t = bar.querySelectorAll('[role="tab"]')[sectionList.indexOf(to)]; if (t) t.focus(); }
        ev.preventDefault();
      });
      stepBars.push(bar);
      return bar;
    }
    function section(title, open, kids, hasNext, gate) {
      var d = h('section', { class: 'pfg-section', 'data-title': title, role: 'tabpanel', 'aria-label': title }, [].concat(kids)); // moving between screens is done with the tabs
      d._gate = gate || null;
      d.hidden = !open;
      if (open) current = d;
      sectionList.push(d);
      return d;
    }
    function buildSteps() {
      stepBars.forEach(function (bar) {
        clear(bar);
        sectionList.forEach(function (d) {
          bar.appendChild(btn(screenTitle(d), 'pfg-ftab', function () { goTo(d); }, { role: 'tab' }));
        });
      });
      updateSteps();
    }
    var stepsTop = stepsBar();

    /* ---------- sections ---------- */
    var banner = h('div', { 'aria-live': 'polite' });
    var summaryErr = h('div');
    // The same messages are repeated just above the buttons, so they are seen without scrolling back up.
    var bannerBottom = h('div', { 'aria-live': 'polite' });
    var summaryErrBottom = h('div');
    var FIX_MSG = 'Please fix the highlighted problems first.';
    // That message belongs to the section it was raised in: opening another section means the reader has moved on
    // from it, so it goes. Banners set by anything else (a save, a download, a refused name) are left alone.
    function clearFixBanner() {
      [banner, bannerBottom].forEach(function (box) { if (box.textContent.trim() === FIX_MSG) clear(box); });
    }
    var lintEl = h('div');
    var totalEl = h('div', { class: 'pfg-total' });
    var recipsEl = h('div');
    var releasesEl = h('div');

    var basicsGrid = h('div', { class: 'pfg-grid' }, [
      field(isPerson ? 'Your name' : 'Your name / Business name', 'title', isPerson ? { hint: 'The name you are credited under on releases. Use it exactly the same way on every release.', placeholder: 'Name being credited...', onchange: function () { autoSlug(); } } : { hint: 'Name of performer, engineer, studio, etc...', placeholder: 'Name/business being credited...', onchange: function () { autoSlug(); } }),
      field('Description', 'description', { textarea: true, wide: true, placeholder: 'Short bio' }),
      field('Website', 'link', { type: 'url', placeholder: 'https://' }),
      field('Profile pic URL (square)', 'image', { type: 'url', placeholder: 'https://', preview: true }),
      field('Language', 'language', { select: Core.LANGUAGES, keepUnknown: true, hint: 'The main language of your feed.', changeLabel: true }),
      field('Contact/Owner name', 'ownerName'),
      field('Contact/Owner email', 'ownerEmail', { type: 'email', hint: hosted ? 'Required for hosted feeds, so you can be reached about this feed.' : undefined }),
    ]);
    var basics = section('Basics', true, [basicsGrid], true, basicsGate);

    var slugField = null, slugInputs = null, identityKids = [], applySlug = null;
    function autoSlug() { if (slugAuto && applySlug) applySlug(Core.slugify(m.title)); }
    if (hosted && !hosted.id) {
      slugField = h('div', { class: 'pfg-field' }, []);
      var si = h('input', { type: 'text', id: 'pfg-f-slug', autocomplete: 'off', spellcheck: 'false', placeholder: 'my-label' });
      si.value = slug;
      var serr = h('div', { class: 'pfg-error', id: 'pfg-f-slug-err' });
      function slugChanged() {
        slug = si.value.trim().toLowerCase();
        syncHostedIdentity();
        slugMsg = slug && !SLUG_RE.test(slug) ? 'Use 3 to 40 lowercase letters, numbers, "-" or "_", starting with a letter or number.' : '';
        serr.textContent = slugMsg;
        changed();
      }
      si.addEventListener('input', function () { slugAuto = si.value.trim() === ''; slugChanged(); }); // typing your own name stops the automatic one; clearing it brings it back
      applySlug = function (s) { si.value = s; slugChanged(); };
      // The feed name is made from the title automatically, so its input is hidden. It is shown only when it needs fixing (invalid or already taken).
      slugInputs = h('div', {}, [h('label', { for: 'pfg-f-slug', text: 'Feed name (web address)' }), si,
        h('div', { class: 'pfg-hint', text: 'Made from your name; change it if you like. After you save it cannot be changed, and the address can never be reused if you delete the feed.' })]);
      slugInputs.style.display = 'none';
      slugField.appendChild(slugInputs); slugField.appendChild(serr);
      fields.slug = { wrap: slugField, err: serr, input: si };
      identityKids.push(slugField);
    } else if (!hosted) { // self-hosting: the feed's own address and GUID are needed
      var nostrSession = ctx.host && ctx.host.getSession ? ctx.host.getSession() : null; // signed in with Nostr: assume the feed will be hosted
      identityKids.push(field(nostrSession ? 'Feed URL' : 'Feed URL (where you will host it)', 'feedUrl', {
        type: 'url', placeholder: 'https://example.com/publisher.xml', wide: true,
        hint: 'The final public address of this XML file.',
        onchange: function (v) {
          if (Core.isHttpsUrl(v) && (!m.guid || fields.guid.autoGuid)) { m.guid = Core.guidForUrl(v); fields.guid.input.value = m.guid; fields.guid.autoGuid = true; }
        },
      }));
      identityKids.push(field('Feed GUID', 'guid', {
        wide: true, hint: 'Filled in from the feed URL. Keep your existing GUID if you are editing a feed that already exists.',
        onchange: function () { fields.guid.autoGuid = false; },
      }));
      fields.guid.autoGuid = !m.guid;
      var guidStatus = h('span', { class: 'pfg-hint', 'aria-live': 'polite' });
      fields.guid.wrap.insertBefore(h('div', { class: 'pfg-row', style: 'margin-top:6px' }, [btn('Generate GUID', 'pfg-btn-small', function () {
        var url = (m.feedUrl || '').trim(), fromUrl = Core.isHttpsUrl(url);
        m.guid = fromUrl ? Core.guidForUrl(url) : Core.randomGuid();
        fields.guid.input.value = m.guid; fields.guid.autoGuid = fromUrl;
        guidStatus.textContent = fromUrl ? 'Made from your feed URL (the standard way).' : 'No feed URL yet, so this is a random GUID. Keep it: if you move the feed later, use the same GUID.';
        changed();
      }), guidStatus]), fields.guid.err);
    }
    var npubField = field('Include npub in the feed? (optional)', 'npub', { wide: true, hint: 'Public Nostr key only (starts with npub). Never paste a secret key (nsec).' });
    // "Get your npub": from the signed-in account, or by asking a signer for its public key (nothing is saved).
    var npubStatus = h('span', { class: 'pfg-hint', 'aria-live': 'polite' });
    function setNpub(npub) { m.npub = npub; fields.npub.input.value = npub; changed(); }
    function getNpub() {
      var s = ctx.host && ctx.host.getSession ? ctx.host.getSession() : null;
      if (s && s.npub) { setNpub(s.npub); npubStatus.textContent = 'Filled in from your signed-in account.'; return; }
      if (ctx.getNpub) { ctx.getNpub(function (npub) { setNpub(npub); npubStatus.textContent = 'Filled in from your signer.'; }); return; }
      npubStatus.textContent = 'This page cannot connect to a signer. Copy your npub (it starts with npub1) from your Nostr app and paste it above.';
    }
    // Not offered with a key kept in this browser: that key is not a lasting identity, so its npub does not belong in a feed.
    // Checked again whenever the sign-in changes, as the form can be open before anyone signs in.
    var npubRow = h('div', { class: 'pfg-row', style: 'margin-top:6px' }, [btn('Get your npub', 'pfg-btn-small', getNpub), npubStatus]);
    function browserKeySignedIn() {
      var s = ctx.host && ctx.host.getSession ? ctx.host.getSession() : null;
      return !!ctx.paymentsLocked || !!(s && s.kind === 'browser');
    }
    function syncNpubRow() { npubRow.style.display = browserKeySignedIn() ? 'none' : ''; }
    syncNpubRow();
    if (ctx.host && ctx.host.on) ctx.host.on('session', syncNpubRow);
    fields.npub.wrap.insertBefore(npubRow, fields.npub.input.nextSibling);
    // The old "Identity and links" section is gone: the npub follows the contact email, the rest follows it in Basics.
    basicsGrid.appendChild(npubField);
    identityKids.forEach(function (k) { basicsGrid.appendChild(k); });

    /* payments */
    function renderRecipients() {
      clear(recipsEl);
      m.value.recipients.forEach(function (r, i) {
        var base = 'value.recipients.' + i;
        var item = h('div', { class: 'pfg-item' }, [
          h('div', { class: 'pfg-item-head' }, [h('strong', { text: 'Recipient ' + (i + 1) }), btn('Remove', 'pfg-btn-small pfg-btn-danger', function () { m.value.recipients.splice(i, 1); renderRecipients(); changed(); })]),
          h('div', { class: 'pfg-grid' }, [
            field('Name', base + '.name'),
            field('Type', base + '.type', { select: ['lnaddress', 'node'], onchange: function () { renderRecipients(); } }),
            field(r.type === 'node' ? 'Node public key (66 hex)' : 'Lightning address', base + '.address', { placeholder: r.type === 'node' ? '' : 'name@domain.com' }),
            field('Split (%)', base + '.split', { type: 'number' }),
            r.type === 'node' ? field('Custom key (optional)', base + '.customKey') : null,
            r.type === 'node' ? field('Custom value (optional)', base + '.customValue') : null,
          ].filter(Boolean)),
        ]);
        recipsEl.appendChild(item);
      });
      updateTotal();
    }
    function updateTotal() {
      var t = 0; m.value.recipients.forEach(function (r) { t += parseInt(r.split, 10) || 0; });
      var need = 100 - pTotal();
      if (!m.value.recipients.length) { totalEl.textContent = 'No payment recipients: your feed will have no payment block. This section is optional.'; totalEl.className = 'pfg-total'; return; }
      totalEl.textContent = 'Your recipients total ' + t + '% of ' + need + '%' + (pTotal() ? ' (support for the developers takes ' + pTotal() + '%)' : '') + '.';
      totalEl.className = 'pfg-total ' + (t === need ? 'pfg-good' : 'pfg-bad');
    }
    /* ---------- "Support the developers (optional)": editable split per configured recipient ---------- */
    var supportEl = h('div', { class: 'pfg-support' });
    function renderSupport() {
      clear(supportEl);
      if (!platform.length) return;
      supportEl.appendChild(h('h4', { class: 'pfg-subhead', text: 'Support the developers (optional)' }));
      supportEl.appendChild(h('p', { class: 'pfg-hint', text: 'These projects each get a small share of what is paid to your feed. Change a share, or set it to 0 to leave one out. They only apply once you have added your own payment recipient above.' }));
      m.support.forEach(function (row, i) {
        var p = platform.filter(function (x) { return String(x.address).toLowerCase() === String(row.address).toLowerCase(); })[0] || { name: row.address, address: row.address };
        var id = 'pfg-support-' + i;
        var inp = h('input', { id: id, type: 'number', min: '0', max: '99', step: '1', style: 'width:5em', 'aria-describedby': id + '-err' });
        inp.value = row.split;
        var err = h('div', { class: 'pfg-error', id: id + '-err' });
        inp.addEventListener('input', function () { row.split = inp.value === '' ? '' : parseInt(inp.value, 10); updateTotal(); changed(); });
        var wrap = h('div', { class: 'pfg-support-row' }, [h('div', { class: 'pfg-item-head' }, [
          h('label', { for: id }, [h('strong', { text: p.name }), ' ', h('span', { class: 'pfg-hint pfg-mono', text: p.address })]),
          h('span', {}, [inp, ' %']),
        ]), err]);
        fields['support.' + i + '.split'] = { wrap: wrap, err: err, input: inp };
        supportEl.appendChild(wrap);
      });
    }
    /* releases */
    function copyText(t, done) { copyTextTo(h, t, done); }
    function roleChips(r) {
      var all = (cfg.personFeeds && cfg.companyRelTokens ? cfg.companyRelTokens : (cfg.relTokens || [])).slice(); // when person feeds are offered, a company feed shows company roles (people use a person feed)
      (r.rel || []).forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); });
      var groups = Core.splitRoles(all);
      function chipBox(tokens, label) {
        var box = h('div', { class: 'pfg-chips', role: 'group', 'aria-label': label });
        tokens.forEach(function (t) {
          var c = h('button', { type: 'button', class: 'pfg-chip', 'aria-pressed': r.rel.indexOf(t) >= 0 ? 'true' : 'false', text: t });
          c.addEventListener('click', function () {
            var ix = r.rel.indexOf(t);
            if (ix >= 0) r.rel.splice(ix, 1); else r.rel.push(t);
            c.setAttribute('aria-pressed', ix >= 0 ? 'false' : 'true');
            refreshReleaseHelp(r); changed();
          });
          box.appendChild(c);
        });
        return box;
      }
      var wrap = h('div', {}, [chipBox(groups.main, 'Roles')]);
      if (groups.other.length) { wrap.appendChild(h('div', { class: 'pfg-subhead', text: 'Other roles' })); wrap.appendChild(chipBox(groups.other, 'Other roles')); }
      return wrap;
    }
    /** Person feeds: the roles you are credited as on this release (the credit text for its owner is built from these). */
    function personRoleChips(r) {
      if (!Array.isArray(r.roles)) r.roles = [];
      var all = (cfg.personRoles || []).map(function (x) { return x.role; });
      r.roles.forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); });
      var box = h('div', { class: 'pfg-chips', role: 'group', 'aria-label': 'Your roles on this release' });
      all.forEach(function (t) {
        var c = h('button', { type: 'button', class: 'pfg-chip', 'aria-pressed': r.roles.indexOf(t) >= 0 ? 'true' : 'false', text: t });
        c.addEventListener('click', function () {
          var ix = r.roles.indexOf(t);
          if (ix >= 0) r.roles.splice(ix, 1); else r.roles.push(t);
          c.setAttribute('aria-pressed', ix >= 0 ? 'false' : 'true'); changed();
        });
        box.appendChild(c);
      });
      return box;
    }
    function statusNote(r) { var st = ui.get(r) || {}; return releaseStatusNote(note, st.status, st.info, isPerson ? 'Ask its owner to add you to their release feed.' : 'Use the release list on My feed to send its owner the details.', isPerson ? 'person' : ''); }
    function refreshReleaseHelp(r) {
      var el = r._helpEl; if (!el) return;
      var st = ui.get(r) || {};
      if (isPerson) { clear(el); var pn = statusNote(r); if (pn) el.appendChild(pn); return; }
      if (st.info && st.xml) { var i2 = Core.inspectReleaseFeed(st.xml, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer }, m.guid, r.rel); st.info = i2; st.status = i2.status; }
      clear(el);
      var sn = statusNote(r); if (sn) el.appendChild(sn);
      el.appendChild(h('p', { class: 'pfg-hint', text: 'To send details to the release owner, use the release list on My feed.' }));
    }
    function relTitleText(r, i) { var a = (ui.get(r) || {}).artist; return (r.title || 'Release ' + (i + 1)) + (a ? ' by ' + a : ''); }
    function isPopulated(r) { return Core.isUuid(r.feedGuid || '') && Core.isHttpsUrl(r.feedUrl || ''); }
    /** Releases added from a credit invitation: read their feed once the item is drawn. */
    var autoRead = new Set();
    function creditOption() {
      var c = ctx.getCredit ? ctx.getCredit() : ctx.credit;
      if (!c || !c.guid) return null;
      var have = m.releases.some(function (o) { return o.feedGuid && o.feedGuid.toLowerCase() === c.guid.toLowerCase(); });
      if (have) { if (ctx.creditInFeed) ctx.creditInFeed(); return null; }
      var label = c.title + (c.artist ? ' by ' + c.artist : '');
      return h('div', { class: 'pfg-note pfg-note-ok pfg-credit-option' }, [
        h('div', { class: 'pfg-row' }, [
          h('span', { text: 'Invited: ' + label }),
          h('span', { class: 'pfg-spacer' }),
          btn('Add ' + label, 'pfg-btn-primary pfg-btn-small', function () {
            var r = { feedGuid: c.guid, feedUrl: c.feedUrl || '', medium: (cfg.mediums || []).indexOf(c.medium) >= 0 ? c.medium : 'music', title: c.title, feedImg: c.image || '', rel: (c.roles || []).slice(), attrs: {} };
            m.releases.unshift(r); openRel = r;
            ui.set(r, { artist: c.artist || '', msg: c.feedUrl ? null : ['warn', 'Music Index did not give this release\'s feed address. Paste the feed\'s https address in the search box to finish adding it.'] });
            if (c.feedUrl) autoRead.add(r);
            renderReleases(); changed();
          }),
        ]),
      ]);
    }
    /** Show one release in full and fold every other one (like the sections of the editor). */
    function openOnly(r) { openRel = r; relFolds.forEach(function (f) { f.set(f.r !== r); }); }
    function renderReleases() {
      clear(releasesEl);
      relFolds = [];
      var co = creditOption(); if (co) releasesEl.appendChild(co);
      if (!m.releases.length) releasesEl.appendChild(h('p', { class: 'pfg-hint', text: 'No releases yet. Add the albums, singles or shows you are involved in.' }));
      m.releases.forEach(function (r, i) {
        var base = 'releases.' + i;
        r.rel = r.rel || [];
        var helpEl = h('div'); Object.defineProperty(r, '_helpEl', { value: helpEl, enumerable: false, configurable: true, writable: true });
        var pop = isPopulated(r);
        var pasteMsg = h('div', { 'aria-live': 'polite' });
        var st0 = ui.get(r); if (st0 && st0.msg) pasteMsg.appendChild(note(st0.msg[0], st0.msg[1]));
        var searchIn = h('input', { type: 'search', id: 'pfg-s-' + i, placeholder: 'Search Music Index by album, track or artist, or paste a feed address', autocomplete: 'off', 'aria-label': 'Search Music Index by name, or paste a feed address' });
        var searchOut = h('div', { 'aria-live': 'polite' });
        function say(kind, text) { var st = ui.get(r) || {}; st.msg = text ? [kind, text] : null; ui.set(r, st); clear(pasteMsg); if (text) pasteMsg.appendChild(note(kind, text)); }
        function post(url, body) {
          return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
            .then(function (res) { return res.json().catch(function () { return null; }).then(function (d) { if (!res.ok) throw new Error((d && d.message) || 'Request failed (' + res.status + ').'); return d; }); });
        }
        /** Read a release feed from its https address (fetched by the server), fill the release in and check the link back. */
        function readFeed(text) {
          text = String(text || '').trim();
          if (!/^https:\/\/\S+$/i.test(text)) { say('bad', 'Feed addresses must start with https://.'); return Promise.resolve(); }
          var isUrl = true;
          say('', 'Fetching the feed…');
          return post(cfg.urls.lookupFeed, { url: text }).then(function (d) { return d.xml; }).then(function (xml) {
            var dom = { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer };
            var info = isPerson ? Core.inspectPersonCredit(xml, dom, m.guid, hosted && hosted.url, m.title) : Core.inspectReleaseFeed(xml, dom, m.guid, r.rel, m.title);
            if (info.error) throw new Error(info.error);
            if (info.guid) r.feedGuid = info.guid;
            if (info.title) r.title = info.title;
            if (info.feedUrl) r.feedUrl = info.feedUrl; else if (isUrl) r.feedUrl = text;
            if (info.feedImg) r.feedImg = info.feedImg;
            if (info.medium && (cfg.mediums || []).indexOf(info.medium) >= 0) r.medium = info.medium;
            var prev = ui.get(r) || {};
            // Roles this release feed already gives our feed are selected by default (only when none were chosen yet).
            if (!isPerson && info.theirRel.length && !(r.rel && r.rel.length)) r.rel = info.theirRel.slice();
            var artist = info.artist || (info.artistUrl ? '' : (prev.artist || info.person));
            ui.set(r, { info: info, status: info.status, xml: xml, msg: null, artist: artist });
            renderReleases(); changed();
            if (!artist && info.artistUrl) {
              // the artist's publisher feed: read its title; if that fails use the Music Index artist or the first person tag
              post(cfg.urls.lookupFeed, { url: info.artistUrl }).then(function (d) { return Core.channelTitle(d.xml, dom); }).catch(function () { return ''; }).then(function (t) {
                var st = ui.get(r); if (!st) return;
                st.artist = t || prev.artist || info.person || '';
                if (st.artist) { renderReleases(); }
              });
            }
          }).catch(function (e) { say('bad', e.message); });
        }
        function sameUrl(a, b) { return String(a || '').trim().replace(/\/+$/, '').toLowerCase() === String(b || '').trim().replace(/\/+$/, '').toLowerCase(); }
        function runSearch() {
          var q = searchIn.value.trim(); clear(searchOut);
          var isUrl = /^https?:\/\/\S+$/i.test(q);
          if (isUrl && !/^https:\/\//i.test(q)) { searchOut.appendChild(note('warn', 'Feed addresses must start with https://.')); return; }
          if (q.length < 2) { searchOut.appendChild(note('warn', 'Type at least 2 characters.')); return; }
          searchOut.appendChild(note('', isUrl ? 'Looking up that feed address in Music Index…' : 'Searching…'));
          post(cfg.urls.lookupSearch, { q: q }).then(function (d) {
            clear(searchOut);
            var list = d.results || [];
            if (isUrl) {
              // A feed address: use the Music Index release whose feed address matches exactly, otherwise read the feed itself.
              var exact = list.filter(function (x) { return sameUrl(x.feedUrl, q); })[0];
              if (exact) { pick(exact); return; }
              readFeed(q); return;
            }
            if (!list.length) { searchOut.appendChild(note('warn', 'No releases found. Try other words, or paste the feed address instead.')); return; }
            var ul = h('div', { class: 'pfg-results', role: 'list' });
            list.forEach(function (x) {
              ul.appendChild(h('button', { type: 'button', class: 'pfg-result', role: 'listitem', onclick: function () { pick(x); } }, [
                h('strong', { text: x.title }), h('span', { class: 'pfg-hint', text: x.artist ? ' · ' + x.artist : '' }),
              ]));
            });
            searchOut.appendChild(ul);
          }).catch(function (e) {
            clear(searchOut);
            if (isUrl) { readFeed(q); return; } // Music Index could not be asked: read the feed directly
            searchOut.appendChild(note('bad', e.message));
          });
        }
        function pick(x) {
          var dupe = m.releases.some(function (o) { return o !== r && o.feedGuid && o.feedGuid.toLowerCase() === x.guid.toLowerCase(); });
          if (dupe) { clear(searchOut); searchOut.appendChild(note('warn', 'That release is already in your list.')); return; }
          r.feedGuid = x.guid; r.title = x.title;
          if (x.image) r.feedImg = x.image;
          if (x.feedUrl) r.feedUrl = x.feedUrl;
          if (x.medium && (cfg.mediums || []).indexOf(x.medium) >= 0) r.medium = x.medium;
          ui.set(r, { artist: x.artist || '', msg: x.feedUrl ? null : ['warn', 'Music Index did not give this release\'s feed address. Paste the feed\'s https address in the search box to finish adding it.'] });
          if (x.feedUrl) { renderReleases(); changed(); readFeed(x.feedUrl); } else { renderReleases(); changed(); }
        }
        searchIn.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); runSearch(); } });
        // Feed details (title, type, GUID, feed URL, cover image) are grouped and hidden until asked for.
        var artistIn = h('input', { id: 'pfg-f-releases-' + i + '-artist', type: 'text', autocomplete: 'off', placeholder: 'Not found in the feed' });
        artistIn.value = (ui.get(r) || {}).artist || ''; artistIn.setAttribute('readonly', '');
        var detailsGrid = h('div', { class: 'pfg-grid', id: 'pfg-details-' + i, hidden: !showDet.has(r) }, [
          h('div', { class: 'pfg-field pfg-wide' }, [h('label', { for: artistIn.id, text: 'Artist' }), artistIn, h('div', { class: 'pfg-hint', text: 'Read from the release feed. Shown in the heading; not saved in your feed.' })]),
          field('Title', base + '.title', { readonly: true }),
          field('Type', base + '.medium', { select: cfg.mediums || ['music'], readonly: true }),
          field('Feed GUID', base + '.feedGuid', { wide: true, readonly: true }),
          field('Feed URL', base + '.feedUrl', { type: 'url', wide: true, readonly: true }),
          field('Cover image URL', base + '.feedImg', { type: 'url', wide: true, readonly: true }),
        ]);
        var detailsToggle = btn('', 'pfg-btn-small', function () { setDetails(!showDet.has(r)); });
        detailsToggle.setAttribute('aria-controls', 'pfg-details-' + i);
        function setDetails(on) { if (on) showDet.add(r); else showDet.delete(r); detailsGrid.hidden = !on; detailsToggle.textContent = on ? 'Hide feed details' : 'Show feed details'; detailsToggle.setAttribute('aria-expanded', on ? 'true' : 'false'); }
        setDetails(showDet.has(r));
        var removeBtn = btn('Remove', 'pfg-btn-small pfg-btn-danger', function () { ui.delete(r); relEls.delete(r); m.releases.splice(i, 1); renderReleases(); changed(); });
        // The badge shows whether this release's own feed links back to ours (checked once when a saved feed is opened).
        var st1 = ui.get(r) || {};
        var autoCheck = pop && hosted && hosted.id && !st1.status && !st1.checking && !st1.checked && !autoRead.has(r);
        if (autoCheck) { st1.checking = true; ui.set(r, st1); }
        var badgeEl = h('span', { class: 'pfg-rel-badge' }, [releaseBadge(h, st1.status || (st1.checking ? 'checking' : 'unknown'), isPerson ? 'person' : '')]);
        var titleEl = h('strong', { class: 'pfg-fold-title', text: relTitleText(r, i), onclick: function () { foldBtn.click(); } });
        relEls.set(r, { badge: badgeEl, title: titleEl, artist: artistIn, idx: i });
        ['title', 'medium', 'feedGuid', 'feedUrl', 'feedImg'].forEach(function (k) { if (fields[base + '.' + k]) fields[base + '.' + k].reveal = function () { setDetails(true); }; });
        var foldBtn = btn('', 'pfg-arrow', function () { if (openRel === r) { openRel = null; setFold(true); } else { openOnly(r); try { item.scrollIntoView({ block: 'start' }); } catch (e) { /* not essential */ } } });
        foldBtn.setAttribute('aria-controls', 'pfg-relbody-' + i);
        function setFold(on) { bodyEl.hidden = !!on; foldBtn.textContent = on ? '\u25B8' : '\u25BE'; foldBtn.setAttribute('aria-label', on ? 'Expand release' : 'Collapse release'); foldBtn.setAttribute('aria-expanded', on ? 'false' : 'true'); }
        relFolds.push({ r: r, set: setFold });
        var bodyEl = h('div', { class: 'pfg-item-body', hidden: openRel !== r, id: 'pfg-relbody-' + i }, [
          h('div', { hidden: pop }, [
            h('div', { class: 'pfg-row' }, [searchIn, btn('Search', 'pfg-btn-small', runSearch)]),
            h('div', { class: 'pfg-hint', text: 'Search by name or paste the feed url above.' }),
            searchOut,
            pasteMsg,
          ]),
          h('div', { hidden: !pop }, [h('div', { class: 'pfg-row' }, [removeBtn, detailsToggle]), detailsGrid]),
          isPerson ? null : h('div', { class: 'pfg-field', hidden: !pop }, [h('span', { class: 'pfg-label', text: 'Your role on this release' }), roleChips(r), h('div', { class: 'pfg-hint', text: 'Pick every role that applies. The release feed must list the same roles.' }), h('div', { class: 'pfg-error', id: 'pfg-rel-err-' + i })]),
          isPerson ? h('div', { class: 'pfg-field', hidden: !pop }, [h('span', { class: 'pfg-label', text: 'Your role on this release' }), personRoleChips(r), h('div', { class: 'pfg-hint', text: 'Pick every role that applies. Nothing about roles is written to your feed: the release owner adds you to their feed, and My feed gives you the text to send them.' }), h('div', { class: 'pfg-error', id: 'pfg-rel-err-' + i })]) : null,
          h('div', { hidden: !pop }, [helpEl]),
        ]);
        var item = h('div', { class: 'pfg-item' }, [
          h('div', { class: 'pfg-item-head pfg-rel-head' }, [
            foldBtn,
            /^https:\/\//i.test(r.feedImg || '') ? h('img', { class: 'pfg-thumb', src: r.feedImg, alt: 'Cover art for ' + (r.title || 'this release'), width: 40, height: 40, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.hidden = true; } }) : null,
            titleEl,
            i > 0 ? btn('Up', 'pfg-btn-small', function () { m.releases.splice(i - 1, 0, m.releases.splice(i, 1)[0]); renderReleases(); changed(); }) : null,
            i < m.releases.length - 1 ? btn('Down', 'pfg-btn-small', function () { m.releases.splice(i + 1, 0, m.releases.splice(i, 1)[0]); renderReleases(); changed(); }) : null,
            pop ? badgeEl : removeBtn,
          ]),
          bodyEl,
        ]);
        item._expand = function () { openOnly(r); };
        setFold(openRel !== r);
        fields[base + '.rel'] = { wrap: item, err: item.querySelector('#pfg-rel-err-' + i) };
        fields[base + '.roles'] = fields[base + '.rel'];
        releasesEl.appendChild(item);
        refreshReleaseHelp(r);
        if (autoRead.has(r)) { autoRead.delete(r); readFeed(r.feedUrl); }
        if (autoCheck) {
          checkRelease(cfg, r, m.guid, m.title, isPerson ? { url: m.feedUrl || (hosted && hosted.url) || '' } : null).then(function (res) {
            var st = ui.get(r) || {}; st.checking = false; st.checked = true;
            if (res.status !== 'unknown') { st.info = res.info; st.status = res.status; st.xml = res.xml; if (res.artist && !st.artist) st.artist = res.artist; }
            ui.set(r, st);
            var e = relEls.get(r); if (!e || m.releases.indexOf(r) < 0) return;
            clear(e.badge); e.badge.appendChild(releaseBadge(h, st.status || 'unknown', isPerson ? 'person' : ''));
            e.title.textContent = relTitleText(r, e.idx);
            if (st.artist && !e.artist.value) e.artist.value = st.artist;
            refreshReleaseHelp(r);
          });
        }
      });
    }
    if (ctx.onCredit) ctx.onCredit(function () { renderReleases(); });
    // Person feeds: a Links screen between Basics and Credits (profile links, written as atom:link rel="me").
    var linksSection = null;
    if (isPerson) {
      var linksField = field('Your profile links', 'links', { textarea: true, rows: 6, wide: true, placeholder: 'https://', hint: 'One https:// address per line, up to 20: your social profiles, a Nostr profile page, Wikipedia and so on. Apps that support it can check each link against the profile page; this tool does not claim a link is verified.' });
      fields.links.input.value = (Array.isArray(m.links) ? m.links : []).join('\n');
      linksSection = section('Links', false, [linksField], true);
    }
    var releases = section(isPerson ? 'Credits' : 'Releases', false, [
      h('p', { class: 'pfg-hint', text: isPerson ? 'Albums and singles you are credited on. Your roles are written in each release\'s own feed, not here: the release owner adds you to their feed.' : 'Albums, singles and shows you published or worked on. Each one is confirmed when its own feed links back to this feed.' }),
      releasesEl,
      h('div', { class: 'pfg-row' }, [btn('Add release', 'pfg-btn-primary pfg-btn-small', function () {
        var nr = { feedGuid: '', feedUrl: '', medium: 'music', title: '', feedImg: '', rel: [], attrs: {} };
        m.releases.push(nr); openRel = nr;
        renderReleases(); changed();
        var items = releasesEl.querySelectorAll('.pfg-item'); try { items[items.length - 1].scrollIntoView({ block: 'start' }); } catch (e) { /* not essential */ }
      })]),
    ], true);

    /* receiving payment (below Releases, 2026-11-24) */
    var lockNote = h('div', { class: 'pfg-note' }, [
      'Payments are not supported when you sign in with a key kept in this browser. To set up payments, use a signer app or a browser extension.',
    ]);
    var payments = ctx.paymentsLocked ? section('Receiving payment', false, [lockNote]) : section('Receiving payment', false, [
      h('p', { class: 'pfg-hint', text: 'Optional. Who receives value (streaming sats and boosts) sent to this feed. If you add anyone, the splits must add up to the total shown.' }),
      h('div', { class: 'pfg-grid' }, [field('Payment method', 'value.method', { select: ['lnaddress', 'keysend'] }), field('Suggested amount', 'value.suggested', { hint: 'Plain decimal, for example 0.000033333.' })]),
      recipsEl, totalEl,
      h('div', { class: 'pfg-row' }, [btn('Add recipient', 'pfg-btn-small', function () {
        if (m.value.recipients.length >= 10) return;
        m.value.recipients.push(Core.emptyRecipient(0)); renderRecipients(); changed();
      })]),
      supportEl,
    ]);
    if (hosted && !ctx.paymentsLocked) payments.insertBefore(note('', 'Changing who gets paid needs a fresh approval from your signer when you save.'), payments.children[1]);

    /* actions */
    var actions = h('div', { class: 'pfg-row' });
    var saveBtn, dlBtn, cpBtn;
    if (hosted) {
      saveBtn = btn(hosted.id ? 'Save' : 'Save and publish', 'pfg-btn-primary', save);
      actions.appendChild(saveBtn);
    } else {
      dlBtn = btn('Download XML', 'pfg-btn-primary', download);
      cpBtn = btn('Copy XML', '', function () { var r = build(); if (r) copyText(r.xml, function () { cpBtn.textContent = 'Copied'; setTimeout(function () { cpBtn.textContent = 'Copy XML'; }, 1500); }); });
      actions.appendChild(dlBtn); actions.appendChild(cpBtn);
    }
    actions.appendChild(btn(hosted ? 'Back' : 'Start over', '', function () { if (!hosted || !dirty || window.confirm('Leave without saving?')) ctx.back(); }));

    /* notes from import */
    var kept = [];
    if (ctx.importNotes && ctx.importNotes.length) kept.push(note('', h('div', {}, [h('strong', { text: 'About your imported feed' }), h('ul', {}, ctx.importNotes.map(function (t) { return h('li', { text: t }); }))])));

    /* ---------- validation / refresh ---------- */
    function showErrors(errs) {
      // Unfilled releases hide their fields, so report them as one clear message instead.
      var told = {};
      errs = errs.reduce(function (acc, e) {
        var mt = /^releases\.(\d+)\./.exec(e.path);
        if (mt && m.releases[+mt[1]] && !isPopulated(m.releases[+mt[1]])) {
          if (!told[mt[1]]) { told[mt[1]] = true; acc.push({ path: 'releases.' + mt[1], message: 'Release ' + (+mt[1] + 1) + ' is not filled in yet. Search Music Index or paste its feed address, or remove it.' }); }
          return acc;
        }
        acc.push(/^links\./.test(e.path) ? { path: 'links', message: e.message } : e); return acc;
      }, []);
      Object.keys(fields).forEach(function (k) { var f = fields[k]; if (f.err) f.err.textContent = ''; if (f.wrap) f.wrap.classList.remove('pfg-invalid'); });
      if (fields.slug) fields.slug.err.textContent = slugMsg;
      var loose = [];
      errs.forEach(function (e) {
        var f = fields[e.path];
        if (f && f.err && !f.err.textContent) { f.err.textContent = e.message; f.wrap.classList.add('pfg-invalid'); if (f.reveal) f.reveal(); } else loose.push(e);
      });
      clear(summaryErr); clear(summaryErrBottom);
      [summaryErr, summaryErrBottom].forEach(function (box) {
        if (loose.length) box.appendChild(note('bad', h('ul', {}, loose.map(function (e) { return h('li', { text: e.message }); }))));
      });
    }
    // Title and Description must be filled in before leaving Basics.
    function basicsGate() {
      var bad = clean().errors.filter(function (e) { return e.path === 'title' || e.path === 'description' || e.path === 'ownerEmail'; });
      if (!bad.length) return true;
      showErrors(bad);
      var f = fields[bad[0].path]; if (f && f.input && f.input.focus) f.input.focus();
      return false;
    }
    // Bring the first problem into view: open the section it is in, focus the field and scroll to it. With no field
    // to point at (a general message), scroll to the message instead.
    function revealError(errs) {
      var first = errs && errs.length ? fields[errs[0].path] : null;
      var rit = first && first.wrap && first.wrap.closest ? first.wrap.closest('.pfg-item') : null;
      if (rit && rit._expand) rit._expand();
      var sec = first && first.wrap && first.wrap.closest ? first.wrap.closest('.pfg-section') : null;
      if (sec) showScreen(sec);
      if (first && first.input && first.input.focus) { try { first.input.focus({ preventScroll: true }); } catch (e) { first.input.focus(); } }
      var target = first && first.wrap ? first.wrap : (summaryErr.firstChild ? summaryErr : banner);
      setTimeout(function () { try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* not essential */ } }, 0);
    }
    function revealSlug() {
      if (slugInputs) slugInputs.style.display = '';
      var sec = fields.slug.wrap.closest ? fields.slug.wrap.closest('.pfg-section') : null;
      if (sec) showScreen(sec);
      fields.slug.input.focus(); setTimeout(function () { try { fields.slug.wrap.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* not essential */ } }, 0);
    }
    function build() {
      var r = clean();
      if (r.errors.length) {
        showErrors(r.errors);
        revealError(r.errors);
        return null;
      }
      return { model: r.model, xml: Core.buildXml(r.model, Core.activePlatform(platform, r.model.support), Date.now()) };
    }
    function refresh() {
      var r = clean();
      showErrors(hosted && !hosted.id && !SLUG_RE.test(slug) ? r.errors.filter(function (e) { return e.path !== 'guid' && e.path !== 'feedUrl'; }) : r.errors);
      updateTotal();
      clear(lintEl);
      var w = Core.lint(r.model);
      if (w.length) lintEl.appendChild(note('warn', h('ul', {}, w.map(function (t) { return h('li', { text: t }); }))));
      if (!hosted) ctx.saveDraft(m);
    }
    function changed(fromProfile) { if (!fromProfile) dirty = true; clearTimeout(timer); timer = setTimeout(refresh, 250); }

    /* ---------- actions ---------- */
    function fileName() {
      var last = (m.feedUrl || '').split('?')[0].split('/').filter(Boolean).pop() || '';
      return /\.xml$/i.test(last) ? last : 'publisher.xml';
    }
    function download() {
      setBanner();
      var r = build(); if (!r) { setBanner('bad', FIX_MSG); return; }
      var blob = new Blob([r.xml], { type: 'application/rss+xml' });
      var a = h('a', { href: URL.createObjectURL(blob), download: fileName() });
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      setBanner('ok', 'Downloaded ' + fileName() + '. Upload it to ' + (m.feedUrl || 'your web server') + '.');
      ctx.clearDraft();
    }
    // msg is text, or a function that builds the content (called once for each place the message is shown).
    function setBanner(kind, msg) {
      clear(banner); clear(bannerBottom);
      if (!msg) return;
      [banner, bannerBottom].forEach(function (box) { box.appendChild(note(kind, typeof msg === 'function' ? msg() : msg)); });
    }
    // Warn before a save removes data this plugin cannot keep (for example tags in a feed that was already on the server).
    function confirmDropped(proceed) {
      var items = hosted.dropped;
      var overlay = h('div', { class: 'pfg-app pfg-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Data that will be removed' });
      var detail = h('div', { class: 'pfg-dropped-detail' }, items.map(function (it) {
        return h('div', {}, [h('strong', { text: it.what }), h('pre', { class: 'pfg-mono', text: it.xml })]);
      }));
      detail.hidden = true;
      var toggle = btn('Show what will be removed', '', function () { detail.hidden = !detail.hidden; toggle.textContent = detail.hidden ? 'Show what will be removed' : 'Hide what will be removed'; });
      function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); document.removeEventListener('keydown', onKey); }
      function onKey(ev) { if (ev.key === 'Escape') close(); }
      document.addEventListener('keydown', onKey);
      overlay.appendChild(h('div', { class: 'pfg-modal' }, [
        h('h2', { text: 'Some data will be removed' }),
        h('p', { text: 'This feed contains ' + items.length + (items.length === 1 ? ' item' : ' items') + ' this plugin does not support. Saving will remove ' + (items.length === 1 ? 'it' : 'them') + ' from the feed file.' }),
        toggle, detail,
        h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [btn('Save anyway', 'pfg-btn-primary', function () { close(); proceed(); }), btn('Cancel', '', close)]),
      ]));
      document.body.appendChild(overlay);
    }
    function needRelease() {
      var overlay = h('div', { class: 'pfg-app pfg-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add a release first' });
      function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); document.removeEventListener('keydown', onKey); var rs = sectionList.filter(function (d) { return screenTitle(d) === 'Releases'; })[0]; if (rs) goTo(rs); }
      function onKey(ev) { if (ev.key === 'Escape') close(); }
      document.addEventListener('keydown', onKey);
      var ok = btn('OK', 'pfg-btn-primary', close);
      overlay.appendChild(h('div', { class: 'pfg-modal' }, [h('p', { text: 'You need to add a release that you have worked on first.' }), h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [ok])]));
      document.body.appendChild(overlay);
      ok.focus();
    }
    // A new feed is saved only once its contact address has been proved: a one-time code is emailed and typed in here.
    var pendingCode = '';
    function askEmailCode(email, firstError, cb) {
      var overlay = h('div', { class: 'pfg-app pfg-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Check your email address' });
      var msg = h('p', { role: 'status' }), err = h('p', { class: 'pfg-error', role: 'alert' });
      var input = h('input', { type: 'text', id: 'pfg-email-code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '6-digit code', 'aria-label': 'Code from your email' });
      function onKey(ev) { if (ev.key === 'Escape') close(); }
      function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); document.removeEventListener('keydown', onKey); }
      document.addEventListener('keydown', onKey);
      function sendCode() {
        msg.textContent = 'Sending a code to ' + email + '\u2026'; err.textContent = '';
        ctx.host.sendEmailCode(email).then(function () { msg.textContent = 'We emailed a 6-digit code to ' + email + '. Enter it to save your feed. It works once and expires in 15 minutes.'; input.focus(); })
          .catch(function (e) { msg.textContent = ''; err.textContent = e.message; });
      }
      var go = btn('Save feed', 'pfg-btn-primary', function () {
        var c = input.value.replace(/\s+/g, '');
        if (!/^\d{6}$/.test(c)) { err.textContent = 'Enter the 6-digit code from the email.'; return; }
        close(); cb(c);
      });
      var again = btn('Send a new code', 'pfg-btn-small', sendCode), cancel = btn('Cancel', 'pfg-btn-small', close);
      overlay.appendChild(h('div', { class: 'pfg-modal' }, [h('h2', { text: 'Check your email address' }), msg, input, err, h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [go, again, cancel])]));
      document.body.appendChild(overlay);
      if (firstError) { msg.textContent = 'Enter the code we emailed to ' + email + ', or ask for a new one.'; err.textContent = firstError; input.focus(); } else sendCode();
    }
    function save() {
      if (saving) return;
      var r = clean();
      // "Your name / Business name" is validated first: the feed name is made from it, so its problems come before
      // the feed name (web address) is looked at.
      var slugBad = hosted && !hosted.id && !SLUG_RE.test(slug);
      // While the feed name is not usable yet, errors about its own address are noise (refresh() hides them too).
      var errs = slugBad ? r.errors.filter(function (e) { return e.path !== 'guid' && e.path !== 'feedUrl'; }) : r.errors;
      if (errs.length) { showErrors(errs); setBanner('bad', FIX_MSG); revealError(errs); return; }
      if (slugBad) { slugMsg = 'Choose a valid feed name first.'; showErrors([]); revealSlug(); return; }
      // A saved feed with no release in it is not much use: ask for one first (after any problems with the fields above).
      if (hosted && !m.releases.some(isPopulated)) { needRelease(); return; }
      if (hosted && hosted.dropped && hosted.dropped.length && !hosted.dropOk) { confirmDropped(function () { hosted.dropOk = true; save(); }); return; }
      var newEmail = String(r.model.ownerEmail || '').trim().toLowerCase();
      if (hosted && !pendingCode && ctx.host.sendEmailCode && (!hosted.id || (newEmail && newEmail !== savedEmail))) { askEmailCode(r.model.ownerEmail, '', function (c) { pendingCode = c; save(); }); return; }
      saving = true; saveBtn.disabled = true; dirty = false; setBanner('', 'Saving… your signer may ask you to confirm.'); // edits made while saving set it again
      var p = hosted.id ? ctx.host.updateFeed(hosted.id, r.model, pendingCode) : ctx.host.createFeed(slug, r.model, pendingCode);
      pendingCode = ''; // a code works once
      p.then(function (res) {
        savedEmail = String(r.model.ownerEmail || '').trim().toLowerCase();
        hosted.id = res.id; hosted.slug = res.slug; hosted.status = res.status; hosted.url = res.url;
        hosted.dropped = []; hosted.dropOk = false; // the file now holds only what this plugin supports
        saveBtn.textContent = 'Save';
        setBanner('', '');
        ctx.back(); // saved: back to My feed
      }).catch(function (e) {
        dirty = true; // not saved
        if (e.code === 'pfg_email_code' || e.code === 'pfg_email_code_required') { askEmailCode(r.model.ownerEmail, e.message, function (c) { pendingCode = c; save(); }); return; }
        if (e.status === 409 && fields.slug) {
          slugMsg = 'That feed name is already taken. Please choose another.'; slugAuto = false;
          fields.slug.err.textContent = slugMsg; setBanner('bad', slugMsg); revealSlug();
        } else if (e.errors && e.errors.length) { showErrors(e.errors); setBanner('bad', e.message); revealError(e.errors); }
        else if (e.status === 401 || /sign in again|not connected/i.test(e.message)) {
          setBanner('warn', function () { return h('span', {}, [e.message + ' ', btn('Sign in', 'pfg-btn-small', function () { ctx.needSignIn(function () { setBanner('ok', 'Signed in. Press save again.'); }); })]); });
        } else { setBanner('bad', e.message); revealError([]); }
      }).then(function () { saving = false; saveBtn.disabled = false; });
    }

    /* ---------- assemble ---------- */
    syncHostedIdentity();
    clear(container);
    if (!hosted || hosted.id) container.appendChild(h('h2', { text: hosted ? 'Edit feed' : 'Feed editor' })); // a new hosted feed has no heading
    if (hosted && hosted.status && hosted.status !== 'published') container.appendChild(note('warn', 'Status: ' + hosted.status + '. This feed is not public.'));
    kept.forEach(function (n) { container.appendChild(n); });
    buildSteps();
    [banner, summaryErr, stepsTop, basics, linksSection, releases, payments, lintEl, summaryErrBottom, bannerBottom, actions].forEach(function (n) { if (n) container.appendChild(n); });
    renderRecipients(); renderSupport(); renderReleases(); autoSlug(); refresh();
    dirty = false; // nothing to lose yet

    /* ---------- new hosted feed: start from the signed-in Nostr profile ---------- */
    function fillIfEmpty(path, value) {
      var f = fields[path], cur = getPath(m, path);
      if (!value || !f || (cur !== undefined && cur !== null && String(cur).trim() !== '')) return false;
      setPath(m, path, value); f.input.value = value; if (f.input._pfgRefresh) f.input._pfgRefresh();
      return true;
    }
    function prefillFromNostr() {
      var s = ctx.host.getSession ? ctx.host.getSession() : null;
      if (!s) return;
      if (ctx.paymentsLocked) { // a key kept in this browser: nothing to look up, and its npub is not worth putting in the feed
        if (ctx.suggestedName && fillIfEmpty('title', ctx.suggestedName)) { autoSlug(); changed(true); } // the feed name follows the title, so it stays hidden
        return;
      }
      var gotNpub = s.npub ? fillIfEmpty('npub', s.npub) : false;
      if (gotNpub) changed(true);
      if (!ctx.host.fetchProfile) return;
      // Hide the form until the profile has loaded, so nothing is typed into a form that is about to be filled in.
      var hideEls = [stepsTop, basics, linksSection, payments, releases, lintEl, summaryErrBottom, bannerBottom, actions].filter(Boolean);
      var loadingEl = h('p', { class: 'pfg-loading', role: 'status', 'aria-live': 'polite', text: 'Loading your Nostr profile to fill in the form…' });
      var loaded = false;
      function reveal() {
        if (loaded) return; loaded = true;
        if (loadingEl.parentNode) loadingEl.parentNode.removeChild(loadingEl);
        hideEls.forEach(function (n) { n.hidden = false; n.style.removeProperty('display'); });
        showScreen(current); // only the current screen is shown
      }
      // "important" so that a theme rule such as section { display: block !important } cannot bring the screens back.
      hideEls.forEach(function (n) { n.hidden = true; n.style.setProperty('display', 'none', 'important'); });
      container.insertBefore(loadingEl, basics);
      var giveUp = setTimeout(reveal, 20000); // never leave the person stuck on a slow relay
      var mine = banner.firstChild;
      ctx.host.fetchProfile(s.pubkey).then(function (profile) {
        clearTimeout(giveUp);
        if (container.isConnected === false) return; // the user has already left this screen
        var wasDirty = dirty, f = Core.profileToFields(profile), filled = [];
        if (fillIfEmpty('title', f.name)) filled.push('name');
        if (fillIfEmpty('description', f.about)) filled.push('description');
        if (fillIfEmpty('link', f.website)) filled.push('website');
        if (fillIfEmpty('image', f.picture)) filled.push('image');
        if (f.lud16 && m.value.recipients.length === 0) {
          m.value.recipients.push({ name: f.name || 'Publisher', address: f.lud16, split: 100 - pTotal(), type: 'lnaddress' });
          renderRecipients();
          filled.push('Lightning address (see Payments)');
        }
        if (profile && gotNpub) filled.push('npub');
        autoSlug();
        changed(true); dirty = wasDirty; // filled in by us, not edited by the user
        reveal();
        if (banner.firstChild !== mine) return; // something more important is showing (for example a save result)
        if (!profile) setBanner('', 'No Nostr profile was found on the usual relays, so only your npub was filled in. Fill in the rest by hand.');
        else if (filled.length) setBanner('ok', 'Filled in from your Nostr profile: ' + filled.join(', ') + '. Check everything and change what you like.');
        else setBanner('', 'Your Nostr profile had nothing new to fill in.');
      }, function () { clearTimeout(giveUp); reveal(); });
    }
    if (hosted && !hosted.id && ctx.host) prefillFromNostr();
  }

  window.PFGEditor = { render: render, checkRelease: checkRelease, releaseBadge: releaseBadge, releaseActions: releaseActions };
})();
