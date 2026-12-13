<?php
require __DIR__ . '/wpenv.php';
$fails = 0; function ok($c, $m){ global $fails; echo ($c ? 'ok  : ' : 'FAIL: ') . $m . "\n"; if (!$c) $fails++; }
$B = 'https://phafe.com/wp-json/pfg/v1';
function sign($sk, $url, $method, $nonce, $body = '', $ts = ''){ return json_decode(shell_exec('node ' . escapeshellarg(__DIR__ . '/sign.cjs') . ' ' . implode(' ', array_map('escapeshellarg', [$sk, $url, $method, $nonce, $body, $ts]))), true); }
function nonce(){ return PFG_Auth::issue_nonce()['nonce']; }
// route table mirrors register_routes
PFG_Verify::$required = false; // the older tests create feeds without a code; the code tests below switch it on
function call($method, $route, $body = null, $headers = []){
  PFG_Auth::$session = null;
  $req = new WP_REST_Request($method, '/pfg/v1' . $route, $body, $headers);
  $id = null; if (preg_match('#^/me/feeds/(\d+)(/move)?$#', $route, $m)) { $id = $m[1]; $req['id'] = $id; }
  $perm = in_array($route, ['/auth/nonce', '/auth/login'], true) ? 'perm_hosting' : (strpos($route, '/lookup/') === 0 ? 'perm_lookup' : 'perm_session');
  $p = PFG_Rest::$perm($req); if (is_wp_error($p)) return $p;
  $map = ['POST /auth/nonce' => 'route_nonce', 'POST /auth/login' => 'route_login', 'POST /auth/logout' => 'route_logout', 'GET /me' => 'route_me', 'POST /lookup/feed' => 'route_lookup_feed', 'POST /lookup/search' => 'route_lookup_search', 'POST /lookup/guid' => 'route_lookup_guid', 'POST /me/feeds/email-code' => 'route_email_code', 'GET /me/feeds' => 'route_list', 'POST /me/feeds' => 'route_create', 'POST /me/upgrade' => 'route_upgrade'];
  $k = $method . ' ' . ($id ? '/me/feeds' : $route); 
  if ($id && substr($route, -5) === '/move') $h = 'route_move'; elseif ($id) $h = ['GET' => 'route_get', 'PUT' => 'route_update', 'DELETE' => 'route_delete'][$method]; else $h = $map[$k];
  return PFG_Rest::$h($req);
}
function code($r){ return is_wp_error($r) ? ($r->data['status'] ?? 0) : $r->status; }
function data($r){ return is_wp_error($r) ? null : $r->data; }

$skA = bin2hex(random_bytes(32)); $skB = bin2hex(random_bytes(32));
$pubA = trim(shell_exec("node -e \"const {getPublicKey}=require('" . __DIR__ . "/../build/node_modules/nostr-tools/lib/cjs/pure.js');const {hexToBytes}=require('" . __DIR__ . "/../build/node_modules/@noble/hashes/utils.js');process.stdout.write(getPublicKey(hexToBytes('$skA')))\""));

// ---- login
ok(code(call('GET', '/me/feeds')) === 401, 'no session -> 401');
$n = nonce(); $ev = sign($skA, "$B/auth/login", 'POST', $n);
$r = call('POST', '/auth/login', ['event' => $ev]); ok(code($r) === 200 && data($r)['pubkey'] === $pubA, 'login with valid NIP-98 event');
$csrf = data($r)['csrf'];
ok(code(call('POST', '/auth/login', ['event' => $ev])) >= 400, 'replayed login event rejected (nonce single-use)');
$n = nonce(); ok(code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'POST', $n, '', time() - 600)])) >= 400, 'old (10 min) event rejected');
// ---- item 71: cheap checks and the nonce come first; the slow signature check runs last
$wpdb->query('DELETE FROM wp_pfg_limits');
$sc = PFG_Nostr::$signature_checks;
$n = nonce(); $evg = sign($skA, "$B/auth/login", 'POST', $n);
ok(code(call('POST', '/auth/login', ['event' => $evg])) === 200 && PFG_Nostr::$signature_checks === $sc + 1, 'a good login runs the signature check exactly once');
$sc = PFG_Nostr::$signature_checks;
ok(code(call('POST', '/auth/login', ['event' => $evg])) === 401 && PFG_Nostr::$signature_checks === $sc, 'a replayed login event is turned away without running the signature check');
$n = nonce(); $evb = sign($skA, "$B/auth/login", 'POST', $n); $evb['sig'] = ($evb['sig'][0] === '0' ? '1' : '0') . substr($evb['sig'], 1);
$sc = PFG_Nostr::$signature_checks;
ok(code(call('POST', '/auth/login', ['event' => $evb])) === 401 && PFG_Nostr::$signature_checks === $sc + 1, 'a bad signature on a live nonce is refused (the check ran once)');
$evgood = sign($skA, "$B/auth/login", 'POST', $n); $sc = PFG_Nostr::$signature_checks;
ok(code(call('POST', '/auth/login', ['event' => $evgood])) === 401 && PFG_Nostr::$signature_checks === $sc, 'the bad signature used its nonce up: the same nonce cannot be tried again, even with a good signature');
$sc = PFG_Nostr::$signature_checks;
ok(code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'POST', str_repeat('a', 32))])) === 401 && PFG_Nostr::$signature_checks === $sc, 'a nonce the server never issued is refused before the signature check');
$n = nonce(); $sc = PFG_Nostr::$signature_checks;
ok(code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/other", 'POST', $n)])) === 401 && code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'GET', $n)])) === 401 && code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'POST', $n, '', time() - 600)])) === 401 && PFG_Nostr::$signature_checks === $sc, 'wrong URL, wrong method and an old timestamp are refused before the signature check');
ok(code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'POST', $n)])) === 200, 'those refusals did not use the nonce up: it still works for a proper request');
$wpdb->query('DELETE FROM wp_pfg_sessions WHERE id < (SELECT MAX(id) FROM wp_pfg_sessions)'); // keep one session for the cookie test below
$wpdb->query('DELETE FROM wp_pfg_limits');
$n = nonce(); ok(code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/other", 'POST', $n)])) >= 400, 'event for another URL rejected');
$n = nonce(); $bad = sign($skA, "$B/auth/login", 'POST', $n); $bad['sig'] = str_repeat('0', 128); ok(code(call('POST', '/auth/login', ['event' => $bad])) >= 400, 'bad signature rejected');
$n = nonce(); ok(code(call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'GET', $n)])) >= 400, 'event with wrong method rejected');
// session cookie: only the hash is stored, so plant a known token for the test
global $wpdb; $tok = bin2hex(random_bytes(32)); $wpdb->query("UPDATE wp_pfg_sessions SET token_hash = '" . hash('sha256', $tok) . "' WHERE account_id = 1"); $_COOKIE['pfg_session'] = $tok;
$H = ['X-PFG-CSRF' => $csrf];
ok(code(call('GET', '/me')) === 200, 'GET /me with session cookie');
$csrf = data(call('GET', '/me'))['csrf']; $H = ['X-PFG-CSRF' => $csrf];
ok(code(call('GET', '/me/feeds')) === 200 && data(call('GET', '/me/feeds')) === [], 'empty feed list');

// ---- create
function feed($over = []){ return array_replace_recursive(['title' => 'Acme Records', 'author' => 'Acme', 'created' => 1000000000, 'description' => 'We make records.', 'link' => 'https://acme.example', 'language' => 'en', 'ownerEmail' => 'acme@example.com', 'category' => 'Music', 'value' => ['method' => 'lnaddress', 'suggested' => '0.000033333', 'recipients' => [['name' => 'Acme', 'address' => 'acme@getalby.com', 'split' => 97, 'type' => 'lnaddress']]], 'releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://phafe.com/x/some_songs.xml', 'medium' => 'music', 'title' => 'Some Songs', 'rel' => ['label', 'studio']]]], $over); }
ok(code(call('POST', '/me/feeds', ['slug' => 'acme-records', 'feed' => feed()])) === 403, 'create without CSRF header -> 403');
ok(code(call('POST', '/me/feeds', ['slug' => 'acme-records', 'feed' => feed()], ['X-PFG-CSRF' => str_repeat('a', 48)])) === 403, 'create with wrong CSRF -> 403');
ok(code(call('POST', '/me/feeds', 'slug=x', $H + ['Content-Type' => 'application/x-www-form-urlencoded'])) === 415, 'form-encoded body rejected (415)');
foreach (['../etc', 'ab', 'Acme Records', 'x/../y', str_repeat('a', 41)] as $bs) ok(code(call('POST', '/me/feeds', ['slug' => $bs, 'feed' => feed()], $H)) === 422, "bad/reserved slug refused: $bs");
$r = call('POST', '/me/feeds', ['slug' => 'acme-records', 'feed' => feed()], $H); ok(code($r) === 201, 'create hosted feed -> 201 (' . (is_wp_error($r) ? $r->message : '') . ')');
$f = data($r); $path = $GLOBALS['__up'] . '/wp-content/pubfeeds/acme-records.xml';
ok(file_exists($path) && !is_dir($GLOBALS['__up'] . '/wp-content/pubfeeds/acme-records'), 'XML written straight into wp-content/pubfeeds/');
$xml = file_get_contents($path);
ok(strpos($xml, '<podcast:medium>publisher</podcast:medium>') !== false && strpos($xml, 'phafe@phafe.com') !== false && strpos($xml, 'heycitizen@getalby.com') !== false && strpos($xml, 'podcastindex@getalby.com') !== false && strpos($xml, 'split="97"') !== false && substr_count($xml, 'split="1"') === 3, 'file is a publisher feed with the user (97) and three support (1 each) recipients');
ok(strpos($xml, 'https://phafe.com/wp-content/pubfeeds/acme-records.xml') !== false && strpos($xml, '<podcast:guid>' . PFG_Feed::guid_for_url('https://phafe.com/wp-content/pubfeeds/acme-records.xml') . '</podcast:guid>') !== false, 'self URL and derived GUID in file');
$d = new DOMDocument(); ok($d->loadXML($xml), 'published XML is well-formed');
// the new feed address is only set by the Move action: an ordinary save ignores it
$nfu = feed(); $nfu['newFeedUrl'] = 'https://new.example.com/acme.xml';
$ru = call('PUT', '/me/feeds/' . $f['id'], ['feed' => $nfu], $H);
ok(code($ru) === 200 && strpos(@file_get_contents($path), 'new-feed-url') === false, 'an ordinary save ignores newFeedUrl (only the Move action sets it)');
// Move action
$murl = "$B/me/feeds/" . $f['id'] . '/move'; $mpath = '/me/feeds/' . $f['id'] . '/move';
$mb = json_encode(['newFeedUrl' => 'https://new.example.com/acme.xml']);
ok(code(call('POST', $mpath, $mb, $H)) === 428, 'move: needs a fresh signature (428)');
ok(strpos(@file_get_contents($path), 'new-feed-url') === false && (int) $wpdb->get_var("SELECT moved_at FROM wp_pfg_feeds WHERE id = " . (int) $f['id']) === 0, 'move: nothing changes without the signature');
$bad = json_encode(['newFeedUrl' => 'http://insecure.example.com/a.xml']);
ok(code(call('POST', $mpath, $bad, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $murl, 'POST', nonce(), $bad)))])) === 422, 'move: non-https address refused');
$same = json_encode(['newFeedUrl' => PFG_Storage::feed_url($f['slug'])]);
ok(code(call('POST', $mpath, $same, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $murl, 'POST', nonce(), $same)))])) === 422, 'move: the current address refused');
$wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = [];
$t0 = time(); $rm = call('POST', $mpath, $mb, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $murl, 'POST', nonce(), $mb)))]);
$mm = $GLOBALS['__mail'];
ok(count($mm) === 1 && $mm[0]['to'] === 'acme@example.com' && strpos($mm[0]['subject'], 'was moved') !== false && strpos($mm[0]['body'], 'https://new.example.com/acme.xml') !== false && strpos($mm[0]['body'], PFG_Storage::feed_url($f['slug'])) !== false && strpos($mm[0]['body'], 'update every feed') !== false, 'item 103: moving a feed emails the contact once (old and new address, what to do next), not also the "was updated" email');
ok(code($rm) === 200 && data($rm)['movedTo'] === 'https://new.example.com/acme.xml' && data($rm)['movedAt'] >= $t0, 'move: accepted with a fresh signature; response carries movedTo and movedAt');
ok(strpos(@file_get_contents($path), '<itunes:new-feed-url>https://new.example.com/acme.xml</itunes:new-feed-url>') !== false, 'move: the tag is written into the published file');
ok((int) $wpdb->get_var("SELECT moved_at FROM wp_pfg_feeds WHERE id = " . (int) $f['id']) >= $t0, 'move: the date moved is recorded');
$ru = call('PUT', '/me/feeds/' . $f['id'], ['feed' => feed()], $H);
ok(code($ru) === 200 && strpos(@file_get_contents($path), '<itunes:new-feed-url>https://new.example.com/acme.xml') !== false, 'move: later ordinary saves keep the tag');
$lst = data(call('GET', '/me/feeds')); $mine = array_values(array_filter($lst, fn($x) => $x['id'] == $f['id']))[0] ?? null;
ok($mine && $mine['movedTo'] === 'https://new.example.com/acme.xml' && $mine['movedAt'] >= $t0, 'move: the feed list shows where it moved and when');
ok(array_key_exists('releases', $mine) && is_array($mine['releases']), 'item 90: the feed list carries each feed\'s releases');
$ru = call('PUT', '/me/feeds/' . $f['id'], ['feed' => feed(['releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/a.xml', 'title' => 'Night Songs', 'feedImg' => 'https://x.example/a.png', 'medium' => 'music', 'rel' => ['label', 'studio']]]])], $H);
$lst = data(call('GET', '/me/feeds')); $mine = array_values(array_filter($lst, fn($x) => $x['id'] == $f['id']))[0] ?? null;
ok(code($ru) === 200 && count($mine['releases']) === 1 && $mine['releases'][0] === ['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/a.xml', 'title' => 'Night Songs', 'feedImg' => 'https://x.example/a.png', 'rel' => ['label', 'studio'], 'roles' => []], 'item 90: a release in the list has its GUID, feed address, title, cover image and roles');
$ru = call('PUT', '/me/feeds/' . $f['id'], ['feed' => feed()], $H);
// ready to delete: only after KeepMoved days
ok(PFG_Settings::get('keep_moved_days') === 28 && count(PFG_Storage::moved_ready_to_delete()) === 0, 'KeepMoved defaults to 28 days; a feed moved just now is not ready to delete');
$wpdb->query("UPDATE wp_pfg_feeds SET moved_at = " . (time() - 27 * 86400) . " WHERE id = " . (int) $f['id']);
ok(count(PFG_Storage::moved_ready_to_delete()) === 0, 'moved 27 days ago: not ready to delete yet');
$wpdb->query("UPDATE wp_pfg_feeds SET moved_at = " . (time() - 29 * 86400) . " WHERE id = " . (int) $f['id']);
$rdy = PFG_Storage::moved_ready_to_delete(); ok(count($rdy) === 1 && (int) $rdy[0]['id'] === (int) $f['id'], 'moved 29 days ago: ready to delete');
update_option('pfg_settings', array_merge((array) get_option('pfg_settings', []), ['keep_moved_days' => 60])); ok(count(PFG_Storage::moved_ready_to_delete()) === 0, 'raising KeepMoved to 60 days: no longer ready');
// feed kind and the "who is this feed for" setting (TODO 131, chunk 2)
ok(PFG_Settings::get('person_feeds') === 0 && PFG_Settings::sanitize([])['person_feeds'] === 0 && PFG_Settings::sanitize(['person_feeds' => '1'])['person_feeds'] === 1, 'person feeds setting: off by default, on only when ticked');
ok(PFG_Rest::client_config()['personFeeds'] === false, 'person feeds setting: the page config says false by default');
{ $base = ['title' => 'T', 'description' => 'D', 'link' => 'https://example.com'];
  $r0 = PFG_Feed::normalize($base); $r1 = PFG_Feed::normalize($base + ['kind' => 'publisher']); $r2 = PFG_Feed::normalize($base + ['kind' => 'Person']); $r3 = PFG_Feed::normalize($base + ['kind' => 'junk']);
  ok($r0['model']['kind'] === 'publisher' && $r1['model']['kind'] === 'publisher' && $r3['model']['kind'] === 'publisher', 'feed kind: missing, "publisher" or unknown kinds become a publisher feed');
  $e2 = array_column($r2['errors'], 'message', 'path'); $e0 = array_column($r0['errors'], 'message', 'path');
  ok($r2['model']['kind'] === 'person' && !isset($e2['kind']) && !isset($e0['kind']) && $r2['model']['links'] === array() && $r0['model']['links'] === array(), 'feed kind: a person feed is accepted (title and description are all it needs); publisher and person feeds start with no links');
  $rp = PFG_Feed::normalize($base + ['kind' => 'person', 'links' => ['https://a.example', 'https://a.example', 'http://b.example', ''], 'releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/f.xml', 'rel' => ['label', 'bad token!']]]]);
  $ep = array_column($rp['errors'], 'message', 'path');
  ok($rp['model']['links'] === ['https://a.example'] && isset($ep['links.2']) && !isset($ep['releases.0.rel']) && $rp['model']['releases'][0]['rel'] === array(), 'person feed: links are https only and repeats are dropped; releases carry no roles and need none');
  $rr = PFG_Feed::normalize($base + ['kind' => 'person', 'releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/f.xml', 'roles' => ['Mixing Engineer', 'mixing engineer', 'producer']]]]);
  $xr = PFG_Xml::build($rr['model'], [], 1794000000);
  ok($rr['model']['releases'][0]['roles'] === ['mixing engineer', 'producer'] && strpos($xr, 'mixing') === false && strpos($xr, 'rel=') === false, 'person feed: the roles picked for a release are kept (lower case, repeats dropped) but never written to the feed');
  ok(!isset(PFG_Feed::normalize($base + ['releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/f.xml', 'rel' => ['label'], 'roles' => ['producer']]]])['model']['releases'][0]['roles']), 'publisher feed: release roles are not kept');
  $xp = PFG_Xml::build($rp['model'] + [], [], 1794000000);
  ok(strpos($xp, '<podcast:medium>person</podcast:medium>') !== false && strpos($xp, '<atom:link rel="me" href="https://a.example" />') !== false && strpos($xp, ' rel="label"') === false && strpos(PFG_Xml::build(PFG_Feed::normalize($base)['model'], [], 1794000000), '<podcast:medium>publisher</podcast:medium>') !== false, 'person feed XML: medium person, rel=me links, no roles; a publisher feed still says publisher'); }
// person roles (TODO 131, chunk 1)
{ $d = PFG_Settings::person_roles(); $names = array_column($d, 'role'); $by = array_column($d, 'group', 'role');
  ok(in_array('mixing engineer', $names, true) && in_array('mastering engineer', $names, true) && $by['musician'] === 'cast' && $by['producer'] === 'creative direction' && $by['mixing engineer'] === 'audio post-production' && $by['cover art designer'] === 'visuals', 'person roles: the starting list has the Podtunes roles including mixing and mastering engineer, each with a group');
  ok(!in_array('composer', $names, true) && !in_array('host', $names, true) && !in_array('author', $names, true), 'person roles: composer, host and author are not in the starting list');
  $s1 = PFG_Settings::sanitize(['person_roles' => "Mixer = Audio Post-Production\nmixer = other\nnogroup\n= cast\nbad!role = cast\n  DJ   =  cast  \nsinger=cast"]);
  ok($s1['person_roles'] === "mixer = audio post-production\ndj = cast\nsinger = cast", 'person roles: lines are lowercased and tidied; duplicates, missing parts and odd characters are dropped');
  ok(PFG_Settings::sanitize(['person_roles' => "nonsense\n= x"])['person_roles'] === PFG_Settings::default_person_roles_text() && PFG_Settings::sanitize([])['person_roles'] === PFG_Settings::default_person_roles_text(), 'person roles: an empty or invalid list restores the starting list');
  $many = ''; for ($i = 0; $i < 80; $i++) { $many .= "role$i = cast\n"; }
  ok(count(PFG_Settings::parse_person_roles($many)) === 60, 'person roles: at most 60 roles');
  $cfg = PFG_Rest::client_config(); ok(isset($cfg['personRoles'][0]['role'], $cfg['personRoles'][0]['group']) && count($cfg['personRoles']) === count($d), 'person roles: the page config carries them as role and group');
}
ok(PFG_Settings::sanitize(['keep_moved_days' => '0'])['keep_moved_days'] === 1 && PFG_Settings::sanitize(['keep_moved_days' => 'abc'])['keep_moved_days'] === 1 && PFG_Settings::sanitize(['keep_moved_days' => '14'])['keep_moved_days'] === 14, 'KeepMoved setting is a whole number of at least 1');
update_option('pfg_settings', array_merge((array) get_option('pfg_settings', []), ['keep_moved_days' => 28])); $wpdb->query("UPDATE wp_pfg_feeds SET moved_at = 0 WHERE id = " . (int) $f['id']);
$nfu = feed();
$nfu['persons'] = [['name' => 'Matt Finlay', 'role' => 'content manager', 'group' => 'administration', 'href' => 'https://phafe.com/mattfinlay']];
$nfu['newFeedUrl'] = ''; $nfu['persons'] = [['name' => 'Matt Finlay', 'role' => 'content manager', 'group' => 'administration', 'href' => 'https://phafe.com/mattfinlay']];
$rp = call('PUT', '/me/feeds/' . $f['id'], ['feed' => $nfu], $H); $px = (string) @file_get_contents($path);
ok(strpos($px, '<podcast:person href="https://phafe.com/mattfinlay" group="administration" role="content manager">Matt Finlay</podcast:person>') !== false && strpos($px, '<podcast:block>no</podcast:block>') !== false && strpos($px, '<category>Music</category>') !== false && strpos($px, '<podcast:complete>no</podcast:complete>') !== false, 'hosted file has the person and the fixed block / category / complete tags');

ok(PFG_Storage::available_slug('acme-records') === 'acme-records1', 'a name already used gets the next free one (acme-records1) instead of an error');
$r = call('POST', '/me/feeds', ['slug' => 'bad-split', 'feed' => feed(['value' => ['recipients' => [['split' => 50]]]])], $H); ok(code($r) === 422 && !empty($r->data['errors']), 'splits not totalling 97 -> 422 with errors');
ok(!file_exists($GLOBALS['__up'] . '/wp-content/pubfeeds/bad-split.xml') && !file_exists($GLOBALS['__up'] . '/wp-content/pubfeeds/bad-split'), 'nothing written for an invalid feed');
$r = call('POST', '/me/feeds', ['slug' => 'inj', 'feed' => feed(['title' => "<script>x</script> & \"q\"", 'releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/a.xml', 'rel' => ['label'], 'attrs' => ['onload' => 'evil']]]])], $H);
$ix = @file_get_contents($GLOBALS['__up'] . '/wp-content/pubfeeds/inj.xml'); $dd = new DOMDocument(); ok($ix && $dd->loadXML($ix) && strpos($ix, '<script>') === false && strpos($ix, 'onload') === false, 'markup in title escaped and unknown attributes dropped in hosted output');
$GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = []; delete_option('pfg_payment_notices');
ok(code(call('POST', '/me/feeds', ['slug' => 'third-one', 'feed' => feed()], $H)) === 201, 'third feed allowed');
$mc = $GLOBALS['__mail'];
ok(count($mc) === 1 && $mc[0]['to'] === 'acme@example.com' && strpos($mc[0]['subject'], '"third-one" was created') !== false && strpos($mc[0]['body'], 'https://phafe.com/wp-content/pubfeeds/third-one.xml') !== false, 'email: the owner is told when a feed is created (to the contact email in the feed, with the feed address)');
$pc = PFG_Notify::pending_notices(); ok(count($pc) === 1 && $pc[0]['how'] === 'set' && $pc[0]['slug'] === 'third-one', 'admin notice: a new feed that comes with payment recipients is recorded as "payments set"'); delete_option('pfg_payment_notices');
ok(code(call('POST', '/me/feeds', ['slug' => 'fourth-one', 'feed' => feed()], $H)) === 403, 'fourth feed refused (limit 3)');

// ---- update
$id = $f['id']; $url = "$B/me/feeds/$id";
$GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = [];
$r = call('PUT', "/me/feeds/$id", ['feed' => feed(['title' => 'Acme Renamed'])], $H); ok(code($r) === 200, 'edit title without a fresh signature works');
$mu = $GLOBALS['__mail'];
ok(count($mu) === 1 && $mu[0]['to'] === 'acme@example.com' && strpos($mu[0]['subject'], 'was updated') !== false && strpos($mu[0]['body'], 'contact the site owner') !== false, 'email: the owner is told every time the feed is written (here a title edit)');
ok(!PFG_Notify::pending_notices(), 'admin notice: none when payment details did not change');
$GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = [];
for ($i = 0; $i < 12; $i++) call('PUT', "/me/feeds/$id", ['feed' => feed(['title' => 'Acme Renamed'])], $H);
ok(count($GLOBALS['__mail']) === PFG_Notify::MAIL_MAX, 'email: at most ' . PFG_Notify::MAIL_MAX . ' an hour to one address (12 saves -> ' . count($GLOBALS['__mail']) . ' emails), so nobody can use it to flood a stranger');
$GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = []; delete_option('pfg_payment_notices');
$noRole = feed(['title' => 'Acme Renamed']); $noRole['releases'] = [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/a.xml', 'medium' => 'music', 'title' => 'A', 'rel' => []]];
$r = call('PUT', "/me/feeds/$id", ['feed' => $noRole], $H); ok(code($r) === 422, 'server: a release without a role is refused');
$r = call('PUT', "/me/feeds/$id", ['feed' => feed(['ownerEmail' => ''])], $H); ok(code($r) === 422, 'hosted feed without a contact email is refused');
ok(strpos(file_get_contents($path), 'Acme Renamed') !== false, 'published file updated');
$body = json_encode(['feed' => feed(['value' => ['recipients' => [['name' => 'Evil', 'address' => 'evil@x.com', 'split' => 97, 'type' => 'lnaddress']]]])]);
$r = call('PUT', "/me/feeds/$id", $body, $H); ok(code($r) === 428, 'changing a payment recipient -> 428 fresh signature required');
ok(strpos(file_get_contents($path), 'evil@x.com') === false, 'file NOT changed after 428');
ok(count($GLOBALS['__mail']) === 0 && !PFG_Notify::pending_notices(), 'a refused payment change sends no email and records no notice');
$ev = sign($skA, $url, 'PUT', nonce(), $body); $auth = base64_encode(json_encode($ev));
$r = call('PUT', "/me/feeds/$id", $body, $H + ['X-PFG-Auth' => $auth]); ok(code($r) === 200, 'payment change with fresh signature accepted');
ok(strpos(file_get_contents($path), 'evil@x.com') !== false, 'file updated with new recipient');
$pn = PFG_Notify::pending_notices();
ok(count($pn) === 1 && $pn[0]['how'] === 'changed' && $pn[0]['slug'] === $f['slug'] && strpos($pn[0]['npub'], 'npub1') === 0 && count($GLOBALS['__mail']) === 1, 'payment change goes live at once, is recorded for the admin notice, and the owner is emailed');
ob_start(); PFG_Notify::admin_notice(); $nout = ob_get_clean();
ok(strpos($nout, 'payment details were changed') !== false && strpos($nout, $f['slug']) !== false && strpos($nout, 'payments changed') !== false && strpos($nout, 'pfg_dismiss_payments') !== false && strpos($nout, 'Dismiss') !== false, 'admin notice: names the feed, says what happened, and has a Dismiss button');
PFG_Notify::dismiss_all(); ob_start(); PFG_Notify::admin_notice(); $nout2 = ob_get_clean();
ok(!PFG_Notify::pending_notices() && $nout2 === '', 'admin notice: gone once dismissed');
$body2 = json_encode(['feed' => feed(['value' => ['recipients' => [['name' => 'Other', 'address' => 'o@x.com', 'split' => 97, 'type' => 'lnaddress']]]])]);
$r = call('PUT', "/me/feeds/$id", $body2, $H + ['X-PFG-Auth' => $auth]); ok(code($r) >= 400, 'old signature cannot be replayed on a different body');
$ev = sign($skA, $url, 'PUT', nonce(), $body2); $r = call('PUT', "/me/feeds/$id", $body2, $H + ['X-PFG-Auth' => base64_encode(json_encode($ev))]); $okA = code($r) === 200;
// support split changes redirect value too, so they need a fresh signature as well
$bodyS = json_encode(['feed' => feed(['value' => ['recipients' => [['name' => 'Other', 'address' => 'o@x.com', 'split' => 96, 'type' => 'lnaddress']]]]) + ['support' => [['address' => 'phafe@phafe.com', 'split' => 2], ['address' => 'heycitizen@getalby.com', 'split' => 1], ['address' => 'podcastindex@getalby.com', 'split' => 1]]]]);
$r = call('PUT', "/me/feeds/$id", $bodyS, $H); ok(code($r) === 428, 'changing a support split -> 428 fresh signature required');
ok(strpos(file_get_contents($path), 'phafe@phafe.com" split="2"') === false, 'file NOT changed after 428 (support split)');
$r = call('PUT', "/me/feeds/$id", $bodyS, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $url, 'PUT', nonce(), $bodyS)))]); ok(code($r) === 200, 'support split change with fresh signature accepted');
ok(strpos(file_get_contents($path), 'phafe@phafe.com" split="2"') !== false, 'file updated with the new support split');
$rowC = PFG_Storage::get_feed($id); $pdC = gmdate('D, d M Y H:i:s', (int) $rowC['created_at']) . ' GMT'; $fileC = file_get_contents($path);
ok(strpos($fileC, "<pubDate>$pdC</pubDate>") !== false && strpos($fileC, '2001') === false, 'hosted feed pubDate is the server creation date (a date sent by the browser is ignored) and stays after updates');
$r = call('PUT', "/me/feeds/$id", $body, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $url, 'PUT', 'ab' . str_repeat('0', 30), $body)))]); ok(code($r) === 428, 'made-up (never issued) nonce rejected');
$evB = sign($skB, $url, 'PUT', nonce(), $body); $r = call('PUT', "/me/feeds/$id", $body, $H + ['X-PFG-Auth' => base64_encode(json_encode($evB))]); ok(code($r) >= 400 && code($r) !== 200, 'signature from a different key rejected');
$bodyOther = json_encode(['feed' => feed(['value' => ['recipients' => [['name' => 'Z', 'address' => 'z@x.com', 'split' => 97, 'type' => 'lnaddress']]]])]);
$r = call('PUT', "/me/feeds/$id", $bodyOther, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, "$B/me/feeds/999", 'PUT', nonce(), $bodyOther)))]); ok(code($r) >= 400 && code($r) !== 200, 'signature for a different URL rejected');

// ---- another account cannot touch it
$n = nonce(); $rB = call('POST', '/auth/login', ['event' => sign($skB, "$B/auth/login", 'POST', $n)]); ok(code($rB) === 200, 'second account logs in');
$tokB = bin2hex(random_bytes(32)); $wpdb->query("UPDATE wp_pfg_sessions SET token_hash = '" . hash('sha256', $tokB) . "' WHERE account_id = 2"); $savedCookie = $_COOKIE['pfg_session']; $_COOKIE['pfg_session'] = $tokB;
$HB = ['X-PFG-CSRF' => data(call('GET', '/me'))['csrf']];
ok(code(call('GET', "/me/feeds/$id")) === 404, "other account cannot read someone else's feed (404)");
ok(code(call('PUT', "/me/feeds/$id", ['feed' => feed()], $HB)) === 404, "other account cannot edit someone else's feed");
ok(code(call('DELETE', "/me/feeds/$id", null, $HB)) === 404, "other account cannot delete someone else's feed");
$_COOKIE['pfg_session'] = $savedCookie;

// ---- delete
ok(code(call('DELETE', "/me/feeds/$id", null, $H)) === 428, 'delete without fresh signature -> 428');
ok(file_exists($path), 'file still present after refused delete');
$wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = []; $slugDel = $wpdb->get_var("SELECT slug FROM wp_pfg_feeds WHERE id = " . (int) $id);
$r = call('DELETE', "/me/feeds/$id", null, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $url, 'DELETE', nonce())))]); ok(code($r) === 200, 'delete with fresh signature');
$md = $GLOBALS['__mail'];
ok(count($md) === 1 && $md[0]['to'] === 'acme@example.com' && strpos($md[0]['subject'], '"' . $slugDel . '" was deleted') !== false && strpos($md[0]['body'], 'If you did not') !== false, 'item 103: deleting a feed emails the contact (the address is read before the feed data is wiped)');
$GLOBALS['__mail'] = []; PFG_Storage::tombstone_feed(PFG_Storage::get_feed((int) $id)); ok(count($GLOBALS['__mail']) === 0, 'item 103: a feed that is already deleted sends no second email');
ok(!file_exists($path) || strpos(file_get_contents($path), 'podcast:medium') === false, 'published file removed or neutralised');
ok(PFG_Storage::available_slug('acme-records') === 'acme-records1' && !PFG_Storage::slug_is_free('acme-records'), 'deleted slug cannot be re-registered (the next free name is offered instead)');
ok(code(call('GET', "/me/feeds/$id")) === 404, 'deleted feed no longer readable');

// ---- new feeds live straight in pubfeeds/; a feed that already has a folder of its own keeps it (never moved)
$fr = call('POST', '/me/feeds', ['slug' => 'flat-test', 'feed' => feed()], $H);
$fid = (int) data($fr)['id'];
$ffile = $GLOBALS['__up'] . '/wp-content/pubfeeds/flat-test.xml';
$fdir  = $GLOBALS['__up'] . '/wp-content/pubfeeds/flat-test';
$furl  = 'https://phafe.com/wp-content/pubfeeds/flat-test.xml';
ok(code($fr) === 201 && file_exists($ffile) && !is_dir($fdir), 'a new feed is written straight into wp-content/pubfeeds/ (no folder of its own)');
ok(PFG_Storage::feed_url('flat-test') === $furl && data($fr)['url'] === $furl, 'its address is .../pubfeeds/flat-test.xml');
$fxml = file_get_contents($ffile);
ok(strpos($fxml, $furl) !== false && strpos($fxml, '<podcast:guid>' . PFG_Feed::guid_for_url($furl) . '</podcast:guid>') !== false, 'the file carries the flat address and the GUID derived from it');
// what a feed made before this version looks like: a folder of its own, and the GUID of that address
$folderUrl = 'https://phafe.com/wp-content/pubfeeds/flat-test/flat-test.xml';
mkdir($fdir, 0755, true); rename($ffile, $fdir . '/flat-test.xml');
$wpdb->update('wp_pfg_feeds', array('guid' => PFG_Feed::guid_for_url($folderUrl)), array('id' => $fid));
ok(PFG_Storage::feed_url('flat-test') === $folderUrl, 'a feed that already has its own folder keeps that address');
$ru2 = call('PUT', '/me/feeds/' . $fid, ['feed' => feed(['title' => 'Still Here'])], $H);
ok(code($ru2) === 200 && data($ru2)['url'] === $folderUrl && file_exists($fdir . '/flat-test.xml') && !file_exists($ffile), 'saving it keeps its address and rewrites its file in its own folder, not in pubfeeds/');
ok(strpos(file_get_contents($fdir . '/flat-test.xml'), '<title>Still Here</title>') !== false, 'the folder file was updated');
$fdel = "$B/me/feeds/$fid";
ok(code(call('DELETE', "/me/feeds/$fid", null, $H)) === 428, 'delete of a feed in its own folder still needs a fresh signature');
ok(code(call('DELETE', "/me/feeds/$fid", null, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $fdel, 'DELETE', nonce())))])) === 200 && !file_exists($fdir . '/flat-test.xml'), 'deleted: its file is gone');


// ---- existing feeds are never moved
$GLOBALS['__opts']['pfg_db_version'] = '1';
$GLOBALS['__opts'][PFG_Settings::OPTION] = ['feed_subdir' => 'rssfeed/publishers'];
$wpdb->query("UPDATE wp_pfg_feeds SET status='deleted' WHERE slug='mig-feed'");
$mg = data(call('POST', '/me/feeds', ['slug' => 'mig-feed', 'feed' => feed()], $H));
PFG_Storage::record_legacy_feeds(); // what the v1 to v2 upgrade runs
$lu = PFG_Storage::feed_url('mig-feed');
ok($lu === 'https://phafe.com/wp-content/uploads/rssfeed/publishers/mig-feed/mig-feed.xml', 'a feed that already existed keeps its uploads URL after the upgrade: ' . $lu);
ok(strpos(PFG_Storage::feed_path('mig-feed')['file'], '/rssfeed/publishers/mig-feed/') !== false, 'and its uploads file path');
ok(PFG_Storage::feed_url('brand-new') === 'https://phafe.com/wp-content/pubfeeds/brand-new.xml', 'a feed created after the upgrade uses /wp-content/pubfeeds/ with no folder of its own');
@unlink($GLOBALS['__up'] . '/wp-content/pubfeeds/mig-feed.xml');
$mgf = $wpdb->get_row("SELECT * FROM wp_pfg_feeds WHERE slug='mig-feed'", ARRAY_A);
ok(!is_wp_error(PFG_Storage::publish($mgf, PFG_Storage::decode_model($mgf))) && file_exists($GLOBALS['__up'] . '/rssfeed/publishers/mig-feed/mig-feed.xml') && !file_exists($GLOBALS['__up'] . '/wp-content/pubfeeds/mig-feed.xml') && !file_exists($GLOBALS['__up'] . '/wp-content/pubfeeds/mig-feed/mig-feed.xml'), 'editing an existing feed rewrites it in place, not in pubfeeds');
$wpdb->query("UPDATE wp_pfg_feeds SET status='deleted' WHERE slug='mig-feed'");

// ---- adopting a feed that already exists on the server
@mkdir($GLOBALS['__up'] . '/rssfeed/music/old_pub', 0777, true);
$oldx = '<?xml version="1.0"?><rss xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:foo="urn:foo" version="2.0"><channel><title>Old Pub</title><podcast:guid>6b8a1c1e-5d0e-5a77-9f40-0e0b1f3f9a11</podcast:guid><podcast:medium>publisher</podcast:medium><foo:thing>x</foo:thing></channel></rss>';
file_put_contents($GLOBALS['__up'] . '/rssfeed/music/old_pub/old_pub.xml', $oldx);
$ad = PFG_Storage::adopt_from_url('https://phafe.com/wp-content/uploads/rssfeed/music/old_pub/old_pub.xml', 1);
ok(is_int($ad) || ctype_digit((string) $ad), 'adopt: an existing publisher feed file is taken over');
ok(PFG_Storage::feed_url('old_pub') === 'https://phafe.com/wp-content/uploads/rssfeed/music/old_pub/old_pub.xml', 'adopt: it keeps its own URL (other folder than the default)');
ok($wpdb->get_row("SELECT guid FROM wp_pfg_feeds WHERE slug='old_pub'", ARRAY_A)['guid'] === '6b8a1c1e-5d0e-5a77-9f40-0e0b1f3f9a11', 'adopt: it keeps its GUID');
ok(file_get_contents($GLOBALS['__up'] . '/rssfeed/music/old_pub/old_pub.xml') === $oldx, 'adopt: the file is not changed by adopting');
$gr = data(call('GET', '/me/feeds/' . $ad, [], $H));
ok(isset($gr['importXml']) && strpos($gr['importXml'], 'Old Pub') !== false, 'adopt: the owner gets the existing file to fill the editor');
ok(is_wp_error(PFG_Storage::adopt_from_url('https://phafe.com/wp-content/uploads/rssfeed/music/old_pub/old_pub.xml', 1)), 'adopt: the same feed cannot be adopted twice');
ok(is_wp_error(PFG_Storage::adopt_from_url('https://evil.example/wp-content/uploads/rssfeed/music/old_pub/old_pub.xml', 1)), 'adopt: a URL on another site is refused');
ok(is_wp_error(PFG_Storage::adopt_from_url('https://phafe.com/wp-content/uploads/rssfeed/music/../../../etc/x/x.xml', 1)), 'adopt: path tricks are refused');
@mkdir($GLOBALS['__up'] . '/rssfeed/music/not_pub', 0777, true);
file_put_contents($GLOBALS['__up'] . '/rssfeed/music/not_pub/not_pub.xml', str_replace('publisher', 'music', $oldx));
ok(is_wp_error(PFG_Storage::adopt_from_url('https://phafe.com/wp-content/uploads/rssfeed/music/not_pub/not_pub.xml', 1)), 'adopt: a feed that is not a publisher feed is refused');
@mkdir($GLOBALS['__up'] . '/rssfeed/music/doc_pub', 0777, true);
file_put_contents($GLOBALS['__up'] . '/rssfeed/music/doc_pub/doc_pub.xml', '<!DOCTYPE rss [<!ENTITY x "y">]>' . $oldx);
ok(is_wp_error(PFG_Storage::adopt_from_url('https://phafe.com/wp-content/uploads/rssfeed/music/doc_pub/doc_pub.xml', 1)), 'adopt: a file with a DOCTYPE or entity declaration is refused (security review 2026-12-09, finding 3)');
$oldfeed = $wpdb->get_row("SELECT * FROM wp_pfg_feeds WHERE slug='old_pub'", ARRAY_A);
file_put_contents($GLOBALS['__up'] . '/rssfeed/music/old_pub/old_pub.xml', str_replace('</channel>', '<link>https://old.example/</link></channel>', $oldx));
ok(PFG_Storage::feed_website($oldfeed) === 'https://old.example/', 'feed_website: reads the channel link from the file');
file_put_contents($GLOBALS['__up'] . '/rssfeed/music/old_pub/old_pub.xml', '<!DOCTYPE rss [<!ENTITY x "y">]>' . str_replace('</channel>', '<link>https://old.example/</link></channel>', $oldx));
ok(PFG_Storage::feed_website($oldfeed) === '', 'feed_website: a file with a DOCTYPE or entity declaration is refused (security review 2026-12-09, finding 3)');
file_put_contents($GLOBALS['__up'] . '/rssfeed/music/old_pub/old_pub.xml', $oldx);
$wpdb->query("UPDATE wp_pfg_feeds SET status='deleted' WHERE slug='old_pub'");

// ---- payments optional
$nof = feed(); $nof['value']['recipients'] = [];
$wpdb->query("UPDATE wp_pfg_feeds SET status='deleted' WHERE slug='inj'");
$r2 = call('POST', '/me/feeds', ['slug' => 'no-pay', 'feed' => $nof], $H);
ok(code($r2) === 201, 'feed with no payment recipients is accepted (' . (is_wp_error($r2) ? $r2->message : '') . ')');
$npx = @file_get_contents($GLOBALS['__up'] . '/wp-content/pubfeeds/no-pay.xml'); $dn = new DOMDocument();
ok($npx && $dn->loadXML($npx) && strpos($npx, 'podcast:value') === false, 'no-payments feed has no value block (and no platform recipient)');
$half = feed(); $half['value']['recipients'] = [['name' => 'A', 'address' => 'a@x.com', 'split' => 50, 'type' => 'lnaddress']];
ok(code(call('PUT', '/me/feeds/' . data($r2)['id'], ['feed' => $half], $H)) === 422, 'if recipients are given, totals are still enforced');

// ---- sites that saved the old single-recipient default get the three new defaults; deliberate customisations are kept
update_option(PFG_Settings::OPTION, ['platform_recipients' => [['name' => 'Podcastindex.org', 'address' => 'podcastindex@getalby.com', 'split' => 1, 'type' => 'lnaddress']]]);
ok(count(PFG_Settings::platform_recipients()) === 3 && PFG_Settings::platform_recipients()[0]['address'] === 'phafe@phafe.com', 'old saved single default (Podcastindex only) is upgraded to the three defaults');
update_option(PFG_Settings::OPTION, ['platform_recipients' => [['name' => 'Mine', 'address' => 'mine@x.com', 'split' => 2, 'type' => 'lnaddress']]]);
ok(count(PFG_Settings::platform_recipients()) === 1 && PFG_Settings::platform_recipients()[0]['address'] === 'mine@x.com', 'a customised list is left alone');
update_option(PFG_Settings::OPTION, []);

// ---- built-in roles shown in two groups (must match OTHER_RELS in pfg-core.js)
ok(PFG_Feed::other_rel_tokens() === ['author', 'host', 'hosting', 'network', 'sponsor'], 'Other roles: author, host, hosting, network, sponsor');
ok(PFG_Feed::main_rel_tokens() === ['artist', 'composer', 'engineer', 'label', 'musician', 'producer', 'songwriter', 'studio'], 'Roles: the rest, alphabetical');
ok(count(array_merge(PFG_Feed::main_rel_tokens(), PFG_Feed::other_rel_tokens())) === count(PFG_Feed::builtin_rel_tokens()), 'the two groups together are exactly the built-in roles');

// ---- "Support the developers": creator-chosen splits (name/address/type stay under the site's control)
$no = new ReflectionMethod('PFG_Rest', 'norm_opts'); $no->setAccessible(true);
$po = $no->invoke(null, 'sup-test', PFG_Feed::guid_for_url(PFG_Storage::feed_url('sup-test')));
$mk = function ($recip, $support = null) { $f = feed(['value' => ['recipients' => $recip]]); if (null !== $support) { $f['support'] = $support; } return $f; };
$rc = fn($sp) => [['name' => 'Acme', 'address' => 'acme@getalby.com', 'split' => $sp, 'type' => 'lnaddress']];
$res = PFG_Feed::normalize($mk($rc(97)), $po);
ok(!$res['errors'] && array_column($res['model']['support'], 'split') === [1, 1, 1] && array_column($res['model']['support'], 'address') === ['phafe@phafe.com', 'heycitizen@getalby.com', 'podcastindex@getalby.com'], 'no support rows sent: configured defaults (1, 1, 1) apply');
$res = PFG_Feed::normalize($mk($rc(94), [['address' => 'phafe@phafe.com', 'split' => 0], ['address' => 'HEYCITIZEN@getalby.com', 'split' => '5'], ['address' => 'podcastindex@getalby.com', 'split' => 1]]), $po);
ok(!$res['errors'] && array_column($res['model']['support'], 'split') === [0, 5, 1], 'creator splits applied (0, 5 as text, 1); address match is case-insensitive');
$ap = PFG_Feed::active_platform($po['platform'], $res['model']['support']);
ok(array_column($ap, 'address') === ['heycitizen@getalby.com', 'podcastindex@getalby.com'] && array_column($ap, 'split') === [5, 1] && $ap[0]['name'] === 'musicindex.org', 'a split of 0 leaves that recipient out; names come from the site settings');
$xml0 = PFG_Xml::build($res['model'], $ap, 1700000000); ok(strpos($xml0, 'phafe@phafe.com') === false && strpos($xml0, 'name="musicindex.org" address="heycitizen@getalby.com" split="5"') !== false && strpos($xml0, 'split="94"') !== false, 'XML has the creator split and omits the 0 recipient');
$res = PFG_Feed::normalize($mk($rc(97), [['address' => 'evil@x.com', 'split' => 50, 'name' => 'Evil', 'type' => 'node']]), $po);
ok(!$res['errors'] && array_column($res['model']['support'], 'address') === ['phafe@phafe.com', 'heycitizen@getalby.com', 'podcastindex@getalby.com'] && array_column($res['model']['support'], 'split') === [1, 1, 1] && strpos(json_encode($res['model']), 'evil@x.com') === false, 'an address the site did not configure is ignored (cannot add or change a payee)');
foreach ([100, -1, 'x', 1.5, '100', '', null, [1], true] as $bad) {
	$res = PFG_Feed::normalize($mk($rc(97), [['address' => 'phafe@phafe.com', 'split' => $bad]]), $po);
	ok(!empty($res['errors']) && in_array('support.0.split', array_column($res['errors'], 'path'), true), 'invalid support split refused: ' . json_encode($bad));
}
$po2 = $po; $po2['platform'] = [['name' => 'A', 'address' => 'a@x.com', 'split' => 60, 'type' => 'lnaddress'], ['name' => 'B', 'address' => 'b@x.com', 'split' => 60, 'type' => 'lnaddress']];
$nf2 = $mk($rc(97)); $nf2['value']['recipients'] = [];
$res = PFG_Feed::normalize($nf2, $po2); ok(in_array('support', array_column($res['errors'], 'path'), true), 'support splits totalling 100 or more are refused');
$nf = $mk($rc(97), [['address' => 'phafe@phafe.com', 'split' => 50]]); $nf['value']['recipients'] = [];
$res = PFG_Feed::normalize($nf, $po); $xn = PFG_Xml::build($res['model'], PFG_Feed::active_platform($po['platform'], $res['model']['support']), 1700000000);
ok(!$res['errors'] && strpos($xn, 'podcast:value') === false, 'no own recipients: no value block, whatever the support splits');
$fp = fn($m) => PFG_Feed::payment_fingerprint($m);
$a = PFG_Feed::normalize($mk($rc(97)), $po)['model']; $b = PFG_Feed::normalize($mk($rc(97)), $po)['model']; $c = PFG_Feed::normalize($mk($rc(96), [['address' => 'phafe@phafe.com', 'split' => 2]]), $po)['model'];
ok($fp($a) === $fp($b) && $fp($a) !== $fp($c), 'payment fingerprint changes when a support split changes');
$fc = $mk($rc(97)); $fc['created'] = 1700000000; $rcx = PFG_Feed::normalize($fc, $po);
ok(strpos(PFG_Xml::build($rcx['model'], [], 1794000000), '<pubDate>Tue, 14 Nov 2023 22:13:20 GMT</pubDate>') !== false, 'PHP: pubDate is the creation date');
$fa = $mk($rc(97)); $fa['author'] = 'Someone Else'; $fa['title'] = 'Acme & Co'; $ra = PFG_Feed::normalize($fa, $po); $xa = PFG_Xml::build($ra['model'], [], 1700000000);
ok(strpos($xa, '<itunes:author>Acme &amp; Co</itunes:author>') !== false && strpos($xa, 'Someone Else') === false, 'PHP: itunes:author is made from Name / title');

$resE = PFG_Feed::normalize($mk($rc(97)), $po); $xE = PFG_Xml::build($resE['model'], [], 1700000000);
ok(strpos($xE, 'itunes:explicit') === false, 'PHP: a new feed has no itunes:explicit tag');
$fe = $mk($rc(97)); $fe['explicit'] = true; $resE2 = PFG_Feed::normalize($fe, $po);
ok(strpos(PFG_Xml::build($resE2['model'], [], 1700000000), '<itunes:explicit>true</itunes:explicit>') !== false, 'PHP: explicit true keeps the tag');

$res = PFG_Feed::normalize($mk($rc(50)), $po);
ok(in_array('Your recipients must total 97% - it currently totals 50%. (Support for the developers currently totals 3%.)', array_column($res['errors'], 'message'), true), 'PHP recipient total message wording matches the new text');


// ---- lookups (no session needed)
$_COOKIE = [];
$xmlOk = '<?xml version="1.0"?><rss><channel><title>T</title></channel></rss>';
$GLOBALS['__http'] = fn($u, $a) => ['code' => 200, 'body' => $xmlOk]; $GLOBALS['__httplog'] = [];
$r = call('POST', '/lookup/feed', ['url' => 'https://phafe.com/x/some_songs.xml']);
ok(code($r) === 200 && data($r)['xml'] === $xmlOk, 'feed URL fetched on the server and XML returned');
ok($GLOBALS['__httplog'][0][0] === 'safe' && $GLOBALS['__httplog'][0][2]['redirection'] <= 3 && $GLOBALS['__httplog'][0][2]['limit_response_size'] > 0, 'fetch uses the SSRF-safe WordPress HTTP function with size limit');
foreach (['http://phafe.com/x.xml', 'ftp://x/y', 'https://', '', 'file:///etc/passwd', 'javascript:alert(1)', "https://a.com/x y"] as $bad) { $GLOBALS['__httplog'] = []; ok(code(call('POST', '/lookup/feed', ['url' => $bad])) === 422 && !$GLOBALS['__httplog'], 'bad feed URL refused without fetching: ' . var_export($bad, true)); }
foreach (['', 'nope', '../x', "11111111-2222-4333-8444-55555555555g"] as $badg) { $GLOBALS['__httplog'] = []; ok(code(call('POST', '/lookup/guid', ['guid' => $badg])) === 400 && !$GLOBALS['__httplog'], 'bad credit GUID refused without a lookup: ' . var_export($badg, true)); }
$GLOBALS['__http'] = fn($u, $a) => ['code' => 200, 'body' => json_encode(['data' => ['title' => 'Night Songs', 'release_artist' => 'Mia', 'image_url' => 'https://x.test/a.jpg', 'medium' => 'music']])];
$rg = call('POST', '/lookup/guid', ['guid' => '11111111-2222-4333-8444-555555555555']);
ok(code($rg) === 200 && (data($rg)['feed']['title'] ?? '') === 'Night Songs' && (data($rg)['feed']['artist'] ?? '') === 'Mia', 'credit GUID: title and artist come from Music Index');
$GLOBALS['__http'] = fn($u, $a) => ['code' => 404, 'body' => ''];
ok(code(call('POST', '/lookup/guid', ['guid' => '99999999-2222-4333-8444-555555555555'])) === 404, 'credit GUID: unknown feed gives 404');
$GLOBALS['__http'] = fn($u, $a) => ['code' => 404, 'body' => '']; ok(code(call('POST', '/lookup/feed', ['url' => 'https://phafe.com/gone.xml'])) === 502, 'upstream 404 -> clear 502 error');
$GLOBALS['__http'] = fn($u, $a) => new WP_Error('http_request_failed', 'blocked'); ok(code(call('POST', '/lookup/feed', ['url' => 'https://127.0.0.1/x.xml'])) === 502, 'blocked/unreachable address -> 502');
$GLOBALS['__http'] = fn($u, $a) => ['code' => 200, 'body' => str_repeat('a', 2097153)]; ok(code(call('POST', '/lookup/feed', ['url' => 'https://phafe.com/big.xml'])) === 413, 'oversized feed refused');
ok(code(call('POST', '/lookup/feed', 'url=https://x.com', ['Content-Type' => 'application/x-www-form-urlencoded'])) === 415, 'lookup refuses non-JSON bodies');
// item 90: a signed-in person's page reads one feed per release, so they have a higher limit than an anonymous visitor
{
  $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__http'] = fn($u, $a) => ['code' => 200, 'body' => '<rss><channel/></rss>'];
  $tokL = bin2hex(random_bytes(32)); $wpdb->insert('wp_pfg_sessions', ['token_hash' => hash('sha256', $tokL), 'csrf_hash' => 'x', 'account_id' => 1, 'created_at' => time(), 'expires' => time() + 3600]); $_COOKIE['pfg_session'] = $tokL;
  $okAll = true; for ($i = 0; $i < 40; $i++) { if (code(call('POST', '/lookup/feed', ['url' => 'https://phafe.com/x/r' . $i . '.xml'])) !== 200) { $okAll = false; break; } }
  ok($okAll, 'item 90: a signed-in account can read 40 release feeds in a row (limit is 200 per 5 minutes)');
  $keepCookie = $tokL; unset($_COOKIE['pfg_session']); $wpdb->query('DELETE FROM wp_pfg_limits');
  $hit = false; for ($i = 0; $i < 25; $i++) { if (code(call('POST', '/lookup/feed', ['url' => 'https://phafe.com/x/r' . $i . '.xml'])) === 429) { $hit = true; break; } }
  ok($hit, 'item 90: an anonymous visitor is still limited to 20 per 5 minutes');
  if ($keepCookie === $tokL) unset($_COOKIE['pfg_session']); else $_COOKIE['pfg_session'] = $keepCookie;
  $wpdb->query("DELETE FROM wp_pfg_sessions WHERE token_hash = '" . hash('sha256', $tokL) . "'"); $wpdb->query('DELETE FROM wp_pfg_limits');
}
// ---- item 70: only feeds come back
$wpdb->query('DELETE FROM wp_pfg_limits');
foreach (['an HTML page' => '<!doctype html><html><body>hi</body></html>', 'JSON' => '{"a":1}', 'plain text' => 'just some text, not a feed', 'XHTML' => '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body/></html>', 'a SOAP reply' => '<?xml version="1.0"?><Envelope><Body/></Envelope>', 'a script' => '<script>alert(1)</script><rss>', 'a feed that starts later' => "hello\n<rss><channel/></rss>"] as $what => $body) {
  $GLOBALS['__http'] = fn($u, $a) => ['code' => 200, 'body' => $body];
  $rr = call('POST', '/lookup/feed', ['url' => 'https://phafe.com/x']);
  ok(code($rr) === 422 && (is_wp_error($rr) ? $rr->get_error_code() : '') === 'pfg_not_feed', "lookup refuses $what (not a feed)");
}
foreach (['RSS' => '<rss version="2.0"><channel><title>T</title></channel></rss>', 'RSS with declaration and BOM' => "\xEF\xBB\xBF<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<rss><channel/></rss>", 'Atom' => '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>T</title></feed>', 'RDF' => '<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>', 'RSS after a comment' => '<?xml version="1.0"?><!-- made by x --><rss><channel/></rss>', 'RSS after a stylesheet instruction' => '<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="s.xsl"?><rss><channel/></rss>'] as $what => $body) {
  $GLOBALS['__http'] = fn($u, $a) => ['code' => 200, 'body' => $body];
  $rr = call('POST', '/lookup/feed', ['url' => 'https://phafe.com/x']);
  ok(code($rr) === 200 && data($rr)['xml'] === $body, "lookup returns $what");
}
$wpdb->query('DELETE FROM wp_pfg_limits');

// ---- item 69: CORS headers only for this site
ok(PFG_Rest::cors_headers_to_drop('') === [] && PFG_Rest::cors_headers_to_drop('https://phafe.com') === [] && PFG_Rest::cors_headers_to_drop('https://PHAFE.com') === [] && PFG_Rest::cors_headers_to_drop('http://phafe.com') === [], 'CORS: requests from this site (or with no Origin) keep their headers');
foreach (['https://blog.phafe.com', 'https://evil.example', 'https://phafe.com.evil.example', 'https://phafe.com:8443', 'null', 'https://sub.sub.phafe.com'] as $o) {
  $d = PFG_Rest::cors_headers_to_drop($o);
  ok(in_array('Access-Control-Allow-Origin', $d, true) && in_array('Access-Control-Allow-Credentials', $d, true), "CORS: Allow-Origin and Allow-Credentials are taken away for $o");
}
$served = PFG_Rest::restrict_cors(false, null, new WP_REST_Request('GET', '/wp/v2/posts', null, []), null);
ok($served === false, 'CORS: the filter hands back $served untouched (and leaves other plugins\' routes alone)');

$G1 = '07adf84f-c1fa-47a7-a121-0fb544e859bd'; $G2 = '11111111-1111-4111-8111-111111111111';
$GLOBALS['__http'] = function($u, $a) use ($G1, $G2) {
  if (strpos($u, 'https://api.musicindex.org/v1/search') === 0) return ['code' => 200, 'body' => json_encode(['data' => [
    ['entity_type' => 'track', 'entity_id' => 'trk1', 'feed_guid' => $G1], ['entity_type' => 'feed', 'entity_id' => $G1], ['entity_type' => 'feed', 'entity_id' => 'not-a-guid'], ['entity_type' => 'feed', 'entity_id' => $G2], ['bad' => 1]], 'pagination' => ['has_more' => true, 'cursor' => 'c']])];
  if (strpos($u, "https://api.musicindex.org/v1/feeds/$G1") === 0) return ['code' => 200, 'body' => json_encode(['data' => ['title' => 'Some <b>Songs</b>', 'release_artist' => 'MezzaForte', 'image_url' => 'http://insecure/a.png', 'feed_url' => 'https://phafe.com/x/some_songs.xml']])];
  if (strpos($u, "https://api.musicindex.org/v1/feeds/$G2") === 0) return ['code' => 200, 'body' => json_encode(['data' => ['title' => 'Other', 'release_artist' => '', 'image_url' => 'https://i.example/o.png']])];
  return ['code' => 404, 'body' => ''];
};
$GLOBALS['__httplog'] = []; $r = call('POST', '/lookup/search', ['q' => 'some songs']); $res = data($r)['results'] ?? [];
ok(code($r) === 200 && count($res) === 2, 'search returns de-duplicated albums (track hit mapped to album, junk hits skipped)');
ok($res[0]['guid'] === $G1 && $res[0]['feedUrl'] === 'https://phafe.com/x/some_songs.xml' && $res[0]['artist'] === 'MezzaForte' && $res[0]['image'] === '', 'details parsed; non-https image dropped');
ok($res[1]['feedUrl'] === '' && $res[1]['image'] === 'https://i.example/o.png', 'missing feed address left empty for the user to fill');
ok(array_reduce($GLOBALS['__httplog'], fn($c, $l) => $c && $l[0] === 'plain' && strpos($l[1], 'https://api.musicindex.org/v1/') === 0, true), 'only api.musicindex.org is contacted for search');
$n = count($GLOBALS['__httplog']); call('POST', '/lookup/search', ['q' => 'Some Songs']); ok(count($GLOBALS['__httplog']) === $n, 'item 78: the same search (any capitals) is answered from the cache with no Music Index call');
$n = count($GLOBALS['__httplog']); call('POST', '/lookup/search', ['q' => 'songs']); ok(count($GLOBALS['__httplog']) === $n + 1, 'album details cached (a different search makes only the search call)');
// item 78: a GUID Music Index does not know is asked for once, then remembered as a miss
$Gx = '22222222-2222-4222-8222-222222222222'; $prevHttp = $GLOBALS['__http']; $prevLog = $GLOBALS['__httplog']; $GLOBALS['__httplog'] = [];
$GLOBALS['__http'] = fn($u, $a) => ['code' => 404, 'body' => ''];
ok(code(call('POST', '/lookup/guid', ['guid' => $Gx])) === 404, 'unknown GUID: 404');
$n = count($GLOBALS['__httplog']); ok(code(call('POST', '/lookup/guid', ['guid' => $Gx])) === 404 && count($GLOBALS['__httplog']) === $n, 'item 78: the miss is cached, so the second lookup makes no Music Index call');
unset($GLOBALS['__tr']['pfg_mi_' . md5($Gx)]); $n = count($GLOBALS['__httplog']); call('POST', '/lookup/guid', ['guid' => $Gx]); ok(count($GLOBALS['__httplog']) === $n + 1, 'item 78: once the cache expires the GUID is asked for again');
$GLOBALS['__http'] = $prevHttp; $GLOBALS['__httplog'] = $prevLog;
ok(code(call('POST', '/lookup/search', ['q' => 'a'])) === 422, 'too-short query refused');
ok(code(call('POST', '/lookup/search', ['q' => 'x&limit=999#'])) === 200 && strpos(end($GLOBALS['__httplog'])[1], 'q=x%26limit%3D999%23') !== false, 'query is URL-encoded (no parameter injection)');
$GLOBALS['__http'] = fn($u, $a) => new WP_Error('x', 'down'); ok(code(call('POST', '/lookup/search', ['q' => 'anything'])) === 502, 'Music Index down -> 502 with friendly message');
$GLOBALS['__tr'] = []; $hit429 = false; for ($i = 0; $i < 25; $i++) { if (code(call('POST', '/lookup/search', ['q' => 'abc'])) === 429) { $hit429 = true; break; } } ok($hit429, 'lookups are rate limited (429)');

// ---- the limiter counts in its own table with atomic statements (TODO 74)
$limWho = '203.0.113.7';
$lim = 0; for ($i = 0; $i < 3; $i++) if (PFG_Auth::rate_limit('test_bucket', 3, 60, $limWho) === true) $lim++;
ok($lim === 3, 'rate limiter allows exactly the window\'s worth of requests');
$limBlocked = PFG_Auth::rate_limit('test_bucket', 3, 60, $limWho);
ok(is_wp_error($limBlocked) && $limBlocked->get_error_code() === 'pfg_rate' && $limBlocked->get_error_data()['status'] === 429, 'the next request in the same window is refused with 429');
ok(PFG_Auth::rate_limit('test_bucket', 3, 60, '203.0.113.8') === true, 'a different caller has its own count');
$limKey = substr(hash('sha256', 'test_bucket|' . $limWho), 0, 32);
$wpdb->query("UPDATE wp_pfg_limits SET expires = " . (time() - 1) . " WHERE bk = '" . $limKey . "'"); // the window runs out
ok(PFG_Auth::rate_limit('test_bucket', 3, 60, $limWho) === true, 'once the window has run out the next request opens a new one');
$lim = 0; for ($i = 0; $i < 2; $i++) if (PFG_Auth::rate_limit('test_bucket', 3, 60, $limWho) === true) $lim++;
ok($lim === 2 && is_wp_error(PFG_Auth::rate_limit('test_bucket', 3, 60, $limWho)), 'the new window counts from one again and is limited too');
ok(!array_filter(array_keys($GLOBALS['__tr']), fn($k) => strpos($k, 'pfg_rl_') === 0), 'the limiter keeps no transient (option) rows');
$wpdb->query("DELETE FROM wp_pfg_limits");

$_COOKIE['pfg_session'] = $savedCookie; $GLOBALS['__tr'] = [];
// ---- browser-key accounts: payments locked server-side
$skC = bin2hex(random_bytes(32)); $nC = nonce();
$rC = call('POST', '/auth/login', ['event' => sign($skC, "$B/auth/login", 'POST', $nC), 'browserKey' => true]);
ok(code($rC) === 200 && data($rC)['kind'] === 'browser', 'browser-key login: session reports kind=browser');
$tokC = bin2hex(random_bytes(32)); $accC = $wpdb->get_row("SELECT id FROM wp_pfg_accounts WHERE kind = 'browser'", ARRAY_A);
$wpdb->query("UPDATE wp_pfg_sessions SET token_hash = '" . hash('sha256', $tokC) . "' WHERE account_id = " . (int) $accC['id']); $_COOKIE['pfg_session'] = $tokC;
$HC = ['X-PFG-CSRF' => data(call('GET', '/me'))['csrf']];
$noPay = feed(['value' => ['recipients' => []]]); $noPay['value']['recipients'] = [];
ok(code(call('POST', '/me/feeds', ['slug' => 'locked-pay', 'feed' => feed()], $HC)) === 403, 'browser account: feed with payment recipients refused (403)');
$withFund = $noPay; $withFund['funding'] = ['url' => 'https://acme.example/support', 'text' => 'Support'];
ok(code(call('POST', '/me/feeds', ['slug' => 'locked-fund', 'feed' => $withFund], $HC)) === 403, 'browser account: funding link refused (403)');
$rc = call('POST', '/me/feeds', ['slug' => 'no-money', 'feed' => $noPay], $HC); ok(code($rc) === 201, 'browser account: feed without payments is created');
ok(code(call('PUT', '/me/feeds/' . data($rc)['id'], ['feed' => feed()], $HC)) === 403, 'browser account: adding payments on update refused (403)');
// the lock is decided by the account flag set at creation: a later login without the flag does not unlock it
$nC = nonce(); call('POST', '/auth/login', ['event' => sign($skC, "$B/auth/login", 'POST', $nC)]);
ok($wpdb->get_var("SELECT kind FROM wp_pfg_accounts WHERE id = " . (int) $accC['id']) === 'browser', 'logging in again without the browser flag does not unlock the account');
// ---- upgrade a browser-key account to a signer (two-key move)
$UP = "$B/me/upgrade";
function upgrade_call($skOld, $skNew, $newPub, $H, $nOld = null, $nNew = null){
  global $UP; $body = json_encode(['newPubkey' => $newPub]);
  $h = $H;
  if ($skOld) $h['X-PFG-Auth'] = base64_encode(json_encode(sign($skOld, $UP, 'POST', $nOld ?: nonce(), $body)));
  if ($skNew) $h['X-PFG-Auth-New'] = base64_encode(json_encode(sign($skNew, $UP, 'POST', $nNew ?: nonce(), $body)));
  return call('POST', '/me/upgrade', $body, $h);
}
function pubof($sk){ return trim(shell_exec("node -e \"const {getPublicKey}=require('" . __DIR__ . "/../build/node_modules/nostr-tools/lib/cjs/pure.js');const {hexToBytes}=require('" . __DIR__ . "/../build/node_modules/@noble/hashes/utils.js');console.log(getPublicKey(hexToBytes('$sk')))\"")); }
$skN = bin2hex(random_bytes(32)); $pubN = pubof($skN); $pubC = pubof($skC);
ok(code(upgrade_call($skC, null, $pubN, $HC)) === 428 && code(upgrade_call(null, $skN, $pubN, $HC)) === 428, 'upgrade needs both signatures (428 when either is missing)');
ok(code(upgrade_call($skC, $skC, $pubC, $HC)) === 422, 'upgrading to the same key refused');
$skX = bin2hex(random_bytes(32));
ok(code(upgrade_call($skC, $skX, $pubN, $HC)) === 403, 'new-key signature from a different key than the one named: refused');
ok(code(upgrade_call($skX, $skN, $pubN, $HC)) === 403, 'old-key signature from a key that is not the session key: refused');
$same = nonce(); ok(code(upgrade_call($skC, $skN, $pubN, $HC, $same, $same)) >= 400, 'both keys sharing one nonce refused');
$me = data(call('GET', '/me')); $HC = ['X-PFG-CSRF' => $me['csrf']]; ok($me['pubkey'] === $pubC, 'failed attempts changed nothing');
ok(code(upgrade_call($skC, $skA, $pubA, $HC)) === 409, 'new key that already has an account with feeds: refused');
// a throwaway empty account for the new key is replaced, not blocking
$nE = nonce(); call('POST', '/auth/login', ['event' => sign($skN, "$B/auth/login", 'POST', $nE)]); $_COOKIE['pfg_session'] = $tokC;
ok((int) $wpdb->get_var("SELECT COUNT(*) FROM wp_pfg_accounts WHERE pubkey = '$pubN'") === 1, 'precondition: the new key already has an empty account');
$HC = ['X-PFG-CSRF' => data(call('GET', '/me'))['csrf']];
$GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = [];
$oldN = nonce(); $newN = nonce(); $ru = upgrade_call($skC, $skN, $pubN, $HC, $oldN, $newN);
ok(code($ru) === 200 && data($ru)['kind'] === 'signer' && data($ru)['pubkey'] === $pubN, 'two-key move accepted: account is now a signer account on the new key');
$mg = $GLOBALS['__mail'];
ok(count($mg) === 1 && $mg[0]['to'] === 'acme@example.com' && strpos($mg[0]['subject'], 'key for your feed account was upgraded') !== false, 'email: the contact address of the account\'s feeds is told when its key is upgraded');
ok(count(data($ru)['feeds']) === 1 && data($ru)['feeds'][0]['slug'] === 'no-money', 'feeds stay with the account (same slug, GUID and URL)');
ok((int) $wpdb->get_var("SELECT COUNT(*) FROM wp_pfg_accounts WHERE pubkey = '$pubN'") === 1 && (int) $wpdb->get_var("SELECT COUNT(*) FROM wp_pfg_accounts WHERE pubkey = '$pubC'") === 0, 'one account per key after the move (the old key has none)');
ok(code(call('GET', '/me')) === 401, 'upgrade: the session cookie from before the move no longer works');
ok((int) $wpdb->get_var("SELECT COUNT(*) FROM wp_pfg_sessions WHERE account_id = " . (int) $accC['id']) === 1, 'upgrade: the account is left with exactly one new session (any other signed-in browser is signed out)');
ok(PFG_Auth::check_csrf(['csrf_hash' => $wpdb->get_var("SELECT csrf_hash FROM wp_pfg_sessions WHERE account_id = " . (int) $accC['id'])], data($ru)['csrf']), 'upgrade: the response carries the CSRF token of the new session');
$wpdb->query("UPDATE wp_pfg_sessions SET token_hash = '" . hash('sha256', $tokC) . "' WHERE account_id = " . (int) $accC['id']); // stands in for the new cookie
$HC = ['X-PFG-CSRF' => data(call('GET', '/me'))['csrf']];
ok(code(call('POST', '/me/feeds', ['slug' => 'now-paid', 'feed' => feed()], $HC)) === 201, 'payments unlocked after the upgrade');
// feed names: reserved or used names are bumped to the next free one, checking the real folder as well as the list
$rs = call('POST', '/me/feeds', ['slug' => 'admin', 'feed' => feed()], $HC);
ok(code($rs) === 201 && data($rs)['slug'] === 'admin1' && file_exists($GLOBALS['__up'] . '/wp-content/pubfeeds/admin1.xml'), 'reserved name "admin" is silently saved as admin1 (the response carries the name used)');
ok(PFG_Storage::available_slug('test') === 'test1', 'reserved name test becomes test1');
mkdir($GLOBALS['__up'] . '/wp-content/pubfeeds/diskonly', 0755, true); mkdir($GLOBALS['__up'] . '/wp-content/pubfeeds/diskonly1', 0755, true); file_put_contents($GLOBALS['__up'] . '/wp-content/pubfeeds/diskonly2.xml', 'x');
ok(PFG_Storage::slug_is_free('diskonly') === false && PFG_Storage::available_slug('diskonly') === 'diskonly3', 'a folder or file that exists on disk (but not in the database) is skipped: diskonly, diskonly1, diskonly2 taken, diskonly3 used');
$long = str_repeat('a', 40); $av = PFG_Storage::available_slug($long); ok($av === $long, 'a free 40-character name is kept'); mkdir($GLOBALS['__up'] . '/wp-content/pubfeeds/' . $long, 0755, true);
$av = PFG_Storage::available_slug($long); ok($av === str_repeat('a', 39) . '1' && strlen($av) === 40, 'a 40-character name that is taken stays within 40 characters when numbered');
ok(PFG_Storage::available_slug('ab') === '' && PFG_Storage::available_slug('Bad Name') === '', 'malformed names are not "fixed" by numbering');
ok(code(upgrade_call($skN, $skA, $pubA, $HC)) === 409, 'a signer account cannot be "upgraded" again');
ok(code(call('POST', '/auth/login', ['event' => sign($skC, "$B/auth/login", 'POST', nonce()), 'browserKey' => true])) === 200 && $wpdb->get_var("SELECT kind FROM wp_pfg_accounts WHERE pubkey = '$pubC'") === 'browser', 'the old key signing in again gets a fresh empty browser account, not the moved one');
// ---- admin: move a feed to another account (domain-control check)
$mvId = (int) data($rc)['id']; $skZ = bin2hex(random_bytes(32)); $pubZ = pubof($skZ); $npubZ = PFG_Nostr::npub_encode($pubZ);
$ownerOf = fn($id) => (string) $wpdb->get_var("SELECT a.pubkey FROM wp_pfg_feeds f JOIN wp_pfg_accounts a ON a.id = f.account_id WHERE f.id = " . (int) $id);
$GLOBALS['__httplog'] = []; $GLOBALS['__http'] = fn($u, $a) => ['code' => 404, 'body' => ''];
$r1 = PFG_Storage::move_feed($mvId, $npubZ); ok(is_wp_error($r1) && strpos($r1->get_error_message(), 'not shown control') === false ? true : is_wp_error($r1), 'move: refused when the website shows nothing');
ok(is_wp_error($r1) && strpos($r1->get_error_message(), $npubZ) !== false && strpos($r1->get_error_message(), '/.well-known/nostr.json') !== false, 'move: the refusal tells the new owner what to publish');
ok($ownerOf($mvId) === $pubN, 'move: the feed stays with its owner after a refusal');
ok(array_reduce($GLOBALS['__httplog'], fn($c, $l) => $c && $l[0] === 'safe' && strpos($l[1], 'https://acme.example') === 0, true) && count($GLOBALS['__httplog']) === 2, 'move: only the feed\'s own https website is contacted, through the safe HTTP function (nostr.json and the page)');
$GLOBALS['__http'] = fn($u, $a) => strpos($u, 'nostr.json') ? ['code' => 200, 'body' => json_encode(['names' => ['someone' => ($pubZ[0] === 'a' ? 'b' : 'a') . substr($pubZ, 1)]])] : ['code' => 200, 'body' => '<html>no key here</html>'];
ok(is_wp_error(PFG_Storage::move_feed($mvId, $npubZ)), 'move: a nostr.json that lists a different key does not pass');
$GLOBALS['__http'] = fn($u, $a) => strpos($u, 'nostr.json') ? ['code' => 200, 'body' => json_encode(['names' => ['_' => $pubZ]])] : ['code' => 404, 'body' => ''];
$GLOBALS['__tr'] = []; $mv = PFG_Storage::move_feed($mvId, $npubZ);
ok(!is_wp_error($mv) && $ownerOf($mvId) === $pubZ && strpos($mv['how'], 'nostr.json') !== false, 'move: NIP-05 listing on the feed\'s domain proves control; the feed moves');
ok(file_exists($GLOBALS['__up'] . '/wp-content/pubfeeds/no-money.xml') && (int) $wpdb->get_var("SELECT COUNT(*) FROM wp_pfg_feeds WHERE id = $mvId") === 1, 'move: file and feed record unchanged (same address, same GUID)');
// the page itself shows the npub (second proof)
$GLOBALS['__http'] = fn($u, $a) => strpos($u, 'nostr.json') ? ['code' => 404, 'body' => ''] : ['code' => 200, 'body' => '<a href="https://njump.me/' . PFG_Nostr::npub_encode($pubN) . '">me</a>'];
$mv2 = PFG_Storage::move_feed($mvId, $pubN); ok(!is_wp_error($mv2) && $ownerOf($mvId) === $pubN, 'move: npub shown on the website also proves control (moved back, key given as hex)'. ' ' . (is_wp_error($mv2) ? $mv2->get_error_message() : ''));
$GLOBALS['__http'] = fn($u, $a) => ['code' => 404, 'body' => ''];
$mv3 = PFG_Storage::move_feed($mvId, $npubZ, true); ok(!is_wp_error($mv3) && $ownerOf($mvId) === $pubZ, 'move: the administrator can skip the check explicitly');
ok(is_wp_error(PFG_Storage::move_feed($mvId, $npubZ, true)), 'move: moving to the current owner is refused');
ok(is_wp_error(PFG_Storage::move_feed($mvId, 'npub1notvalid', true)) && is_wp_error(PFG_Storage::move_feed(999999, $npubZ, true)), 'move: bad key or unknown feed refused');
$accZ = PFG_Storage::get_account_by_pubkey($pubZ); PFG_Storage::set_account_status((int) $accZ['id'], 'blocked');
ok(is_wp_error(PFG_Storage::move_feed((int) $f['id'], $npubZ, true)), 'move: a blocked account cannot be given a feed'); PFG_Storage::set_account_status((int) $accZ['id'], 'active');
$GLOBALS['__http'] = null; $GLOBALS['__httplog'] = [];
// ---- suspend keeps the file (recoverable); delete is final
$sf = PFG_Storage::get_feed($mvId); $pubFile = $GLOBALS['__up'] . '/wp-content/pubfeeds/' . $sf['slug'] . '.xml'; $before = file_get_contents($pubFile);
PFG_Storage::suspend_feed($sf);
$qd = $GLOBALS['__up'] . '/wp-content/pubfeeds-suspended'; $qfiles = glob($qd . '/' . $sf['slug'] . '-*.xml');
ok(!file_exists($pubFile) && PFG_Storage::get_feed($mvId)['status'] === 'suspended', 'suspend: the public file is gone and the feed is suspended');
ok(count($qfiles) === 1 && file_get_contents($qfiles[0]) === $before, 'suspend: the file was moved (kept byte for byte), not deleted');
ok(file_exists($qd . '/.htaccess') && file_exists($qd . '/index.html') && preg_match('/-[0-9a-f]{16}\.xml$/', $qfiles[0]), 'suspended files are in a closed folder with a name that cannot be guessed');
ok(PFG_Storage::unsuspend_feed(PFG_Storage::get_feed($mvId)) === true && file_get_contents($pubFile) === $before && PFG_Storage::get_feed($mvId)['status'] === 'published' && !glob($qd . '/' . $sf['slug'] . '-*.xml'), 'unsuspend: the same file is put back and the kept copy is cleared');
PFG_Storage::suspend_feed(PFG_Storage::get_feed($mvId)); array_map('unlink', glob($qd . '/' . $sf['slug'] . '-*.xml'));
ok(PFG_Storage::unsuspend_feed(PFG_Storage::get_feed($mvId)) === true && file_exists($pubFile) && strpos(file_get_contents($pubFile), '<rss') !== false, 'unsuspend with no kept file: rebuilt from the saved settings');
PFG_Storage::suspend_feed(PFG_Storage::get_feed($mvId)); PFG_Storage::tombstone_feed(PFG_Storage::get_feed($mvId));
ok(!glob($qd . '/' . $sf['slug'] . '-*.xml') && !file_exists($pubFile), 'delete is final: the kept copy is removed too');
// purge: only a deleted feed can be wiped from the table; its name is then free again
$delRow = PFG_Storage::get_feed($mvId);
ok($delRow['status'] === 'deleted', 'the feed is marked deleted before it is purged');
$liveRow = $delRow; $liveRow['status'] = 'published';
ok(PFG_Storage::purge_feed($liveRow) === false && PFG_Storage::get_feed($mvId) !== null, 'purge refuses a feed that is not deleted');
$purgedSlug = $delRow['slug'];
ok(PFG_Storage::purge_feed($delRow) === true && PFG_Storage::get_feed($mvId) === null, 'purge removes a deleted feed from the table entirely');
ok(PFG_Storage::slug_is_free($purgedSlug), 'a purged feed\'s name can be used again');
$_COOKIE['pfg_session'] = $savedCookie;
// ---- logout, config
ok(code(call('POST', '/auth/logout', null, $H)) === 200 && code(call('GET', '/me')) === 401, 'logout ends the session');
$cfg = PFG_Rest::client_config(); ok(json_encode($cfg) && $cfg['hostingAvailable'] === true && $cfg['urls']['feedTemplate'] === "$B/me/feeds/0" && count($cfg['platform']) === 3 && !array_key_exists('applyPlatformToExports', $cfg) && $cfg['platform'][0]['address'] === 'phafe@phafe.com' && $cfg['platform'][1]['address'] === 'heycitizen@getalby.com' && $cfg['platform'][2]['address'] === 'podcastindex@getalby.com', 'client config sane (three support recipients in order: Phafe, Music Index, Podcastindex)');

// ---- item 73: the Cloudflare header is believed only when the connection comes from Cloudflare
$setCf = function($on) { $o = get_option('pfg_settings', []); $o['trust_cf_ip'] = $on ? 1 : 0; update_option('pfg_settings', $o); };
$_SERVER['HTTP_CF_CONNECTING_IP'] = '203.0.113.9';
$_SERVER['REMOTE_ADDR'] = '172.70.1.5'; $setCf(1);
ok(PFG_Auth::client_ip() === '203.0.113.9', 'item 73: from a Cloudflare address the visitor address in the header is used');
$_SERVER['REMOTE_ADDR'] = '198.51.100.7';
ok(PFG_Auth::client_ip() === '198.51.100.7', 'item 73: from any other address the header is ignored (cannot be forged by connecting directly)');
$_SERVER['REMOTE_ADDR'] = '2606:4700:10::1';
ok(PFG_Auth::client_ip() === '203.0.113.9', 'item 73: Cloudflare IPv6 addresses count');
$_SERVER['HTTP_CF_CONNECTING_IP'] = 'not-an-ip';
ok(PFG_Auth::client_ip() === '2606:4700:10::1', 'item 73: a junk header from Cloudflare falls back to the connecting address');
$_SERVER['HTTP_CF_CONNECTING_IP'] = '203.0.113.9'; $_SERVER['REMOTE_ADDR'] = '172.70.1.5'; $setCf(0);
ok(PFG_Auth::client_ip() === '172.70.1.5', 'item 73: with the setting off the header is never used');
ok(PFG_Auth::ip_in_cidr('104.16.0.1', '104.16.0.0/13') && PFG_Auth::ip_in_cidr('104.23.255.255', '104.16.0.0/13') && !PFG_Auth::ip_in_cidr('104.24.0.1', '104.16.0.0/13') && !PFG_Auth::ip_in_cidr('104.15.255.255', '104.16.0.0/13'), 'item 73: CIDR edges (/13) are exact');
ok(PFG_Auth::ip_in_cidr('2a06:98c7:ffff::1', '2a06:98c0::/29') && !PFG_Auth::ip_in_cidr('2a06:98c8::1', '2a06:98c0::/29') && !PFG_Auth::ip_in_cidr('1.2.3.4', '2606:4700::/32') && !PFG_Auth::ip_in_cidr('::1', '104.16.0.0/13') && !PFG_Auth::ip_in_cidr('junk', '104.16.0.0/13'), 'item 73: IPv6 /29 edge, mixed families and junk are refused');
unset($_SERVER['HTTP_CF_CONNECTING_IP']); unset($_SERVER['REMOTE_ADDR']);

// ---- item 76: a write sweeps old temp files from that feed's folder
{
  $d = $GLOBALS['__up'] . '/sweep_test'; @mkdir($d, 0755, true);
  file_put_contents("$d/.pfgOLD1", 'x'); touch("$d/.pfgOLD1", time() - 7200);
  file_put_contents("$d/.pfgNEW1", 'x'); file_put_contents("$d/keep.xml", 'x'); touch("$d/keep.xml", time() - 7200);
  $n = PFG_Storage::sweep_temp_files($d);
  ok($n === 1 && !file_exists("$d/.pfgOLD1") && file_exists("$d/.pfgNEW1") && file_exists("$d/keep.xml"), 'item 76: only temp files older than an hour are removed (fresh ones and real files stay)');
  exec('rm -rf ' . escapeshellarg($d));
  ok(PFG_Storage::sweep_temp_files($GLOBALS['__up'] . '/no_such_dir') === 0, 'item 76: a missing folder is fine');
}

// ---- item 97: the public page of a feed
{
  ok(strpos(file_get_contents(__DIR__ . '/../plugin/includes/class-pfg-page.php'), '.art.ph{display:flex;font-size:3rem}') !== false, 'TODO 127: the initial of a release with no art is centred');
  $css = file_get_contents(__DIR__ . '/../plugin/includes/class-pfg-page.php');
  ok(strpos($css, 'grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}') !== false && strpos($css, '@media (max-width:640px) and (orientation:portrait){.grid{grid-template-columns:minmax(0,1fr)}') !== false, 'TODO 126: releases keep the original grid, one per row only on small portrait screens');
  $mk = function ($slug, $status, $over = []) use ($wpdb) {
    $m = array_merge(['title' => 'Acme <b>Records</b>', 'author' => 'A & B', 'description' => "Line one <script>alert(1)</script>\n\nSecond paragraph", 'image' => 'https://img.example/a.jpg', 'link' => 'https://acme.example/', 'ownerEmail' => 'secret@acme.example', 'npub' => 'npub1secretkeyvalue', 'newFeedUrl' => '', 'funding' => ['url' => 'https://pay.example/x', 'text' => 'Tip us'],
      'persons' => [['name' => 'Jo Mix', 'role' => 'engineer', 'href' => 'https://jo.example/', 'img' => '', 'group' => '']],
      'releases' => [['feedGuid' => '07adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/r.xml', 'title' => 'Song "One"', 'feedImg' => 'https://img.example/r.jpg', 'rel' => ['mixing-engineer', 'producer']], ['feedGuid' => '17adf84f-c1fa-47a7-a121-0fb544e859bd', 'feedUrl' => 'https://x.example/s.xml', 'title' => 'Plain', 'feedImg' => 'javascript:alert(1)', 'rel' => []]]], $over);
    return PFG_Storage::insert_feed(1, $slug, sprintf('%08x-0000-4000-8000-%012x', mt_rand(), mt_rand()), $m, $status);
  };
  $mk('pagefeed', 'published'); $r = PFG_Page::render('pagefeed'); $h = $r['html'];
  ok($r['code'] === 200 && strpos($h, 'Acme &lt;b&gt;Records&lt;/b&gt;') !== false && strpos($h, '<b>Records') === false, 'item 97: the public page shows the feed title, escaped');
  ok(strpos($h, '<script>alert(1)') === false && strpos($h, 'Second paragraph') !== false, 'item 97: markup in the description is escaped, paragraphs kept');
  ok(strpos($h, 'secret@acme.example') === false && strpos($h, 'npub1secretkeyvalue') === false, 'item 97: the contact email and account key are never shown');
  ok(strpos($h, 'Song &quot;One&quot;') !== false && strpos($h, 'Mixing engineer') !== false && strpos($h, 'Producer') !== false && strpos($h, 'https://img.example/r.jpg') !== false, 'item 97: releases show artwork, title and roles');
  ok(strpos($h, 'javascript:') === false, 'item 97: a non-https image is never used');
  ok(strpos($h, 'property="og:title"') !== false && strpos($h, 'og:image" content="https://img.example/a.jpg"') !== false && strpos($h, 'rel="canonical" href="https://phafe.com/?pubfeed=pagefeed"') !== false, 'item 97: link-preview tags and the canonical address');
  ok(strpos($h, 'Tip us') !== false && strpos($h, 'Jo Mix') !== false && strpos($h, 'Feed address') === false && strpos($h, 'Publisher feed for') !== false && strpos($h, 'width=device-width') !== false, 'item 97: support link, people, no feed address section, "Publisher feed for", mobile viewport');
  $GLOBALS['__opts']['permalink_structure'] = '/%postname%/'; ok(PFG_Page::url('pagefeed') === 'https://phafe.com/pubfeed/pagefeed/', 'item 97: pretty address when the site uses permalinks'); unset($GLOBALS['__opts']['permalink_structure']);
  ok(PFG_Page::render('nosuchfeed')['code'] === 404 && PFG_Page::render('../etc')['code'] === 404 && PFG_Page::render('')['code'] === 404, 'item 97: unknown or malformed names give 404');
  $mk('pagedraft', 'suspended'); ok(PFG_Page::render('pagedraft')['code'] === 404, 'item 97: a suspended feed has no public page');
  $id2 = $mk('pagegone', 'published'); PFG_Storage::tombstone_feed(PFG_Storage::get_feed($id2)); ok(PFG_Page::render('pagegone')['code'] === 404, 'item 97: a deleted feed has no public page');
  $id3 = $mk('pagemoved', 'published', ['newFeedUrl' => 'https://elsewhere.example/f.xml']); PFG_Storage::set_moved_at($id3, time()); $hm = PFG_Page::render('pagemoved')['html'];
  ok(strpos($hm, 'This feed has moved') !== false && strpos($hm, 'https://elsewhere.example/f.xml') !== false, 'item 97: a moved feed says where it went');
}


// ---- TODO 106: release links, artist, confirmation badges
{
  $OWN = '11111111-2222-4333-8444-555555555555'; $RG1 = '07adf84f-c1fa-47a7-a121-0fb544e859bd'; $RG2 = '17adf84f-c1fa-47a7-a121-0fb544e859bd'; $RG3 = '27adf84f-c1fa-47a7-a121-0fb544e859bd'; $RG4 = '37adf84f-c1fa-47a7-a121-0fb544e859bd';
  $rss = fn($inner) => '<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>R</title>' . $inner . '</channel></rss>';
  $pub = fn($attrs) => '<podcast:publisher><podcast:remoteItem medium="publisher" ' . $attrs . ' /></podcast:publisher>';
  $i = PFG_Page::inspect_release($rss($pub('feedGuid="' . $OWN . '" title="Mia" rel="artist producer"')), $OWN, ['producer', 'artist'], 'Acme');
  ok($i['status'] === 'confirmed' && $i['artist'] === 'Acme', 'item 106: same roles (any order) = confirmed; our own link is the artist, named by our title');
  $i = PFG_Page::inspect_release($rss($pub('feedGuid="' . $OWN . '" rel="artist"')), $OWN, ['producer'], 'Acme');
  ok($i['status'] === 'rel-mismatch', 'item 106: different roles = partial');
  $i = PFG_Page::inspect_release($rss($pub('feedGuid="' . $OWN . '"')), $OWN, ['producer'], 'Acme');
  ok($i['status'] === 'rel-mismatch', 'item 106: no roles on their side = partial');
  $i = PFG_Page::inspect_release($rss($pub('feedGuid="' . $RG4 . '" title="Other Artist" rel="artist"')), $OWN, ['producer'], 'Acme');
  ok($i['status'] === 'missing' && $i['artist'] === 'Other Artist', 'item 106: no link back = not confirmed; the artist comes from the link title');
  $i = PFG_Page::inspect_release($rss('<podcast:person role="artist">Jo Singer</podcast:person>'), $OWN, ['producer'], 'Acme');
  ok($i['status'] === 'missing' && $i['artist'] === 'Jo Singer', 'item 106: artist falls back to the podcast:person');
  $i = PFG_Page::inspect_release('<html>nope</html>', $OWN, [], 'Acme'); ok($i['status'] === 'unknown', 'item 106: something that is not a feed is unknown');
  $i = PFG_Page::inspect_release('<!DOCTYPE x [<!ENTITY a "b">]>' . $rss(''), $OWN, [], 'Acme'); ok($i['status'] === 'unknown', 'item 106: DOCTYPE and entities are refused');

  $feedsXml = [
    'https://x.example/r1.xml' => $rss($pub('feedGuid="' . $OWN . '" title="Mia" rel="producer"')),
    'https://x.example/r2.xml' => $rss($pub('feedGuid="' . $OWN . '" rel="label"')),
    'https://x.example/r3.xml' => $rss($pub('feedGuid="' . $RG4 . '" feedUrl="https://x.example/artist.xml" rel="artist"')),
    'https://x.example/artist.xml' => $rss(''),
  ];
  $feedsXml['https://x.example/artist.xml'] = str_replace('<title>R</title>', '<title>Artist Feed Title</title>', $feedsXml['https://x.example/artist.xml']);
  $GLOBALS['__http'] = fn($u, $a) => isset($feedsXml[$u]) ? ['code' => 200, 'body' => $feedsXml[$u]] : ['code' => 404, 'body' => ''];
  $mm = ['title' => 'Acme', 'description' => 'd', 'releases' => [
    ['feedGuid' => $RG1, 'feedUrl' => 'https://x.example/r1.xml', 'title' => 'One', 'feedImg' => '', 'rel' => ['producer']],
    ['feedGuid' => $RG2, 'feedUrl' => 'https://x.example/r2.xml', 'title' => 'Two', 'feedImg' => '', 'rel' => ['producer']],
    ['feedGuid' => $RG3, 'feedUrl' => 'https://x.example/r3.xml', 'title' => 'Three', 'feedImg' => '', 'rel' => ['producer']],
    ['feedGuid' => $RG4, 'feedUrl' => 'https://x.example/gone.xml', 'title' => 'Four', 'feedImg' => '', 'rel' => ['producer']]]];
  PFG_Storage::insert_feed(1, 'relcheck', $OWN, $mm, 'published');
  $rr = function ($slug) { $q = new WP_REST_Request('GET', '/pfg/v1/page/' . $slug . '/releases'); $q['slug'] = $slug; return PFG_Page::route_releases($q); };
  $GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits');
  $pg = PFG_Page::render('relcheck')['html'];
  ok(strpos($pg, 'Valueverse Releases') !== false && strpos($pg, 'data-src="') !== false && substr_count($pg, 'Checking…') === 4 && strpos($pg, '>Share<') !== false && strpos($pg, 'Copy link') === false, 'item 106: heading, Share button (no Copy link); badges start as "Checking…" until the releases are read');
  ok(strpos($pg, 'href="https://phafe.com/musiclink/?album=' . $RG1 . '"') !== false && substr_count($pg, 'musiclink/?album=' . $RG1) === 2 && substr_count($pg, 'target="_blank" rel="noopener"') >= 8, 'item 106: the cover and the title both link to the release page, in a new tab');
  $res = $rr('relcheck'); $d = data($res)['releases'] ?? [];
  ok(!is_wp_error($res) && ($d[$RG1]['status'] ?? '') === 'confirmed' && ($d[$RG1]['artist'] ?? '') === 'Acme' && ($d[$RG2]['status'] ?? '') === 'rel-mismatch' && ($d[$RG3]['status'] ?? '') === 'missing' && ($d[$RG3]['artist'] ?? '') === 'Artist Feed Title' && ($d[$RG4]['status'] ?? '') === 'unknown', 'item 106: the releases route gives confirmed / partial / not confirmed / unknown, and reads the artist feed when needed');
  $n = count($GLOBALS['__httplog']); $res = $rr('relcheck'); ok(count($GLOBALS['__httplog']) === $n, 'item 106: the result is cached (no more fetches)');
  $pg = PFG_Page::render('relcheck')['html'];
  ok(strpos($pg, 'data-src=') === false && strpos($pg, 'class="badge ok"') !== false && strpos($pg, 'class="badge warn"') !== false && strpos($pg, 'class="badge bad"') !== false && strpos($pg, '>by Acme<') !== false && strpos($pg, '>by Artist Feed Title<') !== false, 'item 106: once cached, the page itself shows the badges and " by <artist>"');
  ok(code($rr('nosuchfeed')) === 404, 'item 106: the releases route answers 404 for an unknown feed');
  // TODO 131 chunk 6: the public page of a person feed
  $PG = '44444444-2222-4333-8444-555555555555';
  $per = fn($x) => '<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>R</title><item><title>T</title>' . $x . '</item></channel></rss>';
  $feedsXml['https://x.example/p1.xml'] = $per('<podcast:person role="mixing engineer" group="audio post-production" feedGuid="' . $PG . '">Jane Doe</podcast:person>');
  $feedsXml['https://x.example/p2.xml'] = $per('<podcast:person role="producer">jane doe</podcast:person>');
  $feedsXml['https://x.example/p3.xml'] = $per('<podcast:person>Someone</podcast:person>');
  $GLOBALS['__http'] = fn($u, $a) => isset($feedsXml[$u]) ? ['code' => 200, 'body' => $feedsXml[$u]] : ['code' => 404, 'body' => ''];
  $pm = ['kind' => 'person', 'title' => 'Jane Doe', 'description' => 'Mixing engineer.', 'links' => ['https://bsky.app/profile/jane.example', 'http://insecure.example'], 'releases' => [
    ['feedGuid' => $RG1, 'feedUrl' => 'https://x.example/p1.xml', 'title' => 'One', 'feedImg' => '', 'rel' => [], 'roles' => ['mixing engineer']],
    ['feedGuid' => $RG2, 'feedUrl' => 'https://x.example/p2.xml', 'title' => 'Two', 'feedImg' => '', 'rel' => [], 'roles' => ['producer']],
    ['feedGuid' => $RG3, 'feedUrl' => 'https://x.example/p3.xml', 'title' => 'Three', 'feedImg' => '', 'rel' => [], 'roles' => []]]];
  PFG_Storage::insert_feed(1, 'janedoe', $PG, $pm, 'published');
  $pg = PFG_Page::render('janedoe')['html'];
  ok(strpos($pg, 'Person feed for') !== false && strpos($pg, '>Credits <') !== false && strpos($pg, 'Valueverse Releases') === false && strpos($pg, 'data-person="1"') !== false, 'person page: kicker and heading are for a person feed');
  ok(strpos($pg, 'href="https://bsky.app/profile/jane.example" rel="me noopener"') !== false && strpos($pg, 'insecure.example') === false && strpos($pg, '<h2>Links</h2>') !== false && strpos($pg, 'Mixing engineer') !== false, 'person page: https links with rel="me", no http link, the credit roles are shown');
  $res = $rr('janedoe'); $d = data($res)['releases'] ?? [];
  ok(($d[$RG1]['status'] ?? '') === 'confirmed' && ($d[$RG2]['status'] ?? '') === 'name-only' && ($d[$RG3]['status'] ?? '') === 'missing', 'person page: credits are confirmed by feedGuid, partial by name only, otherwise missing');
  $pg = PFG_Page::render('janedoe')['html'];
  ok(strpos($pg, 'Credit confirmed') !== false && strpos($pg, 'class="badge warn"') !== false && strpos($pg, 'links back to this publisher feed') === false, 'person page: once cached, badges use credit wording');
  $ttl = fn() => end($GLOBALS['__trttl']);
  // TODO 132 (a): page checks use the short timeout; a feed that failed is not tried again for ten minutes
  $logFor = fn($needle) => array_filter($GLOBALS['__httplog'], fn($e) => strpos($e[1], $needle) !== false);
  ok(max(array_map(fn($e) => $e[2]['timeout'] ?? 0, $logFor('x.example/p'))) === PFG_Page::CHECK_TIMEOUT, 'item 132: release feeds are read with the short page timeout, not 8');
  ok(max(array_map(fn($e) => $e[2]['timeout'] ?? 0, $logFor('gone.xml'))) === PFG_Page::CHECK_TIMEOUT, 'item 132: so is the one that failed');
  $dropMaps = function () { $GLOBALS['__tr'] = array_filter($GLOBALS['__tr'], fn($k) => strpos($k, 'pfg_pg_') !== 0, ARRAY_FILTER_USE_KEY); };
  $before = count($logFor('gone.xml')); $dropMaps(); $rr('relcheck');
  ok(count($logFor('gone.xml')) === $before, 'item 132: with the check map gone, a release feed that failed is not fetched again inside its ten minutes');
  $GLOBALS['__tr'] = array_filter($GLOBALS['__tr'], fn($k) => strpos($k, 'pfg_pgf_') !== 0, ARRAY_FILTER_USE_KEY); $dropMaps(); $rr('relcheck');
  ok(count($logFor('gone.xml')) === $before + 1, 'item 132: after the window it is tried again');
  ok($ttl() === 300, 'item 138: a check with anything not confirmed is cached for only five minutes');
  $feedsXml['https://x.example/p2.xml'] = $per('<podcast:person feedGuid="' . $PG . '">Jane Doe</podcast:person>');
  $feedsXml['https://x.example/p3.xml'] = $feedsXml['https://x.example/p2.xml'];
  $GLOBALS['__tr'] = []; $wpdb->query('DELETE FROM wp_pfg_limits');
  $GLOBALS['__http'] = fn($u, $a) => isset($feedsXml[$u]) ? ['code' => 200, 'body' => $feedsXml[$u]] : ['code' => 404, 'body' => ''];
  $d = data($rr('janedoe'))['releases'] ?? [];
  ok(($d[$RG2]['status'] ?? '') === 'confirmed' && ($d[$RG3]['status'] ?? '') === 'confirmed' && $ttl() === 3600, 'item 138: once every release is confirmed the result is cached for an hour');
  $i = PFG_Page::inspect_person_credit($per('<podcast:person feedUrl="https://phafe.com/wp-content/uploads/rssfeed/janedoe.xml">J</podcast:person>'), $PG, 'https://phafe.com/wp-content/uploads/rssfeed/janedoe.xml', 'Jane Doe');
  ok($i['status'] === 'confirmed' && PFG_Page::inspect_person_credit('<html>', $PG, '', 'x')['status'] === 'unknown', 'person page: matched by feedUrl too; an unreadable feed is unknown');
  $GLOBALS['__http'] = fn($u, $a) => isset($feedsXml[$u]) ? ['code' => 200, 'body' => $feedsXml[$u]] : ['code' => 404, 'body' => ''];
  $GLOBALS['__http'] = null;
}

// ---- TODO 111-114: contact email recorded, one-time code for a new feed, notice when the contact email changes
{
  $n = nonce(); $r = call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'POST', $n)]); $tk = bin2hex(random_bytes(32));
  $wpdb->query("UPDATE wp_pfg_sessions SET token_hash = '" . hash('sha256', $tk) . "' WHERE account_id = 1"); $_COOKIE['pfg_session'] = $tk; $H = ['X-PFG-CSRF' => data(call('GET', '/me'))['csrf']];
  PFG_Verify::$required = true; $wpdb->query('DELETE FROM wp_pfg_feeds'); $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__tr'] = []; $GLOBALS['__mail'] = [];
  // an account with a feed already would hit its limit; use a fresh feed name under the same account after deleting nothing: raise the limit
  $mf = PFG_Settings::get('max_feeds_per_account');
  $nopay = function ($o) { $f = feed($o); $f['value']['recipients'] = []; return $f; }; // an in-browser-key account cannot have payments
  $mk2 = fn($slug, $email = 'new@example.org') => ['slug' => $slug, 'feed' => $nopay(['ownerEmail' => $email])];
  $r = call('POST', '/me/feeds', $mk2('codefeed'), $H);
  ok(code($r) === 403 && ($r->data['code'] ?? '') === 'pfg_email_code_required' || (is_wp_error($r) && $r->get_error_code() === 'pfg_email_code_required'), 'item 113: a new feed cannot be saved without a code');
  $r = call('POST', '/me/feeds/email-code', ['email' => 'nonsense'], $H); ok(code($r) === 400, 'item 113: a code is not sent to something that is not an address');
  $GLOBALS['__mail'] = []; $r = call('POST', '/me/feeds/email-code', ['email' => 'New@Example.org'], $H);
  $m1 = $GLOBALS['__mail']; preg_match('/\b(\d{6})\b/', $m1[0]['body'] ?? '', $mm); $good = $mm[1] ?? '';
  ok(code($r) === 200 && count($m1) === 1 && $m1[0]['to'] === 'new@example.org' && $good !== '' && strpos($m1[0]['subject'], $good) !== false, 'item 113: the code is emailed to the contact address');
  $bad = $good === '000000' ? '111111' : '000000';
  $r = call('POST', '/me/feeds', $mk2('codefeed') + ['emailCode' => $bad], $H); ok(code($r) === 403 && strpos(is_wp_error($r) ? $r->get_error_message() : '', 'not right') !== false, 'item 113: a wrong code is refused');
  $r = call('POST', '/me/feeds', $mk2('codefeed', 'other@example.org') + ['emailCode' => $good], $H); ok(code($r) === 403, 'item 113: a code sent to one address does not work for another');
  for ($i = 0; $i < 6; $i++) { $r = call('POST', '/me/feeds', $mk2('codefeed') + ['emailCode' => $bad], $H); }
  $r = call('POST', '/me/feeds', $mk2('codefeed') + ['emailCode' => $good], $H); ok(code($r) === 403, 'item 113: after 5 wrong tries even the right code is refused');
  $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = []; call('POST', '/me/feeds/email-code', ['email' => 'new@example.org'], $H); preg_match('/\b(\d{6})\b/', $GLOBALS['__mail'][0]['body'], $mm); $good = $mm[1];
  $GLOBALS['__mail'] = [];
  $r = call('POST', '/me/feeds', $mk2('codefeed') + ['emailCode' => $good], $H); ok(code($r) === 201, 'item 113: the right code saves the feed');
  $r2 = call('POST', '/me/feeds', $mk2('codefeed2') + ['emailCode' => $good], $H); ok(code($r2) === 403, 'item 113: a code works once');
  $cid = (int) data($r)['id']; $row = $wpdb->get_row("SELECT owner_email, key_kind FROM wp_pfg_feeds WHERE id = $cid", ARRAY_A);
  ok($row['owner_email'] === 'new@example.org' && $row['key_kind'] === 'signer', 'item 112: the contact email and the kind of key are recorded on the feed');
  $wpdb->query("UPDATE wp_pfg_accounts SET kind = 'browser' WHERE id = 1"); $wpdb->query("UPDATE wp_pfg_feeds SET owner_email = '', key_kind = '' WHERE id = $cid");
  ok($wpdb->get_row("SELECT owner_email FROM wp_pfg_feeds WHERE id = $cid", ARRAY_A)['owner_email'] === '', 'item 112: an old feed has nothing recorded until it is saved again');
  $GLOBALS['__mail'] = []; $r = call('PUT', "/me/feeds/$cid", ['feed' => $nopay(['ownerEmail' => 'new@example.org'])], $H);
  $row = $wpdb->get_row("SELECT owner_email, key_kind FROM wp_pfg_feeds WHERE id = $cid", ARRAY_A);
  ok(code($r) === 200 && $row['owner_email'] === 'new@example.org' && $row['key_kind'] === 'browser', 'item 112: saving again fills it in (here an in-browser key)');
  // contact email changed: both addresses are told, once each, with both addresses listed
  $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__mail'] = [];
  $r = call('PUT', "/me/feeds/$cid", ['feed' => $nopay(['ownerEmail' => 'changed@example.org'])], $H);
  ok(code($r) === 403 && count($GLOBALS['__mail']) === 0 && $wpdb->get_row("SELECT owner_email FROM wp_pfg_feeds WHERE id = $cid", ARRAY_A)['owner_email'] === 'new@example.org', 'item 115: changing the contact email without a code is refused and nothing changes');
  call('POST', '/me/feeds/email-code', ['email' => 'changed@example.org'], $H); preg_match('/\b(\d{6})\b/', $GLOBALS['__mail'][0]['body'], $mm); $good = $mm[1]; $GLOBALS['__mail'] = [];
  $r = call('PUT', "/me/feeds/$cid", ['feed' => $nopay(['ownerEmail' => 'changed@example.org']), 'emailCode' => $good], $H); $ms = $GLOBALS['__mail'];
  $tos = array_map(fn($x) => $x['to'], $ms); sort($tos);
  ok(code($r) === 200 && $tos === ['changed@example.org', 'new@example.org'] && strpos($ms[0]['subject'], 'was changed') !== false && strpos($ms[0]['body'], 'Old address: new@example.org') !== false && strpos($ms[0]['body'], 'New address: changed@example.org') !== false && strpos($ms[1]['body'], 'Old address: new@example.org') !== false, 'item 114: changing the contact email tells the old and the new address, listing both (and no separate "updated" email)');
  $GLOBALS['__mail'] = []; $r = call('PUT', "/me/feeds/$cid", ['feed' => $nopay(['ownerEmail' => 'changed@example.org', 'description' => 'Same address, new text.'])], $H);
  ok(code($r) === 200 && count($GLOBALS['__mail']) === 1 && $GLOBALS['__mail'][0]['to'] === 'changed@example.org' && strpos($GLOBALS['__mail'][0]['subject'], 'was changed') === false, 'item 114: a save that keeps the address sends the usual update email only');
  PFG_Verify::$required = false; $wpdb->query("UPDATE wp_pfg_accounts SET kind = 'signer' WHERE id = 1");
}
// ---- security fixes (TODO 117-120)
{
  $wpdb->query('DELETE FROM wp_pfg_feeds'); $wpdb->query('DELETE FROM wp_pfg_limits'); $GLOBALS['__tr'] = [];
  $wpdb->query('DELETE FROM wp_pfg_sessions');
  $n = nonce(); call('POST', '/auth/login', ['event' => sign($skA, "$B/auth/login", 'POST', $n)]); $tk = bin2hex(random_bytes(32));
  $wpdb->query("UPDATE wp_pfg_sessions SET token_hash = '" . hash('sha256', $tk) . "' WHERE account_id = 1"); $_COOKIE['pfg_session'] = $tk; PFG_Auth::$session = null; $H = ['X-PFG-CSRF' => data(call('GET', '/me'))['csrf']];
  PFG_Verify::$required = false;
  $r = call('POST', '/me/feeds', ['slug' => 'secfix', 'feed' => feed()], $H); $sid = (int) data($r)['id'];
  PFG_Verify::$required = true;
  // contact address: nothing that cannot be verified is accepted
  foreach (['x@a,b.example', 'x;y@a.example', str_repeat('a', 60) . '@' . str_repeat('b', 60) . '.' . str_repeat('c', 61) . '.example', 'a@b_c.example', 'a@-b.example', 'a@b..example'] as $em) {
    $GLOBALS['__mail'] = []; $r = call('PUT', "/me/feeds/$sid", ['feed' => feed(['ownerEmail' => $em])], $H);
    ok(code($r) === 422 && !$GLOBALS['__mail'], 'TODO 117: contact address refused: ' . substr($em, 0, 30));
  }
  $wpdb->query("UPDATE wp_pfg_feeds SET data = replace(data, 'acme@example.com', 'x@a,b.example') WHERE id = $sid"); // saved by an earlier version
  $r = call('PUT', "/me/feeds/$sid", ['feed' => feed()], $H); ok(code($r) === 403, 'TODO 117: replacing a bad stored address still needs a code');
  $GLOBALS['__mail'] = []; call('POST', '/me/feeds/email-code', ['email' => 'acme@example.com'], $H); preg_match('/\b(\d{6})\b/', $GLOBALS['__mail'][0]['body'], $mm); $GLOBALS['__mail'] = [];
  $r = call('PUT', "/me/feeds/$sid", ['feed' => feed(), 'emailCode' => $mm[1]], $H);
  ok(code($r) === 200 && array_column($GLOBALS['__mail'], 'to') === ['acme@example.com'], 'TODO 117: the bad old address is never written to');
  // funding link: a fresh signature, and the admin is told
  delete_option('pfg_payment_notices'); $wpdb->query('DELETE FROM wp_pfg_limits');
  $nf = feed(['funding' => ['url' => 'https://acme.example/support', 'text' => 'Support']]); $u = "$B/me/feeds/$sid";
  $r = call('PUT', "/me/feeds/$sid", ['feed' => $nf], $H); ok(code($r) === 428, 'TODO 119: adding a funding link needs a fresh signature');
  $b = json_encode(['feed' => $nf]);
  $r = call('PUT', "/me/feeds/$sid", $b, $H + ['X-PFG-Auth' => base64_encode(json_encode(sign($skA, $u, 'PUT', nonce(), $b)))]);
  ok(code($r) === 200 && count(PFG_Notify::pending_notices()) === 1, 'TODO 119: with the signature it is saved and the admin notice records it');
  ok(code(call('PUT', "/me/feeds/$sid", ['feed' => $nf], $H)) === 200, 'TODO 119: an unchanged funding link saves without signing again');
  $t = $nf; $t['funding']['text'] = 'Pay here'; ok(code(call('PUT', "/me/feeds/$sid", ['feed' => $t], $H)) === 428, 'TODO 119: changing only its text needs a signature');
  ok(code(call('PUT', "/me/feeds/$sid", ['feed' => feed()], $H)) === 428, 'TODO 119: removing it needs a signature');
  // verification codes: limits per address of the sender and for the whole site
  $acc = 5000; $send = function ($ip) use (&$acc) { $_SERVER['REMOTE_ADDR'] = $ip; $acc++; return PFG_Verify::send($acc, "p$acc@example.org") === true; };
  $count = function ($k, $ip) use ($send) { $n = 0; for ($i = 0; $i < $k; $i++) if ($send(is_callable($ip) ? $ip($i) : $ip)) $n++; return $n; };
  $reset = function () use ($wpdb) { $wpdb->query('DELETE FROM wp_pfg_limits'); };
  $reset(); ok($count(30, '198.51.100.7') === PFG_Verify::PER_IP_HOUR, 'TODO 120: one IP address is limited however many accounts it uses');
  $wpdb->query("DELETE FROM wp_pfg_limits WHERE expires < " . (time() + 7200)); ok($count(30, '198.51.100.7') === PFG_Verify::PER_IP_DAY - PFG_Verify::PER_IP_HOUR, 'TODO 120: and has a daily limit');
  $reset(); ok($count(30, fn($i) => '2001:db8:1:2::' . dechex($i + 1)) === PFG_Verify::PER_IP_HOUR, 'TODO 120: IPv6 addresses in one /64 share a limit');
  ok(PFG_Auth::ip_bucket('::ffff:198.51.100.7') === '198.51.100.7' && PFG_Auth::ip_bucket('2001:db8:1:2::9') !== PFG_Auth::ip_bucket('2001:db8:1:3::9'), 'TODO 120: mapped IPv4 stays per address; other /64s are separate');
  $reset(); ok($count(150, fn($i) => "203.0.$i.1") === PFG_Verify::SITE_DAY, 'TODO 120: the whole site has a daily limit');
  unset($_SERVER['REMOTE_ADDR']); $reset(); PFG_Verify::$required = false;
}
echo $fails ? "\n$fails FAILURES\n" : "\nintegration tests passed\n"; exit($fails ? 1 : 0);
