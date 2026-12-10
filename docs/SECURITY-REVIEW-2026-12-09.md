# Security audit: Publisher Feed Generator 0.9.12

Date: 2026-12-09. Requested by the owner (TODO 131). Read-only code review: no code was changed as part of the review and nothing was run against a live site.

## Scope

Read in full: every file in `plugin/includes/` (`class-pfg-auth.php`, `class-pfg-nostr.php`, `class-pfg-rest.php`, `class-pfg-lookup.php`, `class-pfg-storage.php`, `class-pfg-feed.php`, `class-pfg-xml.php`, `class-pfg-page.php`, `class-pfg-verify.php`, `class-pfg-notify.php`, `class-pfg-admin.php`, `class-pfg-settings.php`, `class-pfg-installer.php`, `class-pfg-shortcode.php`), `plugin/publisher-feed-generator.php`, `plugin/uninstall.php`, and the front-end `plugin/assets/js/pfg-app.js`, `pfg-editor.js`, `pfg-core.js`, `pfg-hosting.js`.

Searches run over all of the above for: unescaped output, raw SQL, URL/SSRF handling, the permission callback and ownership check of every REST route, nonce/CSRF/fresh-signature coverage, path construction, XML and HTML injection, and (`innerHTML`, `eval`, `document.write`, `javascript:` sinks, `postMessage`, `localStorage`/`sessionStorage`, `JSON.parse`) in the JS.

Not reviewed: `assets/js/nostr-bundle.js` (generated, third-party, minified), the web-server and Cloudflare configuration, WordPress core, other plugins and the theme. Not tested dynamically.

## Result

No critical or high finding, and nothing that lets an unauthenticated visitor read or change someone else's data. Six new findings, all availability or hardening: one medium-low (1), three low (2, 3, 4) and two informational (5, 6). They are in `docs/TODO.md` as 132–137 with the same "do not implement until the owner says so" rule as the previous review.

The 2026-11-27 review was re-checked against this code: nothing has regressed. 69 (CORS), 70 (feed relay), 71 (nonce before signature), 74 (atomic limiter), 75 (feed count race), 76 (temp files) and 78 (search amplification) are confirmed implemented; 67, 68, 72, 73 and 77 remain exactly as recorded there (open or accepted).

Follow-up (2026-12-10): the owner picked findings 3 and 5 only. Both are fixed; findings 1, 2, 4 and 6 stay open in `docs/TODO.md` as 132, 133, 135 and 137.

## New findings

### Medium (availability)

**1. The public release-check endpoint can occupy a worker for about half a minute, with no lock between callers.** (TODO 132)

`PFG_Page::compute_checks()` reads up to `MAX_CHECK = 30` release feeds, each with an 8-second timeout, under a 25-second budget:

```php
// class-pfg-page.php:21, 243, 246, 254-255
const MAX_CHECK = 30;  // release feeds read for the confirmation badges.
...
$rels = array_slice( self::releases_of( $m ), 0, self::MAX_CHECK );
...
$end  = microtime( true ) + 25;
...
if ( microtime( true ) < $end && ! empty( $r['feedUrl'] ) ) {
    $xml = PFG_Lookup::fetch_feed( $r['feedUrl'] );
```

It is reached from `GET /pfg/v1/page/{slug}/releases`, which has `permission_callback` `perm_public` (`class-pfg-rest.php:86`) and is limited only to 60 requests per 300 seconds per IP (`class-pfg-page.php:274`). There is no lock around the compute: `cached_checks()` only reads the transient, so N simultaneous requests for the same slug do the same work N times.

Consequences:

- One IP can open 60 concurrent requests for a slug it knows (feed page addresses are public) and hold 60 PHP workers for up to roughly 25–33 seconds each while opening up to 1 800 outbound connections.
- The result is cached for an hour when any fetch succeeded, but for only 300 seconds when every fetch failed (`class-pfg-page.php:269`). A feed listing release feeds that are unreachable therefore repeats the full 25-second run every 5 minutes, triggered by any visitor.
- Work can be re-triggered for every published feed, since the cache key is derived from the feed's own content (`check_key()`).

`wp_safe_remote_get` still bounds the blast radius to public addresses and 2 MB per body, and nothing sensitive is returned (only badge state and an artist name), so this is an availability issue, not disclosure.

Fix options: cut the budget to a couple of seconds; fetch only two or three feeds per request and let the browser ask again (the "Checking…" UI already exists); or run the checks in the background and leave the page on "Checking…". A simple per-slug in-flight lock would at least stop the stampede.

### Low

**2. One shared bucket holds the whole site's email verification codes, and a handful of addresses can drain it.** (TODO 133)

```php
// class-pfg-verify.php:24-26, 46-51
const PER_IP_HOUR      = 10;
const PER_IP_DAY       = 20;
const SITE_DAY         = 100;
...
array( 'ecsend_site', self::SITE_DAY, DAY_IN_SECONDS, 'site' ),
```

The last line counts against the constant string `'site'`, so every caller shares 100 codes per day. `/me/feeds/email-code` needs only a session (`class-pfg-rest.php:105`), accounts are free (any Nostr key signs in), and the only barriers in front of the site-wide cap are the per-IP caps of 10 per hour and 20 per day. About five IPv4 addresses — or five IPv6 /64s, since `ip_bucket()` groups by /64 — consume the site's 100 codes, and every new feed save is refused with `pfg_email_code` until the window rolls over. Ordinary traffic draws on the same pool, so a busy day can exhaust it without an attacker at all.

Feed *editing* is unaffected; only new feeds and contact-email changes need a code.

Fix options: raise `SITE_DAY` a long way (the per-account and per-IP limits are the real control), or give the site cap a reserve that one account/IP cannot reach.

**3. Two XML parse paths skip the DOCTYPE/ENTITY guard used everywhere else.** (TODO 134 — fixed 2026-12-10)

```php
// class-pfg-storage.php:610 (adopt_from_url) and :653 (feed_website)
$ok   = $xml && $doc->loadXML( $xml, LIBXML_NONET );
```

Both reject oversized input and use `LIBXML_NONET`, but neither refuses `<!DOCTYPE` / `<!ENTITY` first, unlike `PFG_Page::channel_of()` (`class-pfg-page.php:103`) and the JS importer (`pfg-core.js:679`), which both check explicitly.

The exposure is small: `adopt_from_url` parses a file the administrator pointed at inside this site's uploads folder, `feed_website` parses a file the plugin itself wrote, and PHP's libxml2 (2.9+) neither substitutes entities by default nor fetches them with `LIBXML_NONET`. It is a consistency gap rather than a live hole. Fix: apply the same pre-check in both places.

*Fixed 2026-12-10:* both paths now refuse `<!DOCTYPE` / `<!ENTITY` before `loadXML`, worded like `channel_of()`. Tests added in `tests/integ.php` ("a file with a DOCTYPE or entity declaration is refused", both paths).

**4. The payments lock for in-browser keys does not cover the support split.** (TODO 135)

```php
// class-pfg-rest.php:365-367
$has_recipients = ! empty( $model['value']['recipients'] );
$has_funding    = ! empty( $model['funding']['url'] );
if ( $has_recipients || $has_funding ) {
```

A browser-key account may still change (including setting to 0) the "Support the developers" splits, so the stated goal of the lock — "a stolen browser key must not be able to redirect money" — is not fully met for that block. The blast radius is limited: `PFG_Feed::support_rows()` only ever returns the site's configured names, addresses and types (`class-pfg-feed.php:524-541`), so no value can be pointed at an attacker's own address, only removed from the configured recipients. A fresh signature is still required, because `payment_fingerprint()` includes `support` (`class-pfg-feed.php:581`).

Decide whether to include `$model['support']` in the lock; if not, it is worth saying in the code that this is deliberate.

### Informational

**5. The public feed page sends only two response headers.** (TODO 136 — fixed 2026-12-10)

```php
// class-pfg-page.php:59-61
header( 'Content-Type: text/html; charset=utf-8' );
header( 200 === $r['code'] ? 'Cache-Control: public, max-age=300' : 'Cache-Control: no-store' );
header( 'Referrer-Policy: strict-origin-when-cross-origin' );
```

There is no `X-Content-Type-Options: nosniff` and no frame protection (`X-Frame-Options` / `frame-ancestors`), both free. A Content-Security-Policy was declined by the owner for the generator page (DECISIONS 38) and is not proposed again here. Separately, `max-age=300` means a feed page suspended or deleted just after being cached can stay visible in a shared cache for up to five minutes.

*Fixed 2026-12-10:* `X-Content-Type-Options: nosniff` and `X-Frame-Options: SAMEORIGIN` are now sent on the public page. `max-age=300` was deliberately left as it is (the owner's call); no CSP was added.

**6. `/config` publishes the site's settings to anyone.** (TODO 137)

`PFG_Rest::client_config()` (`class-pfg-rest.php:208-244`) is served by an unauthenticated route and includes the relay list, the support recipients, the "more information" link and the account/feed limits. None of it is secret — the recipients and relays are in the feed XML and the page anyway — and the editor needs it, so this is noted only so the choice is explicit: anything added to `client_config()` in future should be treated as public.

## Re-checked and still correct

- **Route authorisation.** Every REST route has a `permission_callback`; every `id` route goes through `owned_feed()` (account match, not deleted); all state-changing routes require a session, a CSRF header and `application/json`; no `wp_ajax_nopriv_*` and no unauthenticated `admin_post_*`.
- **Fresh signature (rule 3).** Payment recipients, funding link and support splits are all inside `payment_fingerprint()`; `route_delete` and `route_move` call `verify_fresh_auth()`; `route_upgrade` requires both old and new keys to sign different nonces for the same URL and body, and spends the nonces only after the cheap checks.
- **NIP-98.** Kind, ±60 s window, URL (scheme-insensitive, fragment-stripped), method, payload hash and nonce are all checked; the event id is recomputed before the signature; signature verification happens after the single-use nonce is spent (`class-pfg-nostr.php:415-466`).
- **Sessions and nonces.** Tokens and CSRF values are stored only as SHA-256 hashes, compared with `hash_equals`, the cookie is `HttpOnly` + `SameSite=Strict` + `Secure` when `is_ssl()`, and sessions are ended when an account's key changes.
- **Rate limits.** Atomic, in their own table, with an IPv6 /64 bucket; login, nonce, fresh-auth (through nonce issuance), lookup, page releases, feed writes and email codes are all covered.
- **SSRF (rule 6).** Every user-supplied URL goes through `wp_safe_remote_get` with an `https://` regex, a size limit and a redirect limit; `looks_like_feed()` restricts what the open lookup route hands back. The only plain `wp_remote_get` is against the fixed Music Index base URL with an encoded path (`class-pfg-lookup.php:140`).
- **Paths (rule 4/1).** Slugs are matched against `^[a-z0-9][a-z0-9_-]{2,39}$` plus a reserved list, writes go through `realpath()` containment, a temp file and `rename()`, and the legacy sub-directory is regex-checked when recorded.
- **SQL.** Every dynamic query uses `$wpdb->prepare()` with a literal table name from `table()`; the schema has unique keys on pubkey, token hash, slug and GUID.
- **Output escaping.** Admin, public page and notify output all use `esc_html` / `esc_attr` / `esc_url` / `esc_textarea`; the two `phpcs:ignore` echoes are fed values built by the same function.
- **XML (rule 1).** `esc_attr` escapes `& < > "` and every attribute in `class-pfg-xml.php` is double-quoted; `esc_text` escapes `& < >`; attribute *names* are regex-checked before they are used (`class-pfg-feed.php:486`); unknown attributes stay off in hosted mode (`allow_attrs` is `false` in both PHP callers).
- **Front-end JS.** Everything is built with `createElement` / `textContent`; the only `innerHTML` in the four source files is the locally generated QR SVG (`pfg-app.js:639`), which contains no input text. No `eval`, `new Function`, `document.write`, `postMessage` or `srcdoc`. The signer's approval URL is scheme-checked before it becomes an `href` (`pfg-app.js:605`). Every `localStorage` / `sessionStorage` access is inside `try`/`catch` (rule 7).
- **Email.** Recipients are validated with `is_email()` before use, subjects are built from the site name (newlines stripped) and the slug (restricted charset), `wp_mail()` is called without custom headers, and sending is capped at 10 per address per hour.

## Already known or accepted — not repeated as new findings

67 (upgrade path to payments, owner's alternative shipped), 68 (plaintext `localStorage` key, open and accepted after DECISIONS 39), 70 (open feed relay, now feed-shaped only), 72 (cookie `Secure`/`__Host-`), 73 (`trust_cf_ip`), 77 (nginx and the suspended folder), the declined cool-down (67) and the declined CSP (DECISIONS 38).

Two behaviours that look like findings but are deliberate, and are recorded here so they are not re-raised:

- **Email as a reflector.** Any account can put an address into its own feed and cause up to 10 templated emails an hour to it (`class-pfg-notify.php:9-10`). Bounded by design; the subject carries no user text.
- **Free accounts.** Creating an account costs nothing, so account-level limits are weak by themselves; the email-code caps are what bound feed creation.

## Verification

`bash tests/run-all.sh` on commit `e712171` (code identical to `9310c52`, v0.9.12) finished with `ALL CHECKS PASSED`. That suite runs the real PHP classes against SQLite with real Nostr signatures and the JS in jsdom. It does **not** run a real WordPress, a real signer app or the live Music Index API, and nothing here was verified against a live site.

The 2026-12-10 fix for findings 3 and 5 was checked the same way (`ALL CHECKS PASSED`, offline), including two new tests for the DOCTYPE/ENTITY guard.
