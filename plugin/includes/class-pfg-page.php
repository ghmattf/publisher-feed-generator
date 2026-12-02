<?php
/**
 * The public page of a hosted feed (TODO 97): a shareable web page that presents a publisher feed's details.
 *
 * Address: {site}/pfg/{slug}/ (or {site}/?pfg={slug} when the site uses plain permalinks). A complete page of its own (not
 * the theme), so it looks the same everywhere, works on a phone and a computer, and carries link-preview tags.
 * Shows only what the feed itself publishes; never the contact email or the account key.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Page {

	const QUERY_VAR = 'pfg';
	const REWRITE   = 'pfg_rewrite_version';

	public static function init() {
		add_filter( 'query_vars', array( __CLASS__, 'query_vars' ) );
		add_action( 'init', array( __CLASS__, 'add_rewrite' ) );
		add_action( 'template_redirect', array( __CLASS__, 'maybe_serve' ), 1 );
	}

	public static function query_vars( $vars ) {
		$vars[] = self::QUERY_VAR;
		return $vars;
	}

	/** Register the pretty address; flush the rewrite rules once per plugin version. */
	public static function add_rewrite() {
		add_rewrite_rule( '^pfg/([a-z0-9][a-z0-9_-]{2,39})/?$', 'index.php?' . self::QUERY_VAR . '=$matches[1]', 'top' );
		if ( get_option( self::REWRITE ) !== PFG_VERSION ) {
			flush_rewrite_rules( false );
			update_option( self::REWRITE, PFG_VERSION );
		}
	}

	/** The public address of a feed's page. */
	public static function url( $slug ) {
		if ( get_option( 'permalink_structure' ) ) {
			return trailingslashit( home_url( '/pfg/' . rawurlencode( $slug ) ) );
		}
		return home_url( '/?' . self::QUERY_VAR . '=' . rawurlencode( $slug ) );
	}

	public static function maybe_serve() {
		$slug = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $slug ) {
			return;
		}
		$r = self::render( $slug );
		status_header( $r['code'] );
		header( 'Content-Type: text/html; charset=utf-8' );
		header( 200 === $r['code'] ? 'Cache-Control: public, max-age=300' : 'Cache-Control: no-store' );
		header( 'Referrer-Policy: strict-origin-when-cross-origin' );
		echo $r['html']; // phpcs:ignore WordPress.Security.EscapeOutput -- escaped when built.
		exit;
	}

	/* ------------------------------------------------------------------ */

	private static function https( $u ) {
		return is_string( $u ) && preg_match( '#^https://[^\s<>"\']+$#i', $u ) && strlen( $u ) <= 2000;
	}

	private static function pretty_role( $r ) {
		return ucfirst( trim( preg_replace( '/[-_]+/', ' ', (string) $r ) ) );
	}

	private static function get_by_slug( $slug ) {
		global $wpdb;
		if ( ! preg_match( '/^[a-z0-9][a-z0-9_-]{2,39}$/', $slug ) ) {
			return null;
		}
		$t = PFG_Installer::table( 'feeds' );
		return $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t} WHERE slug = %s", $slug ), ARRAY_A ); // phpcs:ignore
	}

	/** @return array{code:int,html:string} */
	public static function render( $slug ) {
		$feed = self::get_by_slug( (string) $slug );
		if ( ! $feed || ! in_array( $feed['status'], array( 'published' ), true ) ) {
			return array( 'code' => 404, 'html' => self::not_found() );
		}
		$m = PFG_Storage::decode_model( $feed );
		if ( ! is_array( $m ) ) {
			return array( 'code' => 404, 'html' => self::not_found() );
		}
		return array( 'code' => 200, 'html' => self::page( $feed, $m ) );
	}

	private static function shell( $title, $head, $body ) {
		$site = get_bloginfo( 'name' );
		ob_start();
		?>
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title><?php echo esc_html( $title ); ?></title>
<?php echo $head; // phpcs:ignore ?>
<style><?php echo self::css(); // phpcs:ignore ?></style>
</head>
<body>
<?php echo $body; // phpcs:ignore ?>
<footer class="foot"><a href="<?php echo esc_url( home_url( '/' ) ); ?>"><?php echo esc_html( $site ); ?></a> · Publisher feeds for music</footer>
<script><?php echo self::js(); // phpcs:ignore ?></script>
</body>
</html>
		<?php
		return ob_get_clean();
	}

	private static function not_found() {
		$body = '<main class="wrap narrow"><div class="empty"><h1>Feed not found</h1><p>This publisher feed is not available. The address may be wrong, or the feed may have been removed.</p><p><a class="btn" href="' . esc_url( home_url( '/' ) ) . '">Go to ' . esc_html( get_bloginfo( 'name' ) ) . '</a></p></div></main>';
		return self::shell( 'Feed not found', '<meta name="robots" content="noindex">', $body );
	}

	private static function page( $feed, $m ) {
		$slug   = $feed['slug'];
		$title  = isset( $m['title'] ) && '' !== $m['title'] ? (string) $m['title'] : $slug;
		$desc   = isset( $m['description'] ) ? trim( (string) $m['description'] ) : '';
		$author = isset( $m['author'] ) ? trim( (string) $m['author'] ) : '';
		$image  = isset( $m['image'] ) && self::https( $m['image'] ) ? $m['image'] : '';
		$site   = isset( $m['link'] ) && self::https( $m['link'] ) ? $m['link'] : '';
		$page   = self::url( $slug );
		$xml    = PFG_Storage::feed_url( $slug );
		$moved  = ! empty( $m['newFeedUrl'] ) && ! empty( $feed['moved_at'] ) && self::https( $m['newFeedUrl'] ) ? $m['newFeedUrl'] : '';
		$fund   = isset( $m['funding'] ) && is_array( $m['funding'] ) && ! empty( $m['funding']['url'] ) && self::https( $m['funding']['url'] ) ? $m['funding'] : null;

		$releases = array();
		foreach ( isset( $m['releases'] ) && is_array( $m['releases'] ) ? $m['releases'] : array() as $r ) {
			if ( is_array( $r ) && ! empty( $r['feedGuid'] ) ) {
				$releases[] = $r;
			}
		}
		$people = array();
		foreach ( isset( $m['persons'] ) && is_array( $m['persons'] ) ? $m['persons'] : array() as $p ) {
			if ( is_array( $p ) && ! empty( $p['name'] ) ) {
				$people[] = $p;
			}
		}

		$short = '' !== $desc ? $desc : $title . ' — a publisher feed' . ( $releases ? ' with ' . count( $releases ) . ( 1 === count( $releases ) ? ' release.' : ' releases.' ) : '.' );
		if ( function_exists( 'mb_strimwidth' ) ) {
			$short = mb_strimwidth( preg_replace( '/\s+/', ' ', $short ), 0, 200, '…', 'UTF-8' );
		}
		$head  = '<link rel="canonical" href="' . esc_url( $page ) . '">';
		$head .= '<meta name="description" content="' . esc_attr( $short ) . '">';
		$head .= '<meta property="og:type" content="website"><meta property="og:site_name" content="' . esc_attr( get_bloginfo( 'name' ) ) . '">';
		$head .= '<meta property="og:title" content="' . esc_attr( $title ) . '"><meta property="og:description" content="' . esc_attr( $short ) . '"><meta property="og:url" content="' . esc_url( $page ) . '">';
		$head .= '<meta name="twitter:card" content="' . ( $image ? 'summary_large_image' : 'summary' ) . '"><meta name="twitter:title" content="' . esc_attr( $title ) . '"><meta name="twitter:description" content="' . esc_attr( $short ) . '">';
		if ( $image ) {
			$head .= '<meta property="og:image" content="' . esc_url( $image ) . '"><meta name="twitter:image" content="' . esc_url( $image ) . '">';
			$head .= '<link rel="preload" as="image" href="' . esc_url( $image ) . '">';
		}

		$b = '<header class="hero">';
		if ( $image ) {
			$b .= '<div class="hero-bg" style="background-image:url(\'' . esc_url( $image ) . '\')"></div>';
		}
		$b .= '<div class="wrap hero-in">';
		$b .= $image ? '<img class="cover" src="' . esc_url( $image ) . '" alt="Profile picture of ' . esc_attr( $title ) . '" width="176" height="176">' : '<div class="cover ph" aria-hidden="true">' . esc_html( self::initial( $title ) ) . '</div>';
		$b .= '<div class="hero-text"><p class="kicker">Publisher feed</p><h1>' . esc_html( $title ) . '</h1>';
		if ( '' !== $author && $author !== $title ) {
			$b .= '<p class="by">' . esc_html( $author ) . '</p>';
		}
		$b .= '<div class="actions">';
		$b .= '<button class="btn primary" type="button" data-copy="' . esc_attr( $page ) . '">Copy link</button>';
		$b .= '<button class="btn" type="button" data-share hidden data-title="' . esc_attr( $title ) . '" data-url="' . esc_attr( $page ) . '">Share</button>';
		if ( $site ) {
			$b .= '<a class="btn" href="' . esc_url( $site ) . '" rel="noopener" target="_blank">Website</a>';
		}
		if ( $fund ) {
			$b .= '<a class="btn" href="' . esc_url( $fund['url'] ) . '" rel="noopener" target="_blank">' . esc_html( ! empty( $fund['text'] ) ? $fund['text'] : 'Support' ) . '</a>';
		}
		$b .= '</div></div></div></header><main class="wrap">';

		if ( $moved ) {
			$b .= '<div class="notice"><strong>This feed has moved.</strong> Its new address is <a href="' . esc_url( $moved ) . '" rel="noopener">' . esc_html( $moved ) . '</a>.</div>';
		}
		if ( '' !== $desc ) {
			$b .= '<section class="card about"><h2>About</h2>';
			foreach ( preg_split( '/\n{2,}/', str_replace( "\r", '', $desc ) ) as $para ) {
				$b .= '<p>' . nl2br( esc_html( trim( $para ) ) ) . '</p>';
			}
			$b .= '</section>';
		}
		if ( $releases ) {
			$b .= '<section><h2>Releases <span class="count">' . count( $releases ) . '</span></h2><ul class="grid">';
			foreach ( $releases as $r ) {
				$rt   = ! empty( $r['title'] ) ? (string) $r['title'] : 'Untitled release';
				$img  = ! empty( $r['feedImg'] ) && self::https( $r['feedImg'] ) ? $r['feedImg'] : '';
				$b   .= '<li class="rel">';
				$b   .= $img ? '<img class="art" loading="lazy" src="' . esc_url( $img ) . '" alt="Cover art for ' . esc_attr( $rt ) . '" width="300" height="300">' : '<div class="art ph" aria-hidden="true">' . esc_html( self::initial( $rt ) ) . '</div>';
				$b   .= '<div class="rt">' . esc_html( $rt ) . '</div>';
				if ( ! empty( $r['rel'] ) && is_array( $r['rel'] ) ) {
					$b .= '<div class="chips">';
					foreach ( $r['rel'] as $role ) {
						$b .= '<span class="chip">' . esc_html( self::pretty_role( $role ) ) . '</span>';
					}
					$b .= '</div>';
				}
				$b .= '</li>';
			}
			$b .= '</ul></section>';
		}
		if ( $people ) {
			$b .= '<section class="card"><h2>People</h2><ul class="people">';
			foreach ( $people as $p ) {
				$name = esc_html( $p['name'] );
				if ( ! empty( $p['href'] ) && self::https( $p['href'] ) ) {
					$name = '<a href="' . esc_url( $p['href'] ) . '" rel="noopener" target="_blank">' . $name . '</a>';
				}
				$b .= '<li>' . $name . ( ! empty( $p['role'] ) ? ' <span class="muted">· ' . esc_html( $p['role'] ) . '</span>' : '' ) . '</li>';
			}
			$b .= '</ul></section>';
		}
		$b .= '<section class="card feedbox"><h2>Feed address</h2><p class="muted">Add this to a podcast or music app, or give it to anyone who needs to link to this publisher.</p>';
		$b .= '<div class="addr"><code>' . esc_html( $xml ) . '</code></div><div class="actions"><button class="btn" type="button" data-copy="' . esc_attr( $xml ) . '">Copy feed address</button><a class="btn" href="' . esc_url( $xml ) . '" rel="noopener">Open feed</a></div>';
		if ( ! empty( $feed['guid'] ) ) {
			$b .= '<p class="muted small">Feed GUID: <code>' . esc_html( $feed['guid'] ) . '</code></p>';
		}
		$b .= '</section></main>';
		return self::shell( $title, $head, $b );
	}

	private static function initial( $s ) {
		$s = trim( (string) $s );
		return function_exists( 'mb_substr' ) ? mb_strtoupper( mb_substr( $s, 0, 1, 'UTF-8' ), 'UTF-8' ) : strtoupper( substr( $s, 0, 1 ) );
	}

	private static function js() {
		return <<<'JS'
(function(){var d=document;
function flash(b,t){var o=b.textContent;b.textContent=t;setTimeout(function(){b.textContent=o;},1600);}
function copy(t,b){function fb(){var a=d.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';d.body.appendChild(a);a.select();try{d.execCommand('copy');}catch(e){}d.body.removeChild(a);flash(b,'Copied');}
if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(function(){flash(b,'Copied');},fb);}else{fb();}}
[].forEach.call(d.querySelectorAll('[data-copy]'),function(b){b.addEventListener('click',function(){copy(b.getAttribute('data-copy'),b);});});
var s=d.querySelector('[data-share]');
if(s&&navigator.share){s.hidden=false;s.addEventListener('click',function(){navigator.share({title:s.getAttribute('data-title'),url:s.getAttribute('data-url')}).catch(function(){});});}
})();
JS;
	}

	private static function css() {
		return <<<'CSS'
:root{--bg:#f6f5fb;--fg:#17151f;--muted:#6a6578;--card:#fff;--line:#e5e2ef;--accent:#6d4aff;--accent-fg:#fff;--chip:#efeaff;--chipfg:#4a2fd1;--shadow:0 10px 30px rgba(40,20,90,.12);--ok:#0b7a43}
@media (prefers-color-scheme:dark){:root{--bg:#0f0e15;--fg:#f2f0fa;--muted:#a29cb6;--card:#191724;--line:#2b2840;--accent:#8b6fff;--accent-fg:#0f0e15;--chip:#2a2450;--chipfg:#cfc4ff;--shadow:0 10px 30px rgba(0,0,0,.5)}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding-bottom:env(safe-area-inset-bottom)}
a{color:var(--accent)}h1,h2,p{margin:0}
.wrap{max-width:960px;margin:0 auto;padding:0 20px}.narrow{max-width:560px}
.hero{position:relative;overflow:hidden;padding:44px 0 36px;background:linear-gradient(135deg,#3b2a8f,#8b3fd1 60%,#d14f8f);color:#fff}
.hero-bg{position:absolute;inset:-40px;background-size:cover;background-position:center;filter:blur(38px) saturate(1.3);opacity:.55;transform:scale(1.1)}
.hero::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(15,10,40,.15),rgba(15,10,40,.55))}
.hero-in{position:relative;z-index:1;display:flex;gap:28px;align-items:center}
.cover{width:176px;height:176px;border-radius:22px;object-fit:cover;box-shadow:0 14px 40px rgba(0,0,0,.45);flex:none;background:#2a2150}
.ph{display:flex;align-items:center;justify-content:center;font-weight:700;color:#fff;background:linear-gradient(135deg,#5b3fd1,#c24f9a)}
.cover.ph{font-size:72px}
.kicker{font-size:.78rem;letter-spacing:.12em;text-transform:uppercase;opacity:.85;margin-bottom:6px}
h1{font-size:clamp(1.7rem,5.4vw,2.7rem);line-height:1.1;font-weight:800;overflow-wrap:anywhere}
.by{margin-top:6px;font-size:1.1rem;opacity:.92}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
.btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.14);color:#fff;font-family:inherit;font-size:.95rem;font-weight:600;line-height:1;text-decoration:none;cursor:pointer;backdrop-filter:blur(6px)}
.btn:hover{background:rgba(255,255,255,.24)}.btn:focus-visible{outline:3px solid #fff;outline-offset:2px}
.btn.primary{background:#fff;color:#3b2a8f;border-color:#fff}.btn[hidden]{display:none}
main.wrap{padding-top:28px;padding-bottom:20px;display:grid;gap:22px}
h2{font-size:1.15rem;margin-bottom:12px}.count{font-weight:600;font-size:.85rem;color:var(--muted);margin-left:6px}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 22px;box-shadow:var(--shadow)}
.about p+p{margin-top:12px}.muted{color:var(--muted)}.small{font-size:.85rem;margin-top:12px;overflow-wrap:anywhere}
.notice{background:var(--chip);color:var(--chipfg);border-radius:14px;padding:14px 18px;overflow-wrap:anywhere}
.grid{list-style:none;margin:0;padding:0;display:grid;gap:18px;grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
.rel{min-width:0}.art{display:block;width:100%;height:auto;aspect-ratio:1/1;object-fit:cover;border-radius:14px;background:var(--line);box-shadow:var(--shadow)}
.art.ph{font-size:3rem}.rt{margin-top:10px;font-weight:650;line-height:1.25;overflow-wrap:anywhere}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.chip{background:var(--chip);color:var(--chipfg);border-radius:999px;padding:3px 10px;font-size:.78rem;font-weight:600}
.people{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.feedbox .btn{background:var(--chip);color:var(--chipfg);border-color:transparent}.feedbox .btn:hover{filter:brightness(.97)}
.addr{margin:12px 0 0;padding:12px 14px;background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow-x:auto}
code{font:.85rem/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.empty{text-align:center;padding:90px 0}.empty h1{font-size:1.8rem;margin-bottom:12px}.empty p{margin-bottom:14px;color:var(--muted)}.empty .btn{background:var(--accent);color:var(--accent-fg);border:0}
.foot{text-align:center;color:var(--muted);font-size:.85rem;padding:18px 20px 34px}.foot a{color:inherit}
@media (max-width:640px){.hero{padding:30px 0 28px}.hero-in{flex-direction:column;text-align:center;gap:20px}.cover{width:min(60vw,220px);height:min(60vw,220px)}.cover.ph{font-size:80px}.actions{justify-content:center}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.card{padding:18px}.wrap{padding:0 16px}}
CSS;
	}
}
