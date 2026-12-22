/**
 * Publisher Feed Generator: hosted-mode client.
 *
 * Handles Nostr remote-signer (NIP-46) connection, NIP-98 signing, the cookie
 * session, and calls to the plugin's REST API. Private keys never reach this
 * site: the signer app holds the user's key. This script only holds a throwaway
 * "client key" used to talk to the signer over relays.
 *
 * Exposes window.PFGHosting.
 */
(function () {
  'use strict';

  var N = window.PFGNostr;
  var STORE_KEY = 'pfg_signer';

  var cfg = null;
  var pool = null;
  var signer = null;
  var clientSk = null;
  var pending = null; // in-flight nostrconnect attempt
  var session = null; // { pubkey, npub, csrf, expires, feeds }
  var listeners = {};

  /* ---------------- tiny event emitter ---------------- */
  function on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); }
  function emit(name, data) { (listeners[name] || []).forEach(function (fn) { try { fn(data); } catch (e) { /* ignore */ } }); }

  /* ---------------- storage (sessionStorage, may be unavailable) ---------------- */
  function store(val) {
    try {
      if (val === null) sessionStorage.removeItem(STORE_KEY);
      else sessionStorage.setItem(STORE_KEY, JSON.stringify(val));
    } catch (e) { /* private mode etc. */ }
  }
  function loadStore() {
    try { var s = sessionStorage.getItem(STORE_KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }

  /* ---------------- helpers ---------------- */
  function init(config) {
    cfg = config;
    if (!N) return false;
    // The library's default of 3 s per relay is too short on slow or distant connections (all relays then fail at once).
    pool = new N.SimplePool({ maxWaitForConnection: 15000 });
    return true;
  }

  function randomHex(bytes) {
    var a = new Uint8Array(bytes);
    crypto.getRandomValues(a);
    return N.bytesToHex(a);
  }

  /** Reject if `promise` has not settled within `ms` (so a silent signer never leaves the page waiting forever). */
  function withTimeout(promise, ms, message) {
    var t;
    return Promise.race([
      promise,
      new Promise(function (res, rej) { t = setTimeout(function () { rej(new Error(message)); }, ms); }),
    ]).then(function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; });
  }
  function signerWait() { return (cfg && cfg.signerTimeoutMs) || 60000; }

  function onauth(url) {
    // Some signers ask the user to approve in a browser page first.
    emit('auth-url', url);
  }

  function b64Json(obj) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
  }

  function apiError(res, body) {
    var e = new Error((body && body.message) || ('Request failed (' + res.status + ').'));
    e.status = res.status;
    e.code = body && body.code;
    e.errors = body && body.data && body.data.errors ? body.data.errors : [];
    return e;
  }

  /* ---------------- signer connection ---------------- */
  function clearSigner() {
    if (pending) { try { pending.cancel(); } catch (e) { /* ignore */ } pending = null; }
    if (signer) { try { signer.close(); } catch (e) { /* ignore */ } }
    signer = null; clientSk = null;
    store(null);
  }

  function remember(bp) {
    store({ sk: N.bytesToHex(clientSk), bp: { pubkey: bp.pubkey, relays: bp.relays, secret: bp.secret || null } });
  }

  /* ---------------- browser extension signer (NIP-07, for example Alby or nos2x) ---------------- */
  // The extension holds the key and shows its own approval prompts. `window.nostr` is looked up on every call
  // (never cached) so a reloaded or switched extension is picked up. Only a flag is kept in sessionStorage.
  function hasExtension() {
    var n = window.nostr;
    return !!n && typeof n === 'object' && typeof n.getPublicKey === 'function' && typeof n.signEvent === 'function';
  }

  function extensionSigner() {
    return {
      isExtension: true,
      getPublicKey: function () { return window.nostr.getPublicKey(); },
      signEvent: function (template) { return window.nostr.signEvent(template); },
      close: function () {},
    };
  }

  /** Connect to the browser extension. Resolves with the user's pubkey (hex). */
  async function connectExtension() {
    clearSigner();
    if (!hasExtension()) throw new Error('No Nostr browser extension was found on this page. Install one (for example Alby or nos2x), allow it on this site, then reload the page.');
    var pk;
    try {
      pk = await window.nostr.getPublicKey();
    } catch (e) {
      throw new Error('Your extension did not share your public key: ' + (e && e.message ? e.message : e));
    }
    if (typeof pk !== 'string' || !/^[0-9a-f]{64}$/i.test(pk)) throw new Error('Your extension returned something that is not a public key.');
    signer = extensionSigner();
    store({ ext: true });
    return pk.toLowerCase();
  }

  /** Connect using a pasted bunker:// link (or name@domain). Resolves with the user's pubkey (hex). */
  async function connectBunker(input) {
    clearSigner();
    input = String(input || '').trim();
    if (!input) throw new Error('Paste your bunker:// connection link first.');
    if (/^nostrconnect:/i.test(input)) throw new Error('That is a nostrconnect:// link. Paste a bunker:// link, or scan the QR code with your signer instead.');
    var bp = await N.parseBunkerInput(input);
    if (!bp || !bp.pubkey || !bp.relays || !bp.relays.length) throw new Error('That does not look like a valid bunker:// link.');
    clientSk = N.generateSecretKey();
    signer = N.BunkerSigner.fromBunker(clientSk, bp, { pool: pool, onauth: onauth });
    try {
      await signer.connect();
      var pk = await signer.getPublicKey();
      remember(bp);
      return pk;
    } catch (e) {
      clearSigner();
      throw new Error('Could not reach your signer: ' + (e && e.message ? e.message : e));
    }
  }

  /**
   * Start a nostrconnect:// attempt. Returns { uri, qr, done, cancel }.
   * `done` resolves with the user's pubkey once the signer approves.
   */
  function startNostrConnect() {
    clearSigner();
    clientSk = N.generateSecretKey();
    var sk = clientSk;
    var secret = randomHex(16);
    var relays = (cfg.relays || []).slice(0, 5);
    var uri = N.createNostrConnectURI({
      clientPubkey: N.getPublicKey(sk),
      relays: relays,
      secret: secret,
      name: cfg.siteName || 'Publisher feeds',
      url: location.origin,
      perms: ['sign_event:27235', 'get_public_key'],
    });
    var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var cancelled = false;
    // The signer library only says "subscription closed" when every relay has closed our request, and drops the
    // reason each relay gave. Keep those reasons so the error can name the relays and why they refused.
    var closeReasons = null;
    var diagPool = Object.create(pool);
    diagPool.subscribe = function (rl, filter, params) {
      var p2 = Object.assign({}, params), prev = params && params.onclose;
      p2.onclose = function (r) { closeReasons = r; if (prev) return prev.apply(this, arguments); };
      return pool.subscribe(rl, filter, p2);
    };
    // If every relay fails (a slow network, a relay blip), nothing is listening for the signer's reply while the QR
    // code is still on screen. So listen again until the signer answers, the person cancels, or 5 minutes pass.
    var started = Date.now(), retryMs = (cfg && cfg.retryMs) || 1500;
    function listen() {
      return N.BunkerSigner.fromURI(sk, uri, { pool: diagPool, onauth: onauth }, ac ? ac.signal : 300000).catch(function (e) {
        var again = !cancelled && /subscription closed/i.test(String(e && e.message ? e.message : e)) && Date.now() - started < 300000;
        if (!again) throw e;
        return new Promise(function (r) { setTimeout(r, retryMs); }).then(function () { return cancelled ? Promise.reject(new Error('Cancelled.')) : listen(); });
      });
    }
    var done = listen()
      .then(function (s) {
        if (cancelled) { try { s.close(); } catch (e) { /* ignore */ } throw new Error('Cancelled.'); }
        signer = s;
        emit('progress', 'Your signer connected. Asking it for your public key…');
        return withTimeout(s.getPublicKey(), signerWait(), 'Your signer connected but did not share your public key. Open your signer app, approve the request if it is waiting, then try again.').then(function (pk) {
          remember(s.bp || { pubkey: pk, relays: relays, secret: secret });
          pending = null;
          return pk;
        });
      })
      .catch(function (e) {
        pending = null;
        if (cancelled) throw new Error('Cancelled.');
        var detail = '';
        if (closeReasons && closeReasons.length) {
          detail = ' Relays: ' + closeReasons.map(function (c) { return c ? String(c.url).replace(/^wss?:\/\//, '') + ' (' + (c.reason || 'closed') + ')' : '?'; }).join(', ') + '.';
        }
        throw new Error('The signer did not connect: ' + (e && e.message ? e.message : e) + detail);
      });
    var attempt = {
      uri: uri,
      qr: N.qrSvg(uri),
      relays: relays,
      done: done,
      cancel: function () { cancelled = true; if (ac) { try { ac.abort(); } catch (e) { /* ignore */ } } },
    };
    pending = attempt;
    return attempt;
  }

  /* ---------------- key kept in this browser (for people with no signer app or extension) ---------------- */
  // The key is made here and kept in this browser's localStorage as {sk, name, created}: no passphrase. It only
  // works in this browser and is lost if the browser's data is cleared, so people who want a lasting account switch
  // to a signer or an extension. The server never sees the key. 0.9.3 and 0.9.4 wrapped the key with a passphrase
  // (PBKDF2 + AES-GCM, record version 2); such a key is opened once with its old passphrase and kept without one.
  var LOCAL_KEY = 'pfg_browser_key';

  function localGet() {
    try {
      var o = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null');
      if (!o || typeof o !== 'object') return null;
      if (typeof o.sk === 'string' && /^[0-9a-f]{64}$/i.test(o.sk)) return o;
      if (o.v === 2 && typeof o.salt === 'string' && typeof o.iv === 'string' && typeof o.ct === 'string') return o; // an old passphrase-protected key
      return null;
    } catch (e) { return null; }
  }
  function hasBrowserKey() { return !!localGet(); }
  function browserKeyName() { var k = localGet(); return k && typeof k.name === 'string' ? k.name : ''; }
  /** Does the key kept in this browser still need the passphrase it was given in 0.9.3 / 0.9.4 (once)? */
  function browserKeyNeedsOldPassphrase() { var k = localGet(); return !!k && k.v === 2; }

  function webCrypto() {
    var c = window.crypto;
    if (!c || !c.subtle || typeof window.TextEncoder === 'undefined') {
      throw new Error('This page cannot open a passphrase-protected key (it needs a secure https page in a current browser).');
    }
    return c;
  }
  function unb64(s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  /** The AES-GCM key for a passphrase (100k PBKDF2-SHA256 rounds over the record's salt). */
  async function passKey(pass, salt) {
    var s = webCrypto().subtle;
    var base = await s.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return s.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  /** Read an old passphrase-protected record back. A wrong passphrase is a plain, friendly error. */
  async function unwrapSk(rec, pass) {
    var aes = await passKey(pass, unb64(rec.salt));
    var pt;
    try {
      pt = await webCrypto().subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, aes, unb64(rec.ct));
    } catch (e) {
      throw new Error('That passphrase does not open the key kept in this browser.');
    }
    var hex = N.bytesToHex(new Uint8Array(pt));
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('That passphrase does not open the key kept in this browser.');
    return hex;
  }
  function saveBrowserKey(skHex, name, created) {
    var rec = { sk: skHex, name: String(name || '').trim().slice(0, 100), created: created || Math.floor(Date.now() / 1000) };
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(rec));
    } catch (e) {
      throw new Error('This browser would not let the page keep a key (private browsing, or storage is blocked). Please use a signer app or a browser extension instead.');
    }
    var back = localGet();
    if (!back || back.sk !== skHex) throw new Error('This browser would not let the page keep a key. Please use a signer app or a browser extension instead.');
  }
  function localSigner(skHex) {
    var sk = N.hexToBytes(skHex);
    return {
      isLocal: true,
      getPublicKey: function () { return Promise.resolve(N.getPublicKey(sk)); },
      signEvent: function (template) { return Promise.resolve(N.finalizeEvent(template, sk)); },
      close: function () {},
    };
  }
  /**
   * Open a key from 0.9.3 / 0.9.4 with its old passphrase and keep it without one from now on. Resolves with the
   * key hex. (A key that is already kept without a passphrase needs no call: see browserKeyHex.)
   */
  async function unlockBrowserKey(pass) {
    var rec = localGet();
    if (!rec) throw new Error('No key is kept in this browser.');
    if (typeof rec.sk === 'string') return rec.sk.toLowerCase();
    var p = String(pass || '');
    if (!p) throw new Error('Enter the passphrase you gave this key.');
    var hex = (await unwrapSk(rec, p)).toLowerCase();
    saveBrowserKey(hex, typeof rec.name === 'string' ? rec.name : '', rec.created); // from now on: no passphrase
    return hex;
  }
  /** The key hex kept in this browser, asking the app for the old passphrase once if the key still has one. Null when there is none. */
  async function browserKeyHex() {
    var rec = localGet();
    if (!rec) return null;
    if (typeof rec.sk === 'string') return rec.sk.toLowerCase();
    if (typeof unlockUi !== 'function') return null;
    return unlockUi(rec);
  }
  var unlockUi = null; // set by the app: asks for the old passphrase and resolves with the key hex

  /**
   * The key kept in this browser as a signer. It never becomes the active signer here: an upgrade needs this old
   * key's signer while the newly connected extension stays connected. Null when there is no key kept in this browser.
   */
  async function browserKeySigner() {
    var hex = await browserKeyHex();
    return hex ? localSigner(hex) : null;
  }
  /**
   * For a request that needs a signature with nothing connected at all: the key kept in this browser becomes the
   * signer. Null when there is no such key.
   */
  async function localSignerReady() {
    if (signer && signer.isLocal) return signer;
    if (signer) return null; // some other signer is connected (hasSigner() would not have asked for this)
    var sg = await browserKeySigner();
    if (!sg) return null;
    signer = sg;
    store({ local: true });
    return signer;
  }
  /** Make a new key in this browser and use it. Resolves with the public key (hex). */
  async function createBrowserAccount(name) {
    clearSigner();
    var skHex = N.bytesToHex(N.generateSecretKey());
    saveBrowserKey(skHex, name);
    signer = localSigner(skHex);
    store({ local: true });
    return N.getPublicKey(N.hexToBytes(skHex));
  }
  /** Use the key kept in this browser. Resolves with the public key (hex). */
  async function connectBrowserKey(pass) {
    clearSigner();
    if (!localGet()) throw new Error('No key is kept in this browser.');
    var skHex = await unlockBrowserKey(pass);
    signer = localSigner(skHex);
    store({ local: true });
    return N.getPublicKey(N.hexToBytes(skHex));
  }
  /** Delete the key kept in this browser. Anything signed in with it becomes unreachable. */
  function forgetBrowserKey() {
    try { localStorage.removeItem(LOCAL_KEY); } catch (e) { /* ignore */ }
    clearSigner();
  }

  /**
   * Rebuild the signer after a page reload (same tab only). A key kept in this browser is simply picked up again;
   * a key that still has its old passphrase is opened the next time a signature is needed (see localSignerReady).
   */
  function restoreSigner() {
    if (signer) return true;
    var s = loadStore();
    if (s && s.local === true) {
      var rec = localGet();
      if (rec && typeof rec.sk === 'string') { signer = localSigner(rec.sk.toLowerCase()); return true; }
      return false;
    }
    if (s && s.ext === true) {
      if (!hasExtension()) return false; // the extension is gone or not ready: the user signs in again
      signer = extensionSigner();
      return true;
    }
    if (!s || !s.sk || !s.bp) return false;
    try {
      clientSk = N.hexToBytes(s.sk);
      signer = N.BunkerSigner.fromBunker(clientSk, s.bp, { pool: pool, onauth: onauth });
      return true;
    } catch (e) {
      clearSigner();
      return false;
    }
  }

  function hasSigner() { return !!signer || restoreSigner(); }

  /* ---------------- REST ---------------- */
  async function rawFetch(method, url, body, headers) {
    var opts = { method: method, credentials: 'same-origin', headers: Object.assign({ Accept: 'application/json' }, headers || {}) };
    if (body !== undefined && body !== null) {
      opts.body = typeof body === 'string' ? body : JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
    var res = await fetch(url, opts);
    var data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    return { res: res, data: data };
  }

  async function getNonce() {
    var r = await rawFetch('POST', cfg.urls.nonce);
    if (!r.res.ok || !r.data || !r.data.nonce) throw apiError(r.res, r.data);
    return r.data.nonce;
  }

  /** Build and sign a NIP-98 HTTP auth event bound to url, method, optional body, and a fresh nonce. */
  async function signHttpAuth(url, method, bodyString, withSigner) {
    if (!withSigner && !hasSigner()) {
      // A key kept in this browser that still has its old passphrase is opened first.
      var ready = await localSignerReady();
      if (!ready) throw new Error('Your signer is not connected. Please sign in again.');
    }
    var sg = withSigner || signer;
    var nonce = await getNonce();
    var tags = [['u', url], ['method', method], ['nonce', nonce]];
    if (bodyString) tags.push(['payload', N.sha256Hex(bodyString)]);
    var template = { kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: tags, content: '' };
    try {
      return await sg.signEvent(template);
    } catch (e) {
      throw new Error('Your signer did not approve the request: ' + (e && e.message ? e.message : e));
    }
  }

  /** Sign in: the signer proves control of a key, the server starts a cookie session. */
  async function login() {
    emit('progress', 'Signing in. Your signer may ask you to approve a sign-in request…');
    var event = await withTimeout(signHttpAuth(cfg.urls.login, 'POST', null), Math.max(signerWait(), 120000), 'Your signer did not answer the sign-in request. Open your signer app, approve it if it is waiting, then try again.');
    var r = await rawFetch('POST', cfg.urls.login, { event: event, browserKey: !!(signer && signer.isLocal) });
    if (!r.res.ok) throw apiError(r.res, r.data);
    session = r.data;
    emit('session', session);
    return session;
  }

  /** Reuse an existing cookie session after a reload. Returns the session or null. */
  async function resume() {
    var r;
    try { r = await rawFetch('GET', cfg.urls.me); } catch (e) { return null; }
    if (!r.res.ok) { session = null; return null; }
    session = r.data;
    emit('session', session);
    return session;
  }

  /**
   * Authenticated call. Sends the CSRF header; if the server answers 428 the
   * signer is asked for a fresh signature and the call is retried once.
   */
  async function api(method, url, body) {
    if (!session) throw new Error('Not signed in.');
    var bodyString = body !== undefined && body !== null ? JSON.stringify(body) : null;
    var headers = { 'X-PFG-CSRF': session.csrf };
    var r = await rawFetch(method, url, bodyString, headers);
    if (r.res.status === 428) {
      emit('confirm-needed', true);
      try {
        var ev = await signHttpAuth(url, method, bodyString);
        headers['X-PFG-Auth'] = b64Json(ev);
        r = await rawFetch(method, url, bodyString, headers);
      } finally {
        emit('confirm-needed', false);
      }
    }
    if (r.res.status === 401 || (r.res.status === 403 && r.data && r.data.code === 'pfg_csrf')) {
      session = null;
      emit('session', null);
    }
    if (!r.res.ok) throw apiError(r.res, r.data);
    return r.data;
  }

  /**
   * Move a browser-key account to a safer signer. `connect` is one of the connect functions (extension, bunker or
   * QR) and resolves with the new key. The old key (kept in this browser) and the new key each sign one request,
   * and the server moves the account only if both are valid. On success the old key is removed from this browser.
   * On any failure the browser key stays signed in.
   */
  async function upgradeAccount(connect) {
    if (!session || session.kind !== 'browser') throw new Error('Only an account made with a key kept in this browser can be upgraded.');
    var lk = localGet();
    if (!lk) throw new Error('The key for this account is not kept in this browser, so it cannot be upgraded from here.');
    var oldSigner = await browserKeySigner(); // an old passphrase is asked for once if the key still has one
    if (!oldSigner) throw new Error('The passphrase for the key kept in this browser is needed to move this account to a signer. Please enter it and try again.');
    var newPk;
    try {
      newPk = await (typeof connect === 'function' ? connect() : connect);
      var newSigner = signer;
      if (String(newPk).toLowerCase() === session.pubkey) throw new Error('That is the same key you are signed in with. Connect a signer app or browser extension with a different key.');
      var body = JSON.stringify({ newPubkey: String(newPk).toLowerCase() });
      emit('progress', 'Confirm the move in your signer…');
      var evOld = await signHttpAuth(cfg.urls.upgrade, 'POST', body, oldSigner);
      var evNew = await withTimeout(signHttpAuth(cfg.urls.upgrade, 'POST', body, newSigner), Math.max(signerWait(), 120000), 'Your signer did not answer. Open your signer app, approve the request if it is waiting, then try again.');
      var r = await rawFetch('POST', cfg.urls.upgrade, body, { 'X-PFG-CSRF': session.csrf, 'X-PFG-Auth': b64Json(evOld), 'X-PFG-Auth-New': b64Json(evNew) });
      if (!r.res.ok) throw apiError(r.res, r.data);
      session = r.data;
      try { localStorage.removeItem(LOCAL_KEY); } catch (e) { /* ignore */ }
      emit('session', session);
      return session;
    } catch (e) {
      // Put the browser key back as the active signer so the person stays signed in.
      clearSigner();
      signer = oldSigner;
      store({ local: true });
      throw e;
    }
  }

  async function logout() {
    try { if (session) await rawFetch('POST', cfg.urls.logout, null, { 'X-PFG-CSRF': session.csrf }); } catch (e) { /* ignore */ }
    session = null;
    clearSigner();
    emit('session', null);
  }

  /* ---------------- Nostr profile (read only, no signing) ---------------- */
  // Relays that usually hold profiles. The site's signer relays (Settings) are tried too.
  var PROFILE_RELAYS = ['wss://purplepag.es', 'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

  function profileRelays() {
    var all = (cfg && cfg.relays ? cfg.relays : []).concat(PROFILE_RELAYS), seen = {}, out = [];
    all.forEach(function (u) { if (typeof u === 'string' && /^wss:\/\//i.test(u) && !seen[u]) { seen[u] = true; out.push(u); } });
    return out.slice(0, 8);
  }

  /**
   * Fetch the newest profile (kind 0) for a public key (hex) straight from relays.
   * Resolves with the parsed profile object, or null if none was found in time. Never rejects.
   */
  async function fetchProfile(pubkeyHex) {
    if (!pool || !/^[0-9a-f]{64}$/i.test(String(pubkeyHex || ''))) return null;
    var timer;
    try {
      var lookup = pool.get(profileRelays(), { kinds: [0], authors: [pubkeyHex.toLowerCase()] }, { maxWait: 5000 });
      var timeout = new Promise(function (resolve) { timer = setTimeout(function () { resolve(null); }, 8000); });
      var ev = await Promise.race([lookup, timeout]);
      if (!ev || ev.kind !== 0 || String(ev.pubkey).toLowerCase() !== pubkeyHex.toLowerCase()) return null;
      var content = JSON.parse(ev.content);
      return content && typeof content === 'object' && !Array.isArray(content) ? content : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function npubOf(pubkeyHex) { return N.nip19.npubEncode(pubkeyHex); }

  /* ---------------- feed helpers ---------------- */
  function feedUrl(id) { return cfg.urls.feedTemplate.replace(/\/0$/, '/' + encodeURIComponent(id)); }

  /** The app provides the passphrase prompt: it resolves with the unlocked key, or rejects. */
  function setUnlockUi(fn) { unlockUi = typeof fn === 'function' ? fn : null; }

  window.PFGHosting = {
    init: init,
    on: on,
    connectBunker: connectBunker,
    createBrowserAccount: createBrowserAccount,
    connectBrowserKey: connectBrowserKey,
    unlockBrowserKey: unlockBrowserKey,
    setUnlockUi: setUnlockUi,
    hasBrowserKey: hasBrowserKey,
    browserKeyNeedsOldPassphrase: browserKeyNeedsOldPassphrase,
    browserKeyName: browserKeyName,
    forgetBrowserKey: forgetBrowserKey,
    upgradeAccount: upgradeAccount,
    hasExtension: hasExtension,
    connectExtension: connectExtension,
    startNostrConnect: startNostrConnect,
    hasSigner: hasSigner,
    fetchProfile: fetchProfile,
    npubOf: npubOf,
    forgetSigner: clearSigner,
    login: login,
    resume: resume,
    logout: logout,
    getSession: function () { return session; },
    listFeeds: function () { return api('GET', cfg.urls.feeds); },
    getFeed: function (id) { return api('GET', feedUrl(id)); },
    createFeed: function (slug, feed, emailCode) { var b = { slug: slug, feed: feed }; if (emailCode) b.emailCode = emailCode; return api('POST', cfg.urls.feeds, b); },
    /** Email a one-time code to the contact address; a new feed is saved only with that code. */
    sendEmailCode: function (email) { return api('POST', cfg.urls.emailCode, { email: email }); },
    updateFeed: function (id, feed, emailCode) { var b = { feed: feed }; if (emailCode) b.emailCode = emailCode; return api('PUT', feedUrl(id), b); },
    /** Upload (or replace) the account's profile picture: the base64 of a JPG, PNG or WebP. Resolves with { url }. */
    uploadPicture: function (base64) { return api('POST', cfg.urls.picture, { data: base64 }); },
    deleteFeed: function (id) { return api('DELETE', feedUrl(id)); },
    // Tell apps this feed has moved (writes itunes:new-feed-url and publishes). Needs a fresh signature.
    moveFeed: function (id, newFeedUrl) { return api('POST', feedUrl(id) + '/move', { newFeedUrl: newFeedUrl }); },
  };
})();
