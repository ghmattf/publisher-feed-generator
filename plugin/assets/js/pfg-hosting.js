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
    pool = new N.SimplePool();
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
    var done = N.BunkerSigner.fromURI(sk, uri, { pool: pool, onauth: onauth }, ac ? ac.signal : 300000)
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
        throw new Error('The signer did not connect: ' + (e && e.message ? e.message : e));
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
  // The key is made here and kept in this browser's localStorage, wrapped with a passphrase through WebCrypto
  // (PBKDF2 + AES-GCM): localStorage only ever holds ciphertext, so a script running on this origin or a copy of
  // the browser profile cannot read the key itself. The server never sees the key or the passphrase. There is no
  // backup of either, so people who want a lasting account switch to a signer or an extension.
  var LOCAL_KEY = 'pfg_browser_key';
  var MIN_PASS = 8;
  var unlockedSk = null; // the passphrase has been typed: the key hex, only for as long as this page lives
  var unlockUi = null; // set by the app: shows the passphrase prompt and resolves with the unlocked key

  function localGet() {
    try {
      var o = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null');
      if (!o || typeof o !== 'object') return null;
      if (typeof o.sk === 'string' && /^[0-9a-f]{64}$/i.test(o.sk)) return o; // an older key with no passphrase
      if (o.v === 2 && typeof o.salt === 'string' && typeof o.iv === 'string' && typeof o.ct === 'string') return o;
      return null;
    } catch (e) { return null; }
  }
  function hasBrowserKey() { return !!localGet(); }
  function browserKeyName() { var k = localGet(); return k && typeof k.name === 'string' ? k.name : ''; }
  /** Is the key kept in this browser wrapped with a passphrase yet? (Keys made before this are not.) */
  function browserKeyProtected() { var k = localGet(); return !!k && k.v === 2; }
  /** Has the passphrase been typed during this page's life, so the key can sign? */
  function browserKeyUnlocked() { return !!unlockedSk; }

  function webCrypto() {
    var c = window.crypto;
    if (!c || !c.subtle || !c.getRandomValues || typeof window.TextEncoder === 'undefined') {
      throw new Error('This page cannot protect a key with a passphrase (it needs a secure https page in a current browser). Please use a signer app or a browser extension instead.');
    }
    return c;
  }
  function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }
  function unb64(s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  /** The AES-GCM key for a passphrase (100k PBKDF2-SHA256 rounds over a fresh 16-byte salt). */
  async function passKey(pass, salt) {
    var s = webCrypto().subtle;
    var base = await s.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return s.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  /** Hide a key hex behind a passphrase. Returns the stored part of the record (no name, no date). */
  async function wrapSk(skHex, pass) {
    var c = webCrypto();
    var salt = c.getRandomValues(new Uint8Array(16));
    var iv = c.getRandomValues(new Uint8Array(12));
    var aes = await passKey(pass, salt);
    var ct = await c.subtle.encrypt({ name: 'AES-GCM', iv: iv }, aes, N.hexToBytes(skHex));
    return { v: 2, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  }
  /** Read a wrapped record back with its passphrase. A wrong passphrase is a plain, friendly error. */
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
  function checkPass(pass, what) {
    var p = String(pass || '');
    if (p.length < MIN_PASS) throw new Error('Please ' + what + ' a passphrase of at least ' + MIN_PASS + ' characters.');
    return p;
  }
  /** The key is unwrapped: remember it in memory only. The active signer is left alone. */
  function rememberUnlocked(skHex) {
    var hex = String(skHex || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('That passphrase does not open the key kept in this browser.');
    unlockedSk = hex;
    return hex;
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
   * The key kept in this browser as a signer, unlocking it with its passphrase when it is locked (the app
   * shows the prompt). It never becomes the active signer here: an upgrade needs this old key's signer while
   * the newly connected extension stays connected. Null when there is no key kept in this browser.
   */
  async function browserKeySigner() {
    if (!unlockedSk) {
      var rec = localGet();
      if (!rec) return null;
      if (typeof unlockUi !== 'function') return null;
      rememberUnlocked(await unlockUi(rec));
    }
    return localSigner(unlockedSk);
  }
  /**
   * For a request that needs a signature with nothing connected at all: the key kept in this browser,
   * unlocked here if needed, becomes the signer. Null when there is no such key.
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
  /**
   * Unwrap the key kept in this browser with a passphrase (or, for a key made before passphrases, protect it
   * with the one typed just now). Resolves with the key hex. The key is remembered for this page's life only:
   * making it the signer is up to the caller (connectBrowserKey, or whoever asked for a signature).
   */
  async function unlockBrowserKey(pass) {
    var rec = localGet();
    if (!rec) throw new Error('No key is kept in this browser.');
    if (typeof rec.sk === 'string') {
      var p = checkPass(pass, 'choose');
      var wrapped = await wrapSk(rec.sk, p);
      wrapped.name = typeof rec.name === 'string' ? rec.name : '';
      wrapped.created = rec.created || Math.floor(Date.now() / 1000);
      try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(wrapped));
      } catch (e) {
        throw new Error('This browser would not let the page save the protected key. Please use a signer app or a browser extension instead.');
      }
      if (!browserKeyProtected()) throw new Error('This browser would not let the page save the protected key. Please use a signer app or a browser extension instead.');
      return rememberUnlocked(rec.sk);
    }
    var p2 = checkPass(pass, 'enter');
    return rememberUnlocked(await unwrapSk(rec, p2));
  }
  /** Make a new key in this browser, protected by a passphrase, and use it. Resolves with the public key (hex). */
  async function createBrowserAccount(name, pass) {
    clearSigner();
    unlockedSk = null;
    var p = checkPass(pass, 'choose');
    var skHex = N.bytesToHex(N.generateSecretKey());
    var rec;
    try {
      rec = await wrapSk(skHex, p);
    } catch (e) {
      throw new Error((e && e.message) || 'This browser could not protect a key with a passphrase.');
    }
    rec.name = String(name || '').trim().slice(0, 100);
    rec.created = Math.floor(Date.now() / 1000);
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(rec));
    } catch (e) {
      throw new Error('This browser would not let the page keep a key (private browsing, or storage is blocked). Please use a signer app or a browser extension instead.');
    }
    if (!browserKeyProtected()) throw new Error('This browser would not let the page keep a key. Please use a signer app or a browser extension instead.');
    rememberUnlocked(skHex);
    signer = localSigner(skHex);
    store({ local: true });
    return N.getPublicKey(N.hexToBytes(skHex));
  }
  /** Use the key kept in this browser (its passphrase is asked for). Resolves with the public key (hex). */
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
    unlockedSk = null;
    clearSigner();
  }

  /**
   * Rebuild the signer after a page reload (same tab only). A key kept in this browser stays locked after a
   * reload: its passphrase is asked for the next time a signature is needed (see localSignerReady).
   */
  function restoreSigner() {
    if (signer) return true;
    var s = loadStore();
    if (s && s.local === true) {
      if (unlockedSk) { signer = localSigner(unlockedSk); return true; }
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
      // The key kept in this browser is locked after a reload: ask for its passphrase first.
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
    var oldSigner = await browserKeySigner(); // the passphrase is asked for if the key is still locked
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
      unlockedSk = null;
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
    unlockedSk = null; // signing out locks the key kept in this browser again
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
    browserKeyProtected: browserKeyProtected,
    browserKeyUnlocked: browserKeyUnlocked,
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
    createFeed: function (slug, feed) { return api('POST', cfg.urls.feeds, { slug: slug, feed: feed }); },
    updateFeed: function (id, feed) { return api('PUT', feedUrl(id), { feed: feed }); },
    deleteFeed: function (id) { return api('DELETE', feedUrl(id)); },
    // Tell apps this feed has moved (writes itunes:new-feed-url and publishes). Needs a fresh signature.
    moveFeed: function (id, newFeedUrl) { return api('POST', feedUrl(id) + '/move', { newFeedUrl: newFeedUrl }); },
  };
})();
