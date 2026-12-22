<?php
/**
 * The public page of a hosted feed (TODO 97): a shareable web page that presents a publisher feed's details.
 *
 * Address: {site}/pubfeed/{slug}/ (or {site}/?pubfeed={slug} when the site uses plain permalinks). A complete page of its own (not
 * the theme), so it looks the same everywhere, works on a phone and a computer, and carries link-preview tags.
 * Shows only what the feed itself publishes; never the contact email or the account key.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Page {

	const QUERY_VAR = 'pubfeed';
	const REWRITE   = 'pfg_rewrite_version';
	const REWRITE_REV = 2; // bump when the address rules change, so they are flushed once.
	const MAX_CHECK = 30;  // release feeds read for the confirmation badges.
	const CHECK_FETCHES = 4;   // feeds read by one request; the page asks again for the rest.
	const CHECK_TIMEOUT = 4;   // seconds for one feed.
	const CHECK_SECONDS = 4;   // no new feed is started after this long.
	const FAIL_WINDOW   = 600; // a feed that failed is not tried again for this long.
	const LOCK_SECONDS  = 10;  // a lock left by a dead request ends after this long.
	const TTL_CHECK = HOUR_IN_SECONDS;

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
		add_rewrite_rule( '^pubfeed/([a-z0-9][a-z0-9_-]{2,39})/?$', 'index.php?' . self::QUERY_VAR . '=$matches[1]', 'top' );
		if ( get_option( self::REWRITE ) !== PFG_VERSION . '+' . self::REWRITE_REV ) {
			flush_rewrite_rules( false );
			update_option( self::REWRITE, PFG_VERSION . '+' . self::REWRITE_REV );
		}
	}

	/** The public address of a feed's page. */
	public static function url( $slug ) {
		if ( get_option( 'permalink_structure' ) ) {
			return trailingslashit( home_url( '/pubfeed/' . rawurlencode( $slug ) ) );
		}
		return home_url( '/?' . self::QUERY_VAR . '=' . rawurlencode( $slug ) );
	}

	public static function maybe_serve() {
		$slug = (string) get_query_var( self::QUERY_VAR );
		if ( '' === $slug ) {
			return;
		}
		$release = isset( $_GET['release'] ) && is_string( $_GET['release'] ) ? wp_unslash( $_GET['release'] ) : null; // phpcs:ignore WordPress.Security -- only compared with saved GUIDs.
		$r       = self::render( $slug, $release );
		status_header( $r['code'] );
		header( 'Content-Type: text/html; charset=utf-8' );
		header( 200 === $r['code'] ? 'Cache-Control: public, max-age=300' : 'Cache-Control: no-store' );
		header( 'Referrer-Policy: strict-origin-when-cross-origin' );
		header( 'X-Content-Type-Options: nosniff' );
		header( 'X-Frame-Options: SAMEORIGIN' );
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


	/* ------------------------------------------------------------------ */
	/* Which releases link back to this feed (and who the artist is)       */
	/* ------------------------------------------------------------------ */

	private static function line( $s ) {
		return trim( preg_replace( '/[ \t\r\n]+/', ' ', preg_replace( '/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', (string) $s ) ) );
	}

	private static function rel_tokens( $s ) {
		return array_values( array_filter( explode( ' ', strtolower( self::line( $s ) ) ), 'strlen' ) );
	}

	private static function is_podcast_ns( $ns ) {
		return 'https://podcastindex.org/namespace/1.0' === $ns || 'https://github.com/Podcastindex-org/podcast-namespace/blob/main/docs/1.0.md' === $ns;
	}

	private static function channel_of( $xml ) {
		if ( ! is_string( $xml ) || '' === trim( $xml ) || strlen( $xml ) > 2000000 || preg_match( '/<!DOCTYPE|<!ENTITY/i', $xml ) ) {
			return null;
		}
		$prev = libxml_use_internal_errors( true );
		$doc  = new DOMDocument();
		$ok   = $doc->loadXML( preg_replace( '/^\xEF\xBB\xBF/', '', $xml ), LIBXML_NONET );
		libxml_clear_errors();
		libxml_use_internal_errors( $prev );
		if ( ! $ok || ! $doc->documentElement || 'rss' !== $doc->documentElement->localName ) {
			return null;
		}
		foreach ( $doc->documentElement->childNodes as $n ) {
			if ( XML_ELEMENT_NODE === $n->nodeType && 'channel' === $n->localName ) {
				return $n;
			}
		}
		return null;
	}

	/**
	 * Mirror of PFGCore.inspectReleaseFeed (JS) for what the public page needs: does the release feed link back to ours,
	 * with the same roles, and who is the artist? status: confirmed | rel-mismatch | missing | unknown.
	 *
	 * @return array{status:string,artist:string,artistUrl:string,roles:string[]} roles: those the release feed gives us.
	 */
	public static function inspect_release( $xml, $own_guid, $our_rel, $own_title ) {
		$out = array( 'status' => 'unknown', 'artist' => '', 'artistUrl' => '', 'roles' => array() );
		$ch  = self::channel_of( $xml );
		if ( ! $ch ) {
			return $out;
		}
		$back   = array();
		$people = array();
		foreach ( $ch->childNodes as $el ) {
			if ( XML_ELEMENT_NODE !== $el->nodeType ) {
				continue;
			}
			$ns = (string) $el->namespaceURI;
			if ( self::is_podcast_ns( $ns ) && 'publisher' === $el->localName ) {
				foreach ( $el->childNodes as $c ) {
					if ( XML_ELEMENT_NODE === $c->nodeType && 'remoteItem' === $c->localName ) {
						$back[] = $c;
					}
				}
			} elseif ( self::is_podcast_ns( $ns ) && 'person' === $el->localName && '' !== self::line( $el->textContent ) ) {
				$people[] = array( 'name' => self::line( $el->textContent ), 'role' => strtolower( self::line( $el->getAttribute( 'role' ) ) ) );
			}
		}
		$link = null;
		foreach ( $back as $c ) {
			if ( in_array( 'artist', self::rel_tokens( $c->getAttribute( 'rel' ) ), true ) ) {
				$link = $c;
				break;
			}
		}
		$link = $link ? $link : ( $back ? $back[0] : null );
		if ( $link ) {
			if ( strtolower( self::line( $link->getAttribute( 'feedGuid' ) ) ) === strtolower( $own_guid ) ) {
				$out['artist'] = self::line( $own_title );
			} elseif ( '' !== self::line( $link->getAttribute( 'title' ) ) ) {
				$out['artist'] = self::line( $link->getAttribute( 'title' ) );
			} elseif ( self::https( self::line( $link->getAttribute( 'feedUrl' ) ) ) ) {
				$out['artistUrl'] = self::line( $link->getAttribute( 'feedUrl' ) );
			}
		}
		if ( '' === $out['artist'] && '' === $out['artistUrl'] && $people ) {
			$pick = null;
			foreach ( $people as $p ) {
				if ( 'artist' === $p['role'] ) { $pick = $p; break; }
			}
			if ( ! $pick ) {
				foreach ( $people as $p ) {
					if ( '' === $p['role'] ) { $pick = $p; break; }
				}
			}
			$out['artist'] = ( $pick ? $pick : $people[0] )['name'];
		}
		$mine = null;
		foreach ( $back as $c ) {
			if ( strtolower( self::line( $c->getAttribute( 'feedGuid' ) ) ) === strtolower( $own_guid ) ) {
				$mine = $c;
				break;
			}
		}
		if ( ! $mine ) {
			$out['status'] = 'missing';
			return $out;
		}
		$theirs = self::rel_tokens( $mine->getAttribute( 'rel' ) );
		$out['roles'] = $theirs;
		$ours   = array_values( (array) $our_rel );
		sort( $theirs );
		sort( $ours );
		$a = implode( ' ', $ours );
		$b = implode( ' ', $theirs );
		$out['status'] = ( '' !== $a && '' !== $b && $a === $b ) ? 'confirmed' : 'rel-mismatch';
		return $out;
	}

	/**
	 * Mirror of PFGCore.inspectPersonCredit (JS): does the release feed credit this person feed? A podcast:person (on the
	 * album or a track) with our feedGuid or feedUrl is confirmed; the same name without our link is name-only.
	 *
	 * @return array{status:string,artist:string,artistUrl:string}
	 */
	public static function inspect_person_credit( $xml, $own_guid, $own_url, $own_name ) {
		$out = self::inspect_release( $xml, '', array(), '' );
		$ch  = self::channel_of( $xml );
		if ( ! $ch || 'unknown' === $out['status'] && '' === $out['artist'] && '' === $out['artistUrl'] && ! $ch ) {
			return array( 'status' => 'unknown', 'artist' => '', 'artistUrl' => '', 'roles' => array() );
		}
		$els = array();
		foreach ( $ch->childNodes as $el ) {
			if ( XML_ELEMENT_NODE !== $el->nodeType ) {
				continue;
			}
			if ( self::is_podcast_ns( (string) $el->namespaceURI ) && 'person' === $el->localName ) {
				$els[] = $el;
			} elseif ( '' === (string) $el->namespaceURI && 'item' === $el->localName ) {
				foreach ( $el->childNodes as $c ) {
					if ( XML_ELEMENT_NODE === $c->nodeType && self::is_podcast_ns( (string) $c->namespaceURI ) && 'person' === $c->localName ) {
						$els[] = $c;
					}
				}
			}
		}
		$g      = strtolower( (string) $own_guid );
		$u      = strtolower( (string) $own_url );
		$n      = strtolower( trim( (string) $own_name ) );
		$status = 'missing';
		$roles  = array();
		foreach ( $els as $el ) {
			if ( ( '' !== $g && strtolower( self::line( $el->getAttribute( 'feedGuid' ) ) ) === $g ) || ( '' !== $u && strtolower( self::line( $el->getAttribute( 'feedUrl' ) ) ) === $u ) ) {
				$status  = 'confirmed';
				$roles[] = strtolower( self::line( $el->getAttribute( 'role' ) ) );
				continue;
			}
			if ( 'confirmed' !== $status && '' !== $n && strtolower( self::line( $el->textContent ) ) === $n ) {
				$status = 'name-only';
			}
		}
		$out['status'] = $status;
		$out['roles']  = array_values( array_unique( array_filter( $roles, 'strlen' ) ) );
		return $out;
	}

	private static function channel_title( $xml ) {
		$ch = self::channel_of( $xml );
		if ( $ch ) {
			foreach ( $ch->childNodes as $el ) {
				if ( XML_ELEMENT_NODE === $el->nodeType && '' === (string) $el->namespaceURI && 'title' === $el->localName ) {
					return self::line( $el->textContent );
				}
			}
		}
		return '';
	}

	private static function is_person( $m ) {
		return isset( $m['kind'] ) && 'person' === $m['kind'];
	}

	/** The releases with a usable GUID; only the one asked for when $only is given. */
	private static function releases_of( $m, $only = '' ) {
		$out = array();
		foreach ( isset( $m['releases'] ) && is_array( $m['releases'] ) ? $m['releases'] : array() as $r ) {
			if ( is_array( $r ) && ! empty( $r['feedGuid'] ) && preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', (string) $r['feedGuid'] ) && ( '' === $only || 0 === strcasecmp( $r['feedGuid'], $only ) ) ) {
				$out[] = $r;
			}
		}
		return $out;
	}

	private static function check_key( $feed, $m, $releases, $only = '' ) {
		$sig = array( strtolower( (string) $feed['guid'] ), isset( $m['title'] ) ? (string) $m['title'] : '', self::is_person( $m ), '' !== $only );
		foreach ( $releases as $r ) {
			$sig[] = array( strtolower( $r['feedGuid'] ), isset( $r['feedUrl'] ) ? $r['feedUrl'] : '', isset( $r['rel'] ) ? $r['rel'] : array() );
		}
		return 'pfg_pg2_' . md5( wp_json_encode( $sig ) );
	}

	/** The cached check of a feed's releases, or null when it has not been done (or has expired). */
	public static function cached_checks( $feed, $m, $only = '' ) {
		$rel = self::releases_of( $m, $only );
		$c   = $rel ? get_transient( self::check_key( $feed, $m, $rel, $only ) ) : array();
		return is_array( $c ) ? $c : null;
	}

	/** A lock on one feed's checking, kept as a row in the limits table (a duplicate key means someone is already working). */
	private static function take_lock( $slug ) {
		global $wpdb;
		$t   = PFG_Installer::table( 'limits' );
		$bk  = substr( hash( 'sha256', 'pagecheck|' . $slug ), 0, 32 );
		$now = time();
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$t} WHERE bk = %s AND expires <= %d", $bk, $now ) ); // phpcs:ignore
		$exp = $now + self::LOCK_SECONDS; // if a request dies, the lock ends by itself after this.
		if ( $wpdb->query( $wpdb->prepare( "INSERT INTO {$t} (bk, hits, expires) VALUES (%s, 1, %d)", $bk, $exp ) ) ) { // phpcs:ignore
			return array( $bk, $exp );
		}
		return null;
	}

	private static function drop_lock( $lock ) {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . PFG_Installer::table( 'limits' ) . ' WHERE bk = %s AND expires = %d', $lock[0], $lock[1] ) ); // phpcs:ignore
	}

	/**
	 * Read each release's feed and work out its badge and artist. Keyed by lower-case release GUID. A request reads at most
	 * CHECK_FETCHES feeds and carries on from the entries an earlier request finished, so the work is spread over several
	 * short requests; one feed is worked on by one request at a time. The finished set is cached for an hour when all
	 * are confirmed, otherwise five minutes, and a release feed that failed is not tried again for ten minutes.
	 *
	 * @return array array( map, pending ): the entries finished so far, and whether some are still unchecked.
	 */
	public static function compute_checks( $feed, $m, $only = '' ) {
		$rels = array_slice( self::releases_of( $m, $only ), 0, self::MAX_CHECK );
		$key  = self::check_key( $feed, $m, self::releases_of( $m, $only ), $only );
		$wkey = $key . '_w';
		$work = get_transient( $wkey );
		$work = is_array( $work ) ? $work : array();
		$lock = $rels ? self::take_lock( (string) $feed['slug'] ) : null;
		if ( $rels && ! $lock ) {
			return array( $work, true ); // someone else is checking this feed: answer with what is known.
		}
		$out     = $work;
		$any     = false;
		$fetches = 0;
		$end     = microtime( true ) + self::CHECK_SECONDS;
		$todo    = false;
		foreach ( $rels as $r ) {
			$g = strtolower( $r['feedGuid'] );
			if ( isset( $out[ $g ] ) ) {
				continue;
			}
			$res = array( 'status' => 'unknown', 'artist' => '', 'roles' => array() );
			$fk  = 'pfg_pf_' . md5( isset( $r['feedUrl'] ) ? (string) $r['feedUrl'] : '' );
			if ( empty( $r['feedUrl'] ) || get_transient( $fk ) ) {
				$out[ $g ] = $res; // nothing to read, or it failed a moment ago and is not tried again yet.
				continue;
			}
			if ( $fetches >= self::CHECK_FETCHES || microtime( true ) >= $end ) {
				$todo = true; // the next request carries on from here.
				continue;
			}
			$xml = PFG_Lookup::fetch_feed( $r['feedUrl'], self::CHECK_TIMEOUT );
			$fetches++;
			if ( is_wp_error( $xml ) ) {
				set_transient( $fk, 1, self::FAIL_WINDOW );
			} else {
				$i   = self::is_person( $m )
					? self::inspect_person_credit( $xml, (string) $feed['guid'], PFG_Storage::feed_url( $feed['slug'] ), isset( $m['title'] ) ? (string) $m['title'] : '' )
					: self::inspect_release( $xml, (string) $feed['guid'], isset( $r['rel'] ) ? $r['rel'] : array(), isset( $m['title'] ) ? (string) $m['title'] : '' );
				$art = $i['artist'];
				if ( '' === $art && '' !== $i['artistUrl'] && $fetches < self::CHECK_FETCHES && microtime( true ) < $end ) {
					$ax  = PFG_Lookup::fetch_feed( $i['artistUrl'], self::CHECK_TIMEOUT );
					$fetches++;
					$art = is_wp_error( $ax ) ? '' : self::channel_title( $ax );
				}
				$res = array( 'status' => $i['status'], 'artist' => $art, 'roles' => $i['roles'] );
			}
			$out[ $g ] = $res;
		}
		if ( $todo ) {
			set_transient( $wkey, $out, 300 );
			self::drop_lock( $lock );
			return array( $out, true );
		}
		// Every release is done. An hour only when every one is confirmed; otherwise five minutes, so a release owner's fix shows up soon.
		$all_ok = ! empty( $out );
		foreach ( $out as $o ) {
			if ( 'confirmed' !== $o['status'] ) {
				$all_ok = false;
			}
		}
		foreach ( '' !== $only ? $rels : array() as $r ) { // on the details page a role still missing also counts as not confirmed
			$key_of = self::is_person( $m ) ? 'roles' : 'rel';
			$theirs = isset( $out[ strtolower( $r['feedGuid'] ) ]['roles'] ) ? $out[ strtolower( $r['feedGuid'] ) ]['roles'] : array();
			if ( isset( $r[ $key_of ] ) && array_diff( array_map( 'strtolower', (array) $r[ $key_of ] ), $theirs ) ) {
				$all_ok = false;
			}
		}
		set_transient( $key, $out, $all_ok || ! $rels ? self::TTL_CHECK : 300 );
		delete_transient( $wkey );
		if ( $lock ) {
			self::drop_lock( $lock );
		}
		return array( $out, false );
	}

	public static function route_releases( WP_REST_Request $r ) {
		$rl = PFG_Auth::rate_limit( 'pagerel', 60, 300 );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$feed = self::get_by_slug( (string) $r['slug'] );
		$m    = $feed && 'published' === $feed['status'] ? PFG_Storage::decode_model( $feed ) : null;
		if ( ! is_array( $m ) ) {
			return new WP_Error( 'pfg_not_found', 'Feed not found.', array( 'status' => 404 ) );
		}
		$only = isset( $r['release'] ) ? (string) $r['release'] : ''; // the details page asks about its one release
		$c    = self::cached_checks( $feed, $m, $only );
		if ( null !== $c ) {
			return rest_ensure_response( array( 'releases' => $c, 'pending' => false ) );
		}
		$res = self::compute_checks( $feed, $m, $only ); // always HTTP 200, so the page keeps asking while "pending".
		return rest_ensure_response( array( 'releases' => (object) $res[0], 'pending' => (bool) $res[1] ) );
	}

	private static function badge( $status, $person = false ) {
		$map = $person ? array(
			'confirmed' => array( 'ok', 'Credit confirmed', 'This release credits this person and links to their feed.' ),
			'name-only' => array( 'warn', 'Partial', 'This release lists this name but does not link to their feed yet.' ),
			'missing'   => array( 'bad', 'Not confirmed', 'This release does not credit this person yet.' ),
		) : array(
			'confirmed'    => array( 'ok', '2-way confirmed', 'This release links back to this publisher feed, with the same roles.' ),
			'rel-mismatch' => array( 'warn', 'Partial', 'This release links back to this publisher feed, but the roles differ or are missing.' ),
			'missing'      => array( 'bad', 'Not confirmed', 'This release does not link back to this publisher feed yet.' ),
		);
		return isset( $map[ $status ] ) ? '<span class="badge ' . $map[ $status ][0] . '" title="' . esc_attr( $map[ $status ][2] ) . '">' . esc_html( $map[ $status ][1] ) . '</span>' : '';
	}

	/**
	 * The feed's page or, when a release GUID is given, the details its release owner needs.
	 *
	 * @return array{code:int,html:string}
	 */
	public static function render( $slug, $release = null ) {
		$feed = self::get_by_slug( (string) $slug );
		if ( ! $feed || ! in_array( $feed['status'], array( 'published' ), true ) ) {
			return array( 'code' => 404, 'html' => self::not_found() );
		}
		$m = PFG_Storage::decode_model( $feed );
		if ( ! is_array( $m ) ) {
			return array( 'code' => 404, 'html' => self::not_found() );
		}
		if ( null === $release ) {
			return array( 'code' => 200, 'html' => self::page( $feed, $m ) );
		}
		$html = self::details( $feed, $m, (string) $release );
		return null === $html ? array( 'code' => 404, 'html' => self::no_details( $slug ) ) : array( 'code' => 200, 'html' => $html );
	}

	private static function no_details( $slug ) {
		$body = '<main class="wrap narrow"><div class="empty"><h1>Details not available</h1><p>This release is no longer listed, or its roles have not been chosen. Ask the person who sent you the link for a new one.</p><p><a class="btn" href="' . esc_url( self::url( $slug ) ) . '">View their page</a></p></div></main>';
		return self::shell( 'Details not available', '<meta name="robots" content="noindex">', $body );
	}

	/** What a release owner needs to add to their feed for one release, or null when there is nothing to show. */
	private static function details( $feed, $m, $guid ) {
		$r = null;
		foreach ( self::releases_of( $m ) as $x ) {
			if ( 0 === strcasecmp( $x['feedGuid'], $guid ) ) {
				$r = $x;
				break;
			}
		}
		if ( ! $r ) {
			return null;
		}
		$is_person = self::is_person( $m );
		$key       = $is_person ? 'roles' : 'rel';
		$roles     = isset( $r[ $key ] ) && is_array( $r[ $key ] ) ? array_values( array_map( 'strval', $r[ $key ] ) ) : array();
		if ( $is_person && ! $roles ) {
			return null;
		}
		$slug  = $feed['slug'];
		$title = isset( $m['title'] ) && '' !== $m['title'] ? (string) $m['title'] : $slug;
		$image = isset( $m['image'] ) && self::https( $m['image'] ) ? $m['image'] : '';
		$moved = ! empty( $m['newFeedUrl'] ) && ! empty( $feed['moved_at'] ) && self::https( $m['newFeedUrl'] );
		$url   = $moved ? $m['newFeedUrl'] : PFG_Storage::feed_url( $slug );
		if ( $is_person ) {
			$group_of = array();
			foreach ( PFG_Settings::person_roles() as $row ) {
				$group_of[ $row['role'] ] = $row['group'];
			}
			$code = PFG_Xml::person_snippet(
				array( 'guid' => (string) $feed['guid'], 'feedUrl' => $url, 'title' => $title, 'link' => isset( $m['link'] ) ? $m['link'] : '', 'image' => $image ),
				$roles,
				$group_of
			);
		} else {
			$code = PFG_Xml::publisher_snippet( (string) $feed['guid'], $url, $title, $roles );
		}

		$rt      = ! empty( $r['title'] ) ? (string) $r['title'] : 'Untitled release';
		$img     = ! empty( $r['feedImg'] ) && self::https( $r['feedImg'] ) ? $r['feedImg'] : '';
		$g       = strtolower( $r['feedGuid'] );
		$checks  = self::cached_checks( $feed, $m, $g );
		$pending = null === $checks;
		$chk     = isset( $checks[ $g ] ) ? $checks[ $g ] : array( 'status' => 'unknown', 'artist' => '' );
		$heading = 'Credit request from ' . $title;
		$short   = $title . ' would like to be credited on ' . $rt . '.';

		$head  = '<meta name="robots" content="noindex">';
		$head .= '<meta property="og:type" content="website"><meta property="og:title" content="' . esc_attr( $heading ) . '"><meta property="og:description" content="' . esc_attr( $short ) . '">';
		if ( $image ) {
			$head .= '<meta property="og:image" content="' . esc_url( $image ) . '">';
		}

		$b = '<header class="hero">';
		if ( $image ) {
			$b .= '<div class="hero-bg" style="background-image:url(\'' . esc_url( $image ) . '\')"></div>';
		}
		$b .= '<div class="wrap hero-in">';
		$b .= $image ? '<img class="cover" src="' . esc_url( $image ) . '" alt="Profile picture of ' . esc_attr( $title ) . '" width="176" height="176">' : '<div class="cover ph" aria-hidden="true">' . esc_html( self::initial( $title ) ) . '</div>';
		$b .= '<div class="hero-text"><p class="kicker">Credit request from</p><h1>' . esc_html( $title ) . '</h1>';
		$icon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
		$b   .= '<div class="actions"><a class="btn newtab" href="' . esc_url( self::url( $slug ) ) . '" target="_blank" rel="noopener" title="Opens in a new tab" aria-label="View their page (opens in a new tab)">View their page' . $icon . '</a></div></div></div></header><main class="wrap">';

		$src = rest_url( 'pfg/v1/page/' . rawurlencode( $slug ) . '/releases' );
		$src .= ( false === strpos( $src, '?' ) ? '?' : '&' ) . 'release=' . rawurlencode( $g );
		$b   .= '<section id="releases" class="one"' . ( $pending ? ' data-src="' . esc_url( $src ) . '"' : '' ) . ' aria-label="Release"><ul class="solo">';
		$b .= '<li class="rel" data-guid="' . esc_attr( $g ) . '">';
		$b .= '<div class="artlink">' . ( $img ? '<img class="art" src="' . esc_url( $img ) . '" alt="Cover art for ' . esc_attr( $rt ) . '" width="300" height="300">' : '<div class="art ph" aria-hidden="true">' . esc_html( self::initial( $rt ) ) . '</div>' ) . '</div>';
		$b .= '<div class="rt"><span class="rt-t">' . esc_html( $rt ) . '</span><span class="rt-by">' . ( '' !== $chk['artist'] ? 'by ' . esc_html( $chk['artist'] ) : '' ) . '</span></div>';
		if ( $roles ) { // one card per role, each with its own badge
			$theirs = isset( $chk['roles'] ) ? $chk['roles'] : array();
			$b     .= '<p class="roles-for">Roles for ' . esc_html( $title ) . ':</p><ul class="roles">';
			foreach ( $roles as $role ) {
				if ( $pending ) {
					$badge = '<span class="badge wait">Checking…</span>';
				} elseif ( 'unknown' === $chk['status'] ) {
					$badge = '<span class="badge wait">Not checked</span>';
				} else {
					$badge = in_array( strtolower( $role ), $theirs, true ) ? '<span class="badge ok">Confirmed</span>' : '<span class="badge bad">Not confirmed</span>';
				}
				$b .= '<li class="role" data-role="' . esc_attr( strtolower( $role ) ) . '"><span>' . esc_html( self::pretty_role( $role ) ) . '</span>' . $badge . '</li>';
			}
			$b .= '</ul>';
		}
		$b .= '</li></ul></section>';

		$where = $is_person
			? 'Add this to your release feed: inside <channel> to credit the whole release, or inside a track\'s <item> for that track only.'
			: 'Add this to your release feed, inside <channel>, so the link is confirmed both ways.';
		$b    .= '<section class="card"><h2>How this works...</h2><p>' . esc_html( 'When you reference ' . $title . '\'s feed in your album/release (and their feed references it back) it creates a two-way confirmation and allows apps to create browsable links.' ) . '</p></section>';
		$b    .= '<section class="card feedbox"><h2>Text to add to your feed</h2><p>' . esc_html( $where ) . '</p>';
		$b    .= '<pre class="addr code"><code>' . esc_html( $code ) . '</code></pre>';
		$b    .= '<p class="copyrow"><button class="btn" type="button" data-copy="' . esc_attr( $code ) . '">Copy text</button></p></section></main>';
		return self::shell( $heading, $head, $b );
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

		$is_person = self::is_person( $m );
		$links     = array();
		foreach ( $is_person && isset( $m['links'] ) && is_array( $m['links'] ) ? $m['links'] : array() as $lk ) {
			if ( is_string( $lk ) && self::https( $lk ) ) {
				$links[] = $lk;
			}
		}
		$releases = self::releases_of( $m );
		$checks   = $releases ? self::cached_checks( $feed, $m ) : array();
		$pending  = null === $checks;
		$people = array();
		foreach ( isset( $m['persons'] ) && is_array( $m['persons'] ) ? $m['persons'] : array() as $p ) {
			if ( is_array( $p ) && ! empty( $p['name'] ) ) {
				$people[] = $p;
			}
		}

		$short = '' !== $desc ? $desc : $title . ' — ' . ( $is_person ? 'a person feed' : 'a publisher feed' ) . ( $releases ? ' with ' . count( $releases ) . ( 1 === count( $releases ) ? ' release.' : ' releases.' ) : '.' );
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
		$b .= '<div class="hero-text"><p class="kicker">' . ( $is_person ? 'Person feed for' : 'Publisher feed for' ) . '</p><h1>' . esc_html( $title ) . '</h1>';
		if ( '' !== $author && $author !== $title ) {
			$b .= '<p class="by">' . esc_html( $author ) . '</p>';
		}
		$b .= '<div class="actions">';
		$chain = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
		$b    .= '<button class="btn primary share" type="button" data-share data-title="' . esc_attr( $title ) . '" data-url="' . esc_attr( $page ) . '">' . $chain . '<span>Share</span></button>';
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
			$b .= '<section id="releases"' . ( $is_person ? ' data-person="1"' : '' ) . ( $pending ? ' data-src="' . esc_url( rest_url( 'pfg/v1/page/' . rawurlencode( $slug ) . '/releases' ) ) . '"' : '' ) . '><h2>' . ( $is_person ? 'Credits' : 'Valueverse Releases' ) . ' <span class="count">' . count( $releases ) . '</span></h2><ul class="grid">';
			foreach ( $releases as $r ) {
				$rt   = ! empty( $r['title'] ) ? (string) $r['title'] : 'Untitled release';
				$img  = ! empty( $r['feedImg'] ) && self::https( $r['feedImg'] ) ? $r['feedImg'] : '';
				$g     = strtolower( $r['feedGuid'] );
				$chk   = is_array( $checks ) && isset( $checks[ $g ] ) ? $checks[ $g ] : array( 'status' => 'unknown', 'artist' => '' );
				$link  = home_url( '/musiclink/?album=' . rawurlencode( $g ) );
				$b    .= '<li class="rel" data-guid="' . esc_attr( $g ) . '">';
				$b    .= '<a class="artlink" href="' . esc_url( $link ) . '" target="_blank" rel="noopener" aria-label="' . esc_attr( $rt ) . '">';
				$b    .= $img ? '<img class="art" loading="lazy" src="' . esc_url( $img ) . '" alt="Cover art for ' . esc_attr( $rt ) . '" width="300" height="300">' : '<div class="art ph" aria-hidden="true">' . esc_html( self::initial( $rt ) ) . '</div>';
				$b    .= '</a>';
				$b    .= '<a class="rt" href="' . esc_url( $link ) . '" target="_blank" rel="noopener"><span class="rt-t">' . esc_html( $rt ) . '</span><span class="rt-by">' . ( '' !== $chk['artist'] ? 'by ' . esc_html( $chk['artist'] ) : '' ) . '</span></a>';
				$b    .= '<div class="stat">' . ( $pending ? '<span class="badge wait">Checking…</span>' : self::badge( $chk['status'], $is_person ) ) . '</div>';
				$roles = $is_person ? ( isset( $r['roles'] ) ? $r['roles'] : array() ) : ( isset( $r['rel'] ) ? $r['rel'] : array() );
				if ( ! empty( $roles ) && is_array( $roles ) ) {
					$b .= '<div class="chips">';
					foreach ( $roles as $role ) {
						$b .= '<span class="chip">' . esc_html( self::pretty_role( $role ) ) . '</span>';
					}
					$b .= '</div>';
				}
				$b .= '</li>';
			}
			$b .= '</ul></section>';
		}
		if ( $links ) {
			$b .= '<section class="card"><h2>Links</h2><ul class="people">';
			foreach ( $links as $lk ) {
				$b .= '<li><a href="' . esc_url( $lk ) . '" rel="me noopener" target="_blank">' . esc_html( preg_replace( '#^https://#', '', $lk ) ) . '</a></li>';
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
		$b .= '</main>';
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
function copy(t,b,m){m=m||'Copied';function fb(){var a=d.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';d.body.appendChild(a);a.select();try{d.execCommand('copy');}catch(e){}d.body.removeChild(a);flash(b,m);}
if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(function(){flash(b,m);},fb);}else{fb();}}
[].forEach.call(d.querySelectorAll('[data-copy]'),function(b){b.addEventListener('click',function(){copy(b.getAttribute('data-copy'),b);});});
var s=d.querySelector('[data-share]');
if(s){s.addEventListener('click',function(){var u=s.getAttribute('data-url');
if(navigator.share){navigator.share({title:s.getAttribute('data-title'),url:u}).catch(function(){});}else{copy(u,s.querySelector('span')||s,'Link copied');}});}
var R=d.getElementById('releases');
if(R&&R.getAttribute('data-src')&&window.fetch){
var L=R.getAttribute('data-person')?{confirmed:['ok','Credit confirmed'],'name-only':['warn','Partial'],missing:['bad','Not confirmed']}:{confirmed:['ok','2-way confirmed'],'rel-mismatch':['warn','Partial'],missing:['bad','Not confirmed']};
var tries=0;
function show(c,done){
[].forEach.call(R.querySelectorAll('.rel'),function(li){var x=c[li.getAttribute('data-guid')];if(!x&&!done){return;}x=x||{};var st=li.querySelector('.stat'),by=li.querySelector('.rt-by');
if(by&&x.artist){by.textContent='by '+x.artist;}
var l=L[x.status];if(st){st.textContent='';if(l){var b=d.createElement('span');b.className='badge '+l[0];b.textContent=l[1];st.appendChild(b);}}
[].forEach.call(li.querySelectorAll('[data-role]'),function(e){var v=!x.status||x.status==='unknown'?['wait','Not checked']:(x.roles||[]).indexOf(e.getAttribute('data-role'))>=0?['ok','Confirmed']:['bad','Not confirmed'],g=e.querySelector('.badge');g.className='badge '+v[0];g.textContent=v[1];});});}
function go(){fetch(R.getAttribute('data-src'),{credentials:'omit'}).then(function(r){if(!r.ok){throw 0;}return r.json();}).then(function(j){var c=(j&&j.releases)||{},more=!!(j&&j.pending);show(c,!more);if(more&&++tries<8){setTimeout(go,1500);}}).catch(function(){});}
go();}
})();
JS;
	}

	private static function css() {
		return <<<'CSS'
:root{--bg:#f6f5fb;--fg:#17151f;--muted:#6a6578;--card:#fff;--line:#e5e2ef;--accent:#6d4aff;--accent-fg:#fff;--chip:#efeaff;--chipfg:#4a2fd1;--shadow:0 10px 30px rgba(40,20,90,.12);--ok:#0b7a43}
@media (prefers-color-scheme:dark){.badge.ok{background:#12351f;color:#7fe0a6}.badge.warn{background:#3a2a08;color:#ffd27a}.badge.bad{background:#401616;color:#ff9a9a}}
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
.rel{min-width:0}.artlink{display:block;border-radius:14px;text-decoration:none}.artlink:focus-visible,.rt:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.rt{display:block;color:inherit;text-decoration:none}.rt:hover .rt-t{text-decoration:underline}.rt-by{display:block;font-weight:500;color:var(--muted)}
.stat{margin-top:8px;min-height:0}.stat:empty{display:none}
.badge{display:inline-block;border-radius:999px;padding:3px 10px;font-size:.76rem;font-weight:700}.badge.ok{background:#dff5e8;color:#0b6b3a}.badge.warn{background:#fff0d1;color:#8a5a00}.badge.bad{background:#fde3e3;color:#a32020}.badge.wait{background:var(--chip);color:var(--muted);font-weight:600}.art{display:block;width:100%;height:auto;aspect-ratio:1/1;object-fit:cover;border-radius:14px;background:var(--line);box-shadow:var(--shadow)}
.art.ph{display:flex;font-size:3rem}.rt{margin-top:10px;font-weight:650;line-height:1.25;overflow-wrap:anywhere}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.chip{background:var(--chip);color:var(--chipfg);border-radius:999px;padding:3px 10px;font-size:.78rem;font-weight:600}
.people{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.feedbox .btn{background:var(--chip);color:var(--chipfg);border-color:transparent}.feedbox .btn:hover{filter:brightness(.97)}
.one{text-align:center}.solo{list-style:none;margin:0;padding:0}.solo .rel{display:flex;flex-direction:column;align-items:center}
.solo .rel>.artlink{align-self:stretch;width:100%}.solo .art{width:325px;max-width:100%;margin:0 auto}.solo .art.ph{font-size:4.5rem}.solo .rel>.rt{margin-top:14px;font-size:1.15rem}
.newtab,.share{gap:8px}.solo .rt:hover .rt-t{text-decoration:none}.roles-for{margin-top:16px;font-weight:600;overflow-wrap:anywhere}
.roles{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-wrap:wrap;justify-content:center;gap:10px}
.role{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;max-width:100%;padding:8px 8px 8px 14px;background:var(--card);border:1px solid var(--line);border-radius:14px;font-weight:600}
@media (max-width:640px) and (orientation:portrait){.solo .art{width:144px}.solo .art.ph{font-size:3.2rem}}
.copyrow{margin-top:12px}pre.code{white-space:pre-wrap}pre.code code{word-break:normal}
.addr{margin:12px 0 0;padding:12px 14px;background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow-x:auto}
code{font:.85rem/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.empty{text-align:center;padding:90px 0}.empty h1{font-size:1.8rem;margin-bottom:12px}.empty p{margin-bottom:14px;color:var(--muted)}.empty .btn{background:var(--accent);color:var(--accent-fg);border:0}
.foot{text-align:center;color:var(--muted);font-size:.85rem;padding:18px 20px 34px}.foot a{color:inherit}
@media (max-width:640px){.hero{padding:30px 0 28px}.hero-in{flex-direction:column;text-align:center;gap:20px}.cover{width:min(60vw,220px);height:min(60vw,220px)}.cover.ph{font-size:80px}.actions{justify-content:center}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.card{padding:18px}.wrap{padding:0 16px}}
@media (max-width:640px) and (orientation:portrait){.grid{grid-template-columns:minmax(0,1fr)}.rel{display:grid;grid-template-columns:96px minmax(0,1fr);grid-template-rows:auto auto 1fr;column-gap:14px;justify-items:start}.rel>.artlink{grid-column:1;grid-row:1/span 3;width:100%;align-self:start}.rel>.rt,.rel>.stat,.rel>.chips{grid-column:2}.rel>.rt{margin-top:0}}
CSS;
	}
}
