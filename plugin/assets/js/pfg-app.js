/**
 * Publisher Feed Generator: app shell.
 *
 * Start screen, draft autosave, sign-in window and the
 * hosted feed list. The feed form itself lives in pfg-editor.js
 * (window.PFGEditor.render).
 */
(function () {
  'use strict';

  var root = document.getElementById('pfg-app');
  if (!root) return;

  var cfg;
  try { cfg = JSON.parse(document.getElementById('pfg-config').textContent); } catch (e) { cfg = null; }
  if (!cfg) { root.textContent = 'The feed generator could not load its settings.'; return; }

  var Core = window.PFGCore;
  var Host = window.PFGHosting;
  var signerOn = !!(window.PFGNostr && Host && Host.init(cfg)); // signer connection works without hosting
  var hostingOn = !!(cfg.hostingAvailable && signerOn);
  var DRAFT_KEY = 'pfg_draft_v1';

  /* ---------------- helpers ---------------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    [].concat(kids === undefined ? [] : kids).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return el;
  }
  function btn(label, cls, fn, extra) { return h('button', Object.assign({ type: 'button', class: 'pfg-btn ' + (cls || ''), onclick: fn }, extra || {}), label); }
  function note(kind, content) { return h('div', { class: 'pfg-note pfg-note-' + kind, role: kind === 'bad' ? 'alert' : 'status' }, content); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function errText(e) { return e && e.message ? e.message : String(e); }

  var draftStore = {
    load: function () { try { var s = localStorage.getItem(DRAFT_KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; } },
    save: function (model) { try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ savedAt: Date.now(), model: model })); } catch (e) { /* storage unavailable */ } },
    clear: function () { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ } },
  };

  /* ---------------- layout ---------------- */
  var barEl = h('div', { class: 'pfg-bar' });
  var kindEl = h('div'); // the reminder shown to people signed in with a key kept in this browser
  var bodyEl = h('div', { class: 'pfg-body' });
  var bannerEl = h('div', { 'aria-live': 'polite' });
  root.appendChild(barEl);
  root.appendChild(kindEl);

  root.appendChild(bannerEl);
  root.appendChild(bodyEl);
  /* ---------------- credit invitation (?credit=<feed GUID>) ---------------- */
  var credit = null; // {guid, pending, title, artist, image, feedUrl, medium}; pending until Music Index has answered
  var creditShown = true, creditWatchers = [];
  var knownReleaseGuids = {}; // release feed GUIDs already in the signed-in person's feed
  var creditEl = h('div');
  root.insertBefore(creditEl, kindEl); // above the "signed in with a key kept in this browser" reminder
  function renderCredit() {
    clear(creditEl);
    if (!credit || !creditShown) return;
    if (knownReleaseGuids[String(credit.guid || '').toLowerCase()]) return; // already added: nothing to congratulate
    var detail = credit.pending ? 'Someone wants to credit you.' : (credit.artist || 'Someone') + ' wants to credit you for your work on ' + credit.title + '.';
    creditEl.appendChild(note('ok', h('div', { class: 'pfg-row' }, [
      h('div', {}, [h('strong', { text: 'Congratulations!' }), h('br'), h('span', { text: detail })]),
      h('span', { class: 'pfg-spacer' }),
      btn('Dismiss', 'pfg-btn-small', function () { creditShown = false; renderCredit(); }),
    ])));
  }
  (function readCreditParam() {
    var g = '';
    try { g = new URLSearchParams(window.location.search).get('credit') || ''; } catch (e) { return; }
    g = g.trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(g) || !cfg.urls || !cfg.urls.lookupGuid) return;
    // Roles to tick by default: ?roles=Engineer,Mixer (or repeated roles= / role=), matched to the known role names.
    var known = cfg.relTokens || [], roles = [];
    try {
      var q = new URLSearchParams(window.location.search);
      q.getAll('roles').concat(q.getAll('role')).join(',').split(',').forEach(function (t) {
        t = t.trim().toLowerCase();
        for (var i = 0; i < known.length; i++) if (known[i].toLowerCase() === t && roles.indexOf(known[i]) < 0) roles.push(known[i]);
      });
    } catch (e) {}
    credit = { guid: g, pending: true, roles: roles };
    renderCredit();
    fetch(cfg.urls.lookupGuid, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ guid: g }) })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (d) {
        if (d && d.feed && d.feed.title) { d.feed.roles = credit.roles; credit = d.feed; renderCredit(); creditWatchers.slice().forEach(function (f) { try { f(); } catch (e) {} }); }
        else { credit = null; renderCredit(); }
      })
      .catch(function () { credit = null; renderCredit(); });
  })();

  function renderBar() {
    creditEl.hidden = (view === 'kind'); kindEl.hidden = (view === 'kind' || view === 'login'); // TODO 146: no "Congratulations" or "Upgrade my sign-in" on "Who is this feed for?"
    clear(barEl);
    var s = hostingOn ? Host.getSession() : null;
    barEl.appendChild(h('h1', { class: 'pfg-bar-title', text: 'Get your music credits linked!' }));
    var actions = h('div', { class: 'pfg-bar-actions' });
    if (s) {
      actions.appendChild(h('span', { class: 'pfg-who', text: s.kind === 'browser' ? 'Signed in with local browser key' : 'Signed in as ' + s.npub.slice(0, 12) + '…' + s.npub.slice(-6) }));
      actions.appendChild(btn('Sign out', 'pfg-btn-small', function () { Host.logout().then(function () { showStart(); }); }));
    }
    barEl.appendChild(actions);
    clear(kindEl);
    if (s && s.kind === 'browser' && view !== 'editor') { // not on the New feed or Edit feed screens
      kindEl.appendChild(note('warn', [
        h('div', {}, [
          'You are using an account tied to your browser. Create a FREE account to avoid losing access. You can do this later. ',
          moreInfoLink(),
        ]),
        h('div', { class: 'pfg-row', style: 'margin-top:10px;justify-content:center' }, [btn('Upgrade my sign-in', 'pfg-btn-primary', function () { openLogin(showHostedList, { upgrade: true }); })]),
      ]));
    }
  }
  function moreInfoLink() {
    return cfg.moreInfoUrl ? h('a', { href: cfg.moreInfoUrl, target: '_blank', rel: 'noopener', text: 'More information' }) : null;
  }

  function setBanner(kind, msg) { clear(bannerEl); if (msg) bannerEl.appendChild(note(kind, msg)); }

  // Set right after sign-in (or when a session is restored): an account with no feeds opens the
  // new-feed editor straight away, instead of making the person press "New feed" first.
  var autoNewFeed = false;
  var listedFeeds = null; // the list fetched just after sign-in, used once by the start screen

  function mount(node, name) { if (name) view = name; mountNode(node); }
  function mountNode(node) { clear(bodyEl); bodyEl.appendChild(node); renderBar(); window.scrollTo && root.scrollIntoView && root.scrollIntoView({ block: 'start' }); }

  /* ---------------- start screen ---------------- */
  var view = 'start';
  function showStart(keepBanner) {
    view = 'start';
    if (keepBanner !== true) setBanner();
    var wrap = h('div');
    var draft = draftStore.load();
    // Just signed in: find out whether there is a feed before drawing anything, so an account without one never sees "My feed".
    if (autoNewFeed && hostingOn && Host.getSession()) {
      if (draft) autoNewFeed = false; // a draft to resume: stay on the start screen
      else { openFirstScreen(); return; }
    }
    if (draft && draft.model) {
      wrap.appendChild(note('', h('div', { class: 'pfg-row' }, [
        h('span', { text: 'You have an unfinished draft' + (draft.model.title ? ' ("' + draft.model.title + '")' : '') + ' saved in this browser.' }),
        h('span', { class: 'pfg-spacer' }),
        btn('Resume draft', 'pfg-btn-primary pfg-btn-small', function () { openEditor({ model: draft.model, hosted: null }); }),
        btn('Discard', 'pfg-btn-small', function () { draftStore.clear(); showStart(); }),
      ])));
    }
    var cards = h('div', { class: 'pfg-cards' });
    if (hostingOn) {
      var s = Host.getSession();
      if (s) {
        wrap.appendChild(feedsBox());
      } else {
        cards.appendChild(h('div', { class: 'pfg-card' }, [
          h('p', { class: 'pfg-card-lead', text: 'For Labels, Studios, Engineers, Songwriters, Session Musicians, etc.' }),
          btn('Get started', 'pfg-btn-primary', function () { openLogin(showStart); }),
        ]));
      }
    } else if (cfg.hostingNeedsGmp) {
      wrap.appendChild(h('p', { class: 'pfg-hint', text: 'Hosting is unavailable on this server right now.' }));
    }
    // For Artists: invite the people who worked on a release (no account needed). Sits directly below the Get started section.
    if (cfg.urls && cfg.urls.lookupSearch) {
      cards.appendChild(h('div', { class: 'pfg-card' }, [
        h('h3', { text: 'For Artists' }),
        h('p', { text: 'Invite the engineer, producer, musician, the studio or other collaborators to be credited on your release.' }),
        btn('Invite collaborators', 'pfg-btn-primary', function () { showInvite(); }),
      ]));
    }
    wrap.appendChild(cards);
    mount(wrap);
  }

  /** After sign-in: no feeds goes straight to creating the first one, otherwise the start screen with the list. */
  function openFirstScreen() {
    var waiting = h('p', { text: 'Loading\u2026' });
    mount(waiting);
    function current() { return autoNewFeed && waiting.parentNode && Host.getSession(); } // not if the person has moved on
    Host.listFeeds().then(function (feeds) {
      if (!current()) return;
      autoNewFeed = false;
      if (!feeds.length) { renderCredit(); startNewFeed(); return; }
      listedFeeds = feeds;
      showStart(true);
    }, function () {
      if (!current()) return;
      autoNewFeed = false;
      showStart(true); // the list shows the error
    });
  }

  /* ---------------- new feed: who is it for? ---------------- */
  // When person feeds are offered (Settings), a new feed first asks who it is for. Otherwise it goes straight to the editor.
  function startNewFeed() {
    if (!cfg.personFeeds) { openEditor({ model: Core.emptyModel({ defaults: cfg.defaults }), hosted: { id: null } }); return; }
    showKindChooser();
  }
  function showKindChooser() {
    view = 'kind';
    setBanner();
    var wrap = h('div', { class: 'pfg-kind' });
    wrap.appendChild(h('div', { class: 'pfg-row' }, [btn('Back', 'pfg-btn-small', function () { showStart(); })]));
    wrap.appendChild(h('h2', { text: 'Who is this feed for?' }));
    wrap.appendChild(h('div', { class: 'pfg-cards' }, [
      h('div', { class: 'pfg-card' }, [
        h('p', { class: 'pfg-card-lead', text: 'A person credited on releases: engineer, producer, songwriter, musician, mixer, cover artist.' }),
        btn('An individual', 'pfg-btn-primary', function () { var pm = Core.emptyModel({ defaults: cfg.defaults }); pm.kind = 'person'; openEditor({ model: pm, hosted: { id: null } }); }),
      ]),
      h('div', { class: 'pfg-card' }, [
        h('p', { class: 'pfg-card-lead', text: 'An artist or band, or a label, studio, network or other company. Lists the releases you are involved in, with your roles.' }),
        btn('An artist, band, label, studio or other company', 'pfg-btn-primary', function () { openEditor({ model: Core.emptyModel({ defaults: cfg.defaults }), hosted: { id: null } }); }),
      ]),
    ]));
    mount(wrap);
  }

  /* ---------------- invite a collaborator (For Artists) ---------------- */
  function showInvite() {
    view = 'invite';
    setBanner();
    var rel = null, roles = [], msgShown = false;
    var wrap = h('div', { class: 'pfg-invite' });
    wrap.appendChild(h('div', { class: 'pfg-row' }, [btn('Back', 'pfg-btn-small', function () { showStart(); })]));
    wrap.appendChild(h('h2', { text: 'Invite a collaborator' }));
    wrap.appendChild(h('p', { class: 'pfg-hint', text: 'Choose your release and the roles for this collaborator. You get a link for them to get their credit linked, and a message to send it with.' }));

    // 1. the release
    wrap.appendChild(h('h3', { text: '1. Your release' }));
    var searchIn = h('input', { type: 'text', id: 'pfg-inv-q', placeholder: 'Release title or artist…', autocomplete: 'off', 'aria-label': 'Search for your release' });
    var searchOut = h('div', { 'aria-live': 'polite' });
    var chosenEl = h('div');
    var searchBox = h('div', {}, [h('div', { class: 'pfg-row' }, [searchIn, btn('Search', 'pfg-btn-primary', runSearch)]), searchOut]);
    function thumb(x) { return /^https:\/\//i.test(x.image || '') ? h('img', { class: 'pfg-thumb', src: x.image, alt: '', width: 40, height: 40, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.hidden = true; } }) : null; }
    function runSearch() {
      var q = searchIn.value.trim(); clear(searchOut);
      if (q.length < 2) { searchOut.appendChild(note('warn', 'Type at least 2 characters.')); return; }
      searchOut.appendChild(note('', 'Searching…'));
      fetch(cfg.urls.lookupSearch, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ q: q }) })
        .then(function (res) { return res.json().catch(function () { return null; }).then(function (d) { if (!res.ok) throw new Error((d && d.message) || 'Search failed (' + res.status + ').'); return d; }); })
        .then(function (d) {
          clear(searchOut);
          var list = (d && d.results) || [];
          if (!list.length) { searchOut.appendChild(note('warn', 'No releases found. Try other words.')); return; }
          var ul = h('div', { class: 'pfg-results', role: 'list' });
          list.forEach(function (x) {
            ul.appendChild(h('button', { type: 'button', class: 'pfg-result', role: 'listitem', onclick: function () { choose(x); } }, [thumb(x), h('strong', { text: x.title }), h('span', { class: 'pfg-hint', text: x.artist ? ' · ' + x.artist : '' })]));
          });
          searchOut.appendChild(ul);
        })
        .catch(function (e) { clear(searchOut); searchOut.appendChild(note('bad', e.message)); });
    }
    searchIn.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); runSearch(); } });
    function choose(x) {
      rel = x; clear(searchOut);
      searchBox.hidden = true; detailsEl.hidden = false;
      clear(chosenEl);
      chosenEl.appendChild(h('div', { class: 'pfg-rel-row' }, [thumb(x), h('div', { class: 'pfg-rel-main' }, [h('strong', { text: x.title }), h('span', { class: 'pfg-hint', text: x.artist ? ' · ' + x.artist : '' })]), btn('Change', 'pfg-btn-small', function () { rel = null; clear(chosenEl); searchBox.hidden = false; detailsEl.hidden = true; update(); searchIn.focus(); })]));
      update();
    }
    wrap.appendChild(searchBox);
    wrap.appendChild(chosenEl);

    // 2 and 3 appear once a release has been chosen
    var detailsEl = h('div', { hidden: true });
    wrap.appendChild(detailsEl);

    // 2. their name and roles
    detailsEl.appendChild(h('h3', { text: '2. Collaboration details' }));
    var nameIn = h('input', { type: 'text', id: 'pfg-inv-name', autocomplete: 'off', 'aria-label': 'Name of collaborator (optional)' });
    detailsEl.appendChild(h('div', { class: 'pfg-field' }, [h('label', { for: 'pfg-inv-name', text: 'Name of collaborator (optional)' }), nameIn]));
    nameIn.addEventListener('input', update);
    detailsEl.appendChild(h('div', { class: 'pfg-subhead', text: 'Your collaborator\'s roles (select all that apply)' }));
    var groups = Core.splitRoles((cfg.relTokens || []).slice());
    function chipBox(tokens, label) {
      var box = h('div', { class: 'pfg-chips', role: 'group', 'aria-label': label });
      tokens.forEach(function (t) {
        var c = h('button', { type: 'button', class: 'pfg-chip', 'aria-pressed': 'false', text: t });
        c.addEventListener('click', function () {
          var ix = roles.indexOf(t);
          if (ix >= 0) roles.splice(ix, 1); else roles.push(t);
          c.setAttribute('aria-pressed', ix >= 0 ? 'false' : 'true');
          update();
        });
        box.appendChild(c);
      });
      return box;
    }
    detailsEl.appendChild(chipBox(groups.main, 'Roles'));
    if (groups.other.length) { detailsEl.appendChild(h('div', { class: 'pfg-subhead', text: 'Other roles' })); detailsEl.appendChild(chipBox(groups.other, 'Other roles')); }

    // 3. how to send it
    detailsEl.appendChild(h('h3', { text: '3. Send it' }));
    detailsEl.appendChild(h('p', { id: 'pfg-inv-intro', text: 'With this link your collaborator can easily create their own feed for free, and link it to your release. Once they have created their feed you need to add it to the feed of your release to create the 2-way confirmation.' }));
    var outEl = h('div', { 'aria-live': 'polite' });
    detailsEl.appendChild(outEl);

    function inviteLink() {
      var base = window.location.origin + window.location.pathname;
      return base + '?credit=' + encodeURIComponent(rel.guid) + '&roles=' + roles.map(encodeURIComponent).join(',');
    }
    function message() {
      var nm = nameIn.value.trim();
      return {
        subject: 'Your credit on "' + rel.title + '"',
        body: 'Hello' + (nm ? ' ' + nm : '') + ',\n\nI would like to credit you for your work on "' + rel.title + '" (' + roles.join(', ') + '). '
          + 'Use this link to get your credit linked to the release. It only takes a few minutes:\n\n' + inviteLink() + '\n\nThanks!',
      };
    }
    function copy(text, done) {
      function fallback() { var ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } document.body.removeChild(ta); done(); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    }
    function update() {
      clear(outEl);
      if (!rel || !roles.length) { outEl.appendChild(h('p', { class: 'pfg-hint', text: !rel ? 'Choose your release first.' : 'Choose at least one role.' })); return; }
      var msg = message();
      var href = 'mailto:?subject=' + encodeURIComponent(msg.subject) + '&body=' + encodeURIComponent(msg.body);
      var shown = h('div', { hidden: !msgShown });
      var ta = h('textarea', { rows: 9, readonly: true, 'aria-label': 'Message to send', style: 'width:100%' }); ta.value = msg.body;
      var cp = btn('Copy message', 'pfg-btn-small', function () { copy(msg.body, function () { cp.textContent = 'Copied'; setTimeout(function () { cp.textContent = 'Copy message'; }, 1500); }); });
      shown.appendChild(ta); shown.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:8px' }, [cp]));
      var toggle = btn(msgShown ? 'Hide message' : 'Show message', 'pfg-btn-small', function () { msgShown = !msgShown; shown.hidden = !msgShown; toggle.textContent = msgShown ? 'Hide message' : 'Show message'; });
      // "Share message" hands the text to the phone's share sheet (messenger apps, SMS, email...) where the device has one.
      var canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
      var row = [];
      if (canShare) row.push(btn('Share message', 'pfg-btn-primary', function () { navigator.share({ title: msg.subject, text: msg.body }).catch(function () { /* cancelled */ }); }));
      row.push(h('a', { class: 'pfg-btn' + (canShare ? '' : ' pfg-btn-primary'), href: href, text: 'Create email' }), toggle);
      // The invite link itself comes first: a Copy button beside a read-only field that shows it.
      var linkIn = h('input', { type: 'text', id: 'pfg-inv-link', readonly: true, 'aria-label': 'Invite link', style: 'flex:1;min-width:0' }); linkIn.value = inviteLink();
      linkIn.addEventListener('focus', function () { linkIn.select(); });
      var cil = btn('Copy invite link', 'pfg-btn-small', function () { copy(inviteLink(), function () { cil.textContent = 'Copied'; setTimeout(function () { cil.textContent = 'Copy invite link'; }, 1500); }); });
      outEl.appendChild(h('div', { class: 'pfg-row', style: 'margin-bottom:12px' }, [cil, linkIn]));
      outEl.appendChild(h('div', { class: 'pfg-row' }, row));
      outEl.appendChild(shown);
    }
    update();
    mount(wrap);
  }

  /* ---------------- editor ---------------- */
  function openEditor(opts) {
    if (!window.PFGEditor) { setBanner('bad', 'The editor failed to load. Please reload the page.'); return; }
    var wrap = h('div');
    creditWatchers = [];
    view = 'editor';
    mount(wrap);
    window.PFGEditor.render(wrap, {
      cfg: cfg,
      model: opts.model,
      hosted: opts.hosted,
      importNotes: opts.importNotes || [],
      host: hostingOn ? Host : null,
      hostingOn: hostingOn,
      saveDraft: function (m) { if (!opts.hosted) draftStore.save(m); },
      clearDraft: draftStore.clear,
      needSignIn: function (then) { openLogin(then); },
      // Ask a signer for the public key only (no hosted session). Calls back with the npub.
      getNpub: signerOn ? function (then) { openLogin(then, { npubOnly: true }); } : null,
      back: function () { if (opts.hosted) showHostedList(); else showStart(); },
      // A key kept in this browser cannot set up payments (the server enforces this too).
      paymentsLocked: !!(opts.hosted && hostingOn && Host.getSession() && Host.getSession().kind === 'browser'),
      moreInfoUrl: cfg.moreInfoUrl || '',
      getCredit: function () { return credit && !credit.pending ? credit : null; },
      creditInFeed: function () { if (creditShown) { creditShown = false; renderCredit(); } },
      onCredit: function (f) { creditWatchers.push(f); },
      suggestedName: Host.browserKeyName ? Host.browserKeyName() : '',
      h: h, btn: btn, note: note, clear: clear,
    });
  }

  /* ---------------- hosted list ---------------- */
  /** The releases of a feed: cover art, title and artist, roles, and whether the release's own feed links back. */
  function groupOfRoles() { var g = {}; (cfg.personRoles || []).forEach(function (x) { g[x.role] = x.group; }); return g; }
  function releaseList(f) {
    var rels = Array.isArray(f.releases) ? f.releases : [];
    if (!rels.length || !window.PFGEditor || !window.PFGEditor.checkRelease) return null;
    var list = h('div', { class: 'pfg-rel-list' });
    rels.forEach(function (r, idx) {
      var actionsEl = h('div', { class: 'pfg-rel-extra' });
      var artistEl = h('span', { class: 'pfg-hint' });
      var isP = f.kind === 'person';
      var badgeEl = h('span', { class: 'pfg-rel-badge' }, [window.PFGEditor.releaseBadge(h, 'checking')]);
      var main = h('div', { class: 'pfg-rel-main' }, [h('strong', { text: r.title || 'Untitled release' }), artistEl, h('div', { class: 'pfg-rel-roles', text: (f.kind === 'person' ? (r.roles || []) : (r.rel || [])).length ? 'Roles: ' + (f.kind === 'person' ? r.roles : r.rel).join(', ') : '' })]);
      list.appendChild(h('div', { class: 'pfg-rel-row' }, [
        /^https:\/\//i.test(r.feedImg || '') ? h('img', { class: 'pfg-thumb', src: r.feedImg, alt: 'Cover art for ' + (r.title || 'this release'), width: 40, height: 40, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: function () { this.hidden = true; } }) : null,
        main, badgeEl,
      ]));
      list.appendChild(actionsEl);
      window.PFGEditor.checkRelease(cfg, r, f.guid, f.title, isP ? { url: f.url } : null).then(function (res) {
        clear(badgeEl); badgeEl.appendChild(window.PFGEditor.releaseBadge(h, res.status, isP ? 'person' : ''));
        if (res.artist) artistEl.textContent = ' \u00B7 ' + res.artist;
        if (window.PFGEditor.releaseActions) actionsEl.appendChild(window.PFGEditor.releaseActions({ h: h, btn: btn, note: note }, { guid: f.guid, feedUrl: f.url, title: f.title, pageUrl: f.pageUrl, kind: f.kind, link: f.link, image: f.image, groupOf: groupOfRoles() }, r, res, idx, badgeEl));
      });
    });
    return list;
  }

  /** The signed-in person's feeds: shown on the start screen in place of the sign-in card. */
  function feedsBox() {
    var wrap = h('div', { class: 'pfg-feeds' }, [h('h2', { text: 'My feed' }), h('p', { text: 'Loading…' })]);
    var load = listedFeeds ? Promise.resolve(listedFeeds) : Host.listFeeds();
    listedFeeds = null;
    load.then(function (feeds) {
      feeds.forEach(function (f) { (f.releases || []).forEach(function (r) { if (r && r.feedGuid) knownReleaseGuids[String(r.feedGuid).toLowerCase()] = true; }); });
      renderCredit();
      clear(wrap);
      wrap.appendChild(h('h2', { text: 'My feed' }));
      // An account has one feed: "New feed" is only offered while it has none.
      if (!feeds.length) {
        wrap.appendChild(h('div', { class: 'pfg-row' }, [
          btn('New feed', 'pfg-btn-primary', function () { startNewFeed(); }),
        ]));
      }
      if (cfg.requireApproval) wrap.appendChild(h('p', { class: 'pfg-hint', text: 'New feeds are reviewed before they go live.' }));
      if (!feeds.length) { wrap.appendChild(h('p', { text: 'You have no hosted feeds yet.' })); return; }
      feeds.forEach(function (f) {
        var live = f.status === 'published';
        wrap.appendChild(h('div', { class: 'pfg-card pfg-feed-card' }, [
          h('div', { class: 'pfg-feed-top' }, [
            h('strong', { text: f.title || f.slug }),
            h('span', { class: 'pfg-badge ' + (live ? 'pfg-badge-ok' : 'pfg-badge-warn'), text: f.status }),
          ]),
          f.movedTo ? h('div', { class: 'pfg-hint', text: 'Moved to ' + f.movedTo + ' on ' + new Date(f.movedAt * 1000).toISOString().slice(0, 10) }) : null,
          h('div', { class: 'pfg-row pfg-feed-actions' }, [
            btn('View my page', 'pfg-btn-small', function () { window.open(f.pageUrl, '_blank', 'noopener'); }, live && f.pageUrl ? {} : { disabled: true, title: 'Not public yet' }),
            btn('Edit', 'pfg-btn-small', function () { editHosted(f); }),
            btn('Feed URL', 'pfg-btn-small', function () { openFeedUrl(f); }, live ? {} : { disabled: true, title: 'Not public yet' }),
            btn('Move feed', 'pfg-btn-small', function () { openMove(f); }),
            h('span', { class: 'pfg-spacer' }),
            btn('Delete', 'pfg-btn-small pfg-btn-danger', function () { deleteHosted(f); }),
          ]),
          releaseList(f),
        ]));
      });
    }).catch(function (e) {
      clear(wrap);
      if (e.status === 401) { // the session has ended: offer the sign-in again (no reload loop)
        wrap.appendChild(note('warn', 'Your session ended. Please sign in again.'));
        wrap.appendChild(btn('Get started', 'pfg-btn-primary', function () { openLogin(showStart); }));
        return;
      }
      wrap.appendChild(note('bad', errText(e)));
    });
    return wrap;
  }
  // The feed list is part of the start screen now.
  function showHostedList() { showStart(true); }

  function editHosted(f) {
    setBanner();
    Host.getFeed(f.id).then(function (r) {
      var m = r.feed, dropped = [], notes = [];
      if (r.importXml) { // a feed that was already on the server: read its existing file into the form
        var pr = window.PFGCore.parseXml(r.importXml, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });
        if (pr.error) { setBanner('bad', 'Could not read the existing feed file: ' + pr.error); return; }
        m = Core.liftSupport(pr.model, cfg.platform); dropped = pr.droppedItems || [];
        notes = (pr.notes || []).filter(function (n) { return !/^Kept as-is/.test(n); }); // hosted feeds do not keep those tags: the save warning lists them
      }
      m.guid = r.guid; m.feedUrl = r.url;
      openEditor({ model: m, importNotes: notes, hosted: { id: r.id, slug: r.slug, status: r.status, url: r.url, dropped: dropped } });
    }).catch(function (e) { setBanner('bad', errText(e)); });
  }

  /* ---------------- move a feed to a new address ---------------- */
  // Two steps in one window: explain and ask for the new address, then ask "Are you sure?". Moving writes the new
  // address into the feed (itunes:new-feed-url) and publishes it; the feed stays here for cfg.keepMovedDays days.
  /** A window with the feed name and its address (copyable) and a button to open it. */
  function openFeedUrl(f) {
    var overlay = h('div', { class: 'pfg-app pfg-overlay' + (root && root.classList.contains('pfg-light') ? ' pfg-light' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Feed URL' });
    var modal = h('div', { class: 'pfg-modal' });
    overlay.appendChild(modal);
    function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); document.removeEventListener('keydown', onKey); }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    var urlIn = h('input', { type: 'text', readonly: true, id: 'pfg-feedurl', value: f.url || '', 'aria-label': 'Feed URL' });
    urlIn.addEventListener('focus', function () { urlIn.select(); });
    var msg = h('div', { 'aria-live': 'polite' });
    function copy() {
      urlIn.select();
      var done = function () { clear(msg); msg.appendChild(note('ok', 'Copied.')); };
      var fail = function () { clear(msg); msg.appendChild(note('warn', 'Could not copy automatically. The address is selected: press Ctrl+C.')); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(f.url).then(done, fail);
      else { try { document.execCommand('copy') ? done() : fail(); } catch (e) { fail(); } }
    }
    modal.appendChild(h('h2', { text: f.title || f.slug }));
    modal.appendChild(h('label', { for: 'pfg-feedurl', text: 'Feed URL' }));
    modal.appendChild(urlIn);
    modal.appendChild(msg);
    modal.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [
      btn('Copy', 'pfg-btn-primary', copy),
      h('a', { class: 'pfg-btn', href: f.url, target: '_blank', rel: 'noopener', text: 'Go to Feed URL' }),
      btn('Close', '', close),
    ]));
    document.body.appendChild(overlay);
    urlIn.focus();
  }

  function openMove(f) {
    var days = cfg.keepMovedDays || 28;
    var overlay = h('div', { class: 'pfg-app pfg-overlay' + (root && root.classList.contains('pfg-light') ? ' pfg-light' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Move your feed' });
    var modal = h('div', { class: 'pfg-modal' });
    overlay.appendChild(modal);
    function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); document.removeEventListener('keydown', onKey); }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    var urlIn = h('input', { type: 'url', id: 'pfg-move-url', placeholder: 'https://', autocomplete: 'off', 'aria-label': 'New feed URL', value: f.movedTo || '' });
    var msg = h('div');
    function step1() {
      clear(modal);
      modal.appendChild(h('h2', { text: 'Move your feed' }));
      modal.appendChild(h('h3', { text: 'Ready to move your feed somewhere else?' }));
      modal.appendChild(note('warn', 'Make sure you have everything set up correctly and publicly accessible before you continue.'));
      modal.appendChild(h('p', { text: 'This tells podcasting apps and Podcast Index that this feed has moved to a new URL, so they follow it there.' }));
      modal.appendChild(h('p', { text: 'You also need to update every feed that already has a relationship to this feed (for example the publisher feed and the feeds it lists) so they point to the new URL.' }));
      modal.appendChild(h('label', { for: 'pfg-move-url', text: 'New feed URL' }));
      modal.appendChild(urlIn);
      modal.appendChild(msg);
      modal.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [
        btn('Do it!', 'pfg-btn-primary', function () {
          clear(msg);
          var v = urlIn.value.trim();
          if (!/^https:\/\/[^\s]+\.[^\s]+/i.test(v)) { msg.appendChild(note('bad', 'Enter the new address as a full https:// URL.')); urlIn.focus(); return; }
          step2(v);
        }),
        btn('Cancel', '', close),
      ]));
      urlIn.focus();
    }
    function step2(newUrl) {
      clear(modal);
      var err = h('div');
      modal.appendChild(h('h2', { text: 'Are you sure you want to move this feed?' }));
      modal.appendChild(h('p', {}, ['It will be moved to ', h('strong', { class: 'pfg-mono', text: newUrl }), '.']));
      modal.appendChild(h('p', { text: 'The feed will remain on here for a period of ' + days + ' ' + (days === 1 ? 'day' : 'days') + ' so apps can find the move. After that the site owner can delete it.' }));
      modal.appendChild(err);
      var go = btn('Yes, move it', 'pfg-btn-primary', function () {
        go.disabled = true; clear(err); err.appendChild(note('', 'Waiting for your signer to confirm…'));
        Host.moveFeed(f.id, newUrl).then(function () {
          close(); setBanner('ok', 'Feed moved. Apps will now be told about the new address.'); showHostedList();
        }).catch(function (e) { go.disabled = false; clear(err); err.appendChild(note('bad', errText(e))); });
      });
      modal.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [go, btn('Cancel', '', close)]));
    }
    document.body.appendChild(overlay);
    step1();
  }

  function deleteHosted(f) {
    if (!window.confirm('Delete "' + (f.title || f.slug) + '"?\n\nThe public feed will stop working and its address can never be reused. Your signer will ask you to confirm.')) return;
    setBanner('', 'Waiting for your signer to confirm…');
    Host.deleteFeed(f.id).then(function () { setBanner('ok', 'Feed deleted.'); showHostedList(); })
      .catch(function (e) { setBanner('bad', errText(e)); });
  }

  /* ---------------- old passphrase of the key kept in this browser (0.9.3 / 0.9.4 only) ---------------- */
  // pfg-hosting.js calls this when a signature is needed and the key still has the passphrase it was given in
  // 0.9.3 / 0.9.4. Resolves with the key once the passphrase is right (it is kept without a passphrase from then on);
  // rejects when the prompt is cancelled. A key made now has no passphrase and never gets here.
  function unlockPrompt() {
    return new Promise(function (resolve, reject) {
      var overlay = h('div', { class: 'pfg-app pfg-overlay' + (root && root.classList.contains('pfg-light') ? ' pfg-light' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Enter your old passphrase' });
      var modal = h('div', { class: 'pfg-modal' });
      overlay.appendChild(modal);
      var done = false;
      function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); document.removeEventListener('keydown', onKey); }
      function finish(sk) { if (done) return; done = true; close(); resolve(sk); }
      function cancel() { if (done) return; done = true; close(); reject(new Error('The passphrase was not entered.')); }
      function onKey(ev) { if (ev.key === 'Escape') cancel(); }
      document.addEventListener('keydown', onKey);
      var pass = h('input', { type: 'password', id: 'pfg-unlock-pass', autocomplete: 'current-password', 'aria-label': 'Passphrase' });
      var msg = h('div');
      function go() {
        if (!pass.value) { clear(msg); msg.appendChild(note('bad', 'Enter the passphrase you gave this key.')); pass.focus(); return; }
        clear(msg);
        Host.unlockBrowserKey(pass.value).then(finish).catch(function (e) { clear(msg); msg.appendChild(note('bad', errText(e))); pass.focus(); });
      }
      modal.appendChild(h('h2', { text: 'Enter your old passphrase' }));
      modal.appendChild(h('p', { class: 'pfg-hint', text: 'An earlier version asked you to protect the key kept in this browser with a passphrase. Enter it once: from now on this key is kept without one.' }));
      modal.appendChild(h('div', { class: 'pfg-field' }, [h('label', { for: 'pfg-unlock-pass', text: 'Passphrase' }), pass]));
      modal.appendChild(msg);
      modal.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [
        btn('Unlock', 'pfg-btn-primary', go),
        btn('Cancel', '', cancel),
      ]));
      pass.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') go(); });
      document.body.appendChild(overlay);
      pass.focus();
    });
  }

  /* ---------------- sign-in window ---------------- */
  function openLogin(after, opts) {
    opts = opts || {};
    var upgrade = !!opts.upgrade; // move this browser-key account to a signer app or extension (both keys sign)
    var npubOnly = !!opts.npubOnly; // read the public key only: no hosted session, signer forgotten afterwards
    var attempt = null, closed = false;
    var status = h('div', { 'aria-live': 'polite' });
    var panel = h('div');
    // TODO 148: sign-in is a screen like the others (not a pop-up). Cancel puts back the screen that was showing.
    var modal = h('div', { class: 'pfg-login' });
    var prevNode = bodyEl.firstChild, prevView = view;

    function close() {
      closed = true;
      if (attempt) { try { attempt.cancel(); } catch (e) { /* ignore */ } attempt = null; }
      document.removeEventListener('keydown', onKey);
      if (modal.parentNode === bodyEl) { // still showing: go back to where the person was
        clear(bodyEl);
        if (prevNode) bodyEl.appendChild(prevNode);
        view = prevView; renderBar();
      }
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    function finish(connectPromise, waitMsg) {
      status.replaceChildren(note('', waitMsg || 'Waiting for your signer to approve…'));
      connectPromise.then(function (pk) { return upgrade ? Host.upgradeAccount(connectPromise) : (npubOnly ? pk : Host.login()); }).then(function (res) {
        if (closed) return;
        if (npubOnly) {
          var npub = Host.npubOf(res);
          Host.forgetSigner();
          close();
          if (typeof after === 'function') after(npub);
          return;
        }
        close(); renderBar();
        if (upgrade) setBanner('ok', 'Your account now uses your signer. Payments can be set up (reopen your feed if it is open), and your feeds and their addresses are unchanged.');
        autoNewFeed = true; // if this account has no feeds yet, open the new-feed editor straight away
        if (typeof after === 'function') after();
      }).catch(function (e) {
        if (closed) return;
        status.replaceChildren(note('bad', errText(e)));
      });
    }

    Host.on('progress', function (msg) {
      if (closed) return;
      status.replaceChildren(note('', msg));
    });
    Host.on('auth-url', function (url) {
      if (closed || !/^https:\/\//i.test(url)) return;
      status.replaceChildren(note('warn', ['Your signer needs you to approve this in a browser: ', h('a', { href: url, target: '_blank', rel: 'noopener', text: 'open approval page' })]));
    });

    function tabExtension() {
      clear(panel);
      if (Host.hasExtension()) {
        panel.appendChild(h('p', { text: npubOnly
          ? 'Use your Nostr browser extension (for example Sidecar, Alby or nos2x). It will ask you to share your public key.'
          : 'Use your Nostr browser extension (for example Sidecar, Alby or nos2x). It will ask you to approve the sign-in.' }));
        panel.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:10px' }, [
          btn(npubOnly ? 'Get npub from extension' : 'Sign in with extension', 'pfg-btn-primary', function () { finish(Host.connectExtension(), 'Waiting for your extension to approve…'); }),
        ]));
      } else {
        panel.appendChild(h('p', { text: 'No Nostr browser extension was found on this page. Install one (for example Sidecar, Alby or nos2x), allow it on this site, then press Check again. You can also use a signer app with the other options.' }));
        panel.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:10px' }, [btn('Check again', '', function () { tabExtension(); })]));
      }
    }
    function tabPaste() {
      var input = h('input', { type: 'text', id: 'pfg-bunker', placeholder: 'bunker://…', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Bunker link' });
      clear(panel);
      panel.appendChild(h('p', { text: 'In your signer app (for example Clave, Amber, Primal), copy the connection link that starts with bunker:// and paste it here.' }));
      panel.appendChild(input);
      panel.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:10px' }, [
        btn('Connect', 'pfg-btn-primary', function () { finish(Host.connectBunker(input.value)); }),
      ]));
      input.focus();
    }
    function tabQr() {
      clear(panel);
      if (attempt) { attempt.cancel(); }
      attempt = Host.startNostrConnect();
      panel.appendChild(h('p', { text: 'Scan this code with your signer app (eg. Primal, Amber, Clave), or copy the link into it.' }));
      var qr = h('div', { class: 'pfg-qr' });
      qr.innerHTML = attempt.qr; // generated locally from the connection link
      panel.appendChild(qr);
      var link = h('input', { type: 'text', readonly: true, value: attempt.uri, 'aria-label': 'Connection link' });
      link.addEventListener('focus', function () { link.select(); });
      panel.appendChild(link);
      panel.appendChild(h('p', { class: 'pfg-hint', text: 'Relays used: ' + (attempt.relays && attempt.relays.length ? attempt.relays.join(', ') : 'none set') + '. Your signer must be able to reach at least one of them.' }));
      finish(attempt.done);
    }

    var tabs = h('div', { class: 'pfg-tabs', role: 'tablist' });
    var createBlock = h('div');
    if (Host.hasBrowserKey()) {
      // A key from an account made here is kept in this browser: it is offered above "Already using Nostr?" (not as a tab).
      var old = Host.browserKeyNeedsOldPassphrase && Host.browserKeyNeedsOldPassphrase();
      createBlock.appendChild(h('p', { text: 'A key from an account you made here is kept in this browser.' }));
      var keyPass = old ? h('input', { type: 'password', id: 'pfg-key-pass', autocomplete: 'current-password', 'aria-label': 'Old passphrase' }) : null;
      if (keyPass) createBlock.appendChild(h('div', { class: 'pfg-field' }, [h('label', { for: 'pfg-key-pass', text: 'Old passphrase (asked for once; this key is then kept without one)' }), keyPass]));
      createBlock.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:10px' }, [
        btn('Sign in with this browser\'s key', 'pfg-btn-primary', function () {
          if (keyPass && !keyPass.value) { status.replaceChildren(note('bad', 'Enter the passphrase you gave this key.')); keyPass.focus(); return; }
          finish(Host.connectBrowserKey(keyPass ? keyPass.value : ''), 'Signing in\u2026');
        }),
      ]));
      createBlock.appendChild(h('p', { class: 'pfg-hint', style: 'margin-top:12px' }, ['For a safer, lasting account that can set up payments, use a signer app or a browser extension. ', moreInfoLink()]));
      createBlock.appendChild(h('div', { class: 'pfg-row', style: 'margin-bottom:24px' }, [btn('Forget this key', 'pfg-btn-small pfg-btn-danger', function () {
        if (window.confirm('Forget the key kept in this browser? You will not be able to sign in to that account again, and its feeds will be out of reach.')) { Host.forgetBrowserKey(); close(); openLogin(after, opts); }
      })]));
    } else {
        createBlock.appendChild(h('p', { text: 'You can get started with this and move to a permanent solution later.' }));
        createBlock.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:10px; justify-content:center' }, [
          btn('Create a new account', 'pfg-btn-primary', function () { finish(Host.createBrowserAccount(''), 'Creating your account…'); }),
        ]));
        createBlock.appendChild(h('p', { class: 'pfg-hint', style: 'margin-top:12px' }, ['IMPORTANT! This account only works in this browser, and is lost if you clear your browser data. ', moreInfoLink()]));
    }
    var tExt = btn('Browser extension', 'pfg-tab', function () { sel(tExt); status.replaceChildren(); if (attempt) { attempt.cancel(); attempt = null; } tabExtension(); }, { role: 'tab' });
    var tPaste = btn('Paste bunker link', 'pfg-tab', function () { sel(tPaste); status.replaceChildren(); if (attempt) { attempt.cancel(); attempt = null; } tabPaste(); }, { role: 'tab' });
    var tQr = btn('Scan QR code', 'pfg-tab', function () { sel(tQr); status.replaceChildren(); tabQr(); }, { role: 'tab' });
    function sel(t) { [tExt, tPaste, tQr].forEach(function (x) { x.setAttribute('aria-selected', x === t ? 'true' : 'false'); }); }
    // An installed extension is the quickest way in, so it comes first and is preselected; otherwise it is the last option.
    var extFirst = Host.hasExtension();
    // Create account is first and the default (when it is offered), then Scan QR code, then the rest.
    var newFirst = !npubOnly && !upgrade;
    var order = newFirst ? [tExt, tQr, tPaste] : (extFirst ? [tExt, tPaste, tQr] : [tPaste, tQr, tExt]);
    order.forEach(function (t) { tabs.appendChild(t); });

    modal.appendChild(h('h2', { text: upgrade ? 'Upgrade your sign-in' : (npubOnly ? 'Get your npub' : 'Get started') }));
    var intro = upgrade
      ? 'Connect a signer app or browser extension. Your account, feeds and feed addresses move to that key. You will be asked to approve the move, and the key kept in this browser is removed afterwards.'
      : npubOnly
      ? 'Connect your signer app or browser extension so we can read your public key (npub). You are not signed in and nothing is saved on this site. Your private key stays in your signer.'
      : '';
    if (intro) { modal.appendChild(h('p', { class: 'pfg-hint', text: intro })); }
    // On the Get started screen the sign-in options stay hidden until "Sign in with Nostr" is pressed.
    var signinBox = h('div', { id: 'pfg-signin-box' }, [tabs, panel]);
    if (newFirst) {
      // TODO 149: "Get started" (new account / this browser's key) and "Already using Nostr?" each sit on their own card.
      signinBox.hidden = true;
      var revealRow = h('div', { class: 'pfg-row', id: 'pfg-signin-reveal', style: 'justify-content:center; margin-top:10px' }, [
        btn('Sign in with Nostr', 'pfg-btn-primary', function () { revealRow.hidden = true; signinBox.hidden = false; }),
      ]);
      modal.appendChild(h('div', { class: 'pfg-cards' }, [
        h('div', { class: 'pfg-card', id: 'pfg-card-new' }, [createBlock]),
        h('div', { class: 'pfg-card', id: 'pfg-card-nostr' }, [h('h3', { text: 'Already using Nostr?' }), revealRow, signinBox]),
      ]));
    } else {
      modal.appendChild(signinBox);
    }
    modal.appendChild(status);
    modal.appendChild(h('div', { class: 'pfg-row', style: 'margin-top:12px' }, [btn('Cancel', '', close)]));
    mount(modal, 'login');
    if (newFirst) { if (extFirst) { sel(tExt); tabExtension(); } } else if (extFirst) { sel(tExt); tabExtension(); } else { sel(tPaste); tabPaste(); }
  }

  /* ---------------- start ---------------- */
  showStart();
  if (hostingOn) {
    Host.on('session', function () { renderBar(); });
    if (Host.setUnlockUi) Host.setUnlockUi(unlockPrompt); // a key that still has its old passphrase asks for it here
    Host.resume().then(function (s) { if (s) { renderBar(); autoNewFeed = true; if (view === 'start') showStart(); } });
  }
})();
