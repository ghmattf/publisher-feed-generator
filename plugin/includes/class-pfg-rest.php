<?php
/**
 * REST API (namespace pfg/v1).
 *
 * Auth model: the browser signs a NIP-98 (kind 27235) event with the user's
 * Nostr remote signer. The event carries a single-use server nonce. A verified
 * login creates a cookie session (HttpOnly, SameSite=Strict) plus a CSRF token.
 * Changing payment recipients or the funding link, or deleting a feed, needs a fresh signature
 * (X-PFG-Auth header) even inside a session.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Rest {

	const NS = 'pfg/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_filter( 'rest_post_dispatch', array( __CLASS__, 'no_store' ), 10, 3 );
		// After WordPress's own CORS headers (priority 10): take them away again for our routes unless the request is from this site.
		add_filter( 'rest_pre_serve_request', array( __CLASS__, 'restrict_cors' ), 20, 4 );
	}

	/** "host" or "host:port" of an origin or URL, lowercased; the scheme is ignored (a proxy can make http and https differ). */
	private static function origin_host( $url ) {
		$p = wp_parse_url( (string) $url );
		if ( ! is_array( $p ) || empty( $p['host'] ) ) {
			return '';
		}
		return strtolower( $p['host'] ) . ( isset( $p['port'] ) ? ':' . (int) $p['port'] : '' );
	}

	/** Is a request's Origin this site? (No Origin header at all means a same-origin or non-browser request.) */
	public static function origin_is_this_site( $origin ) {
		if ( '' === (string) $origin ) {
			return true;
		}
		$o = self::origin_host( $origin );
		return '' !== $o && ( $o === self::origin_host( home_url() ) || $o === self::origin_host( site_url() ) );
	}

	/**
	 * WordPress answers REST requests from any website with Access-Control-Allow-Origin set to that website and
	 * Allow-Credentials: true. For our routes that would let a script on a sibling subdomain (same site, so the
	 * SameSite=Strict cookie goes along) read the signed-in person's data. Same-origin requests need no CORS headers.
	 */
	public static function restrict_cors( $served, $result, $request, $server ) {
		if ( ! ( $request instanceof WP_REST_Request ) || 0 !== strpos( $request->get_route(), '/' . self::NS ) ) {
			return $served;
		}
		$origin = function_exists( 'get_http_origin' ) ? get_http_origin() : '';
		if ( ! headers_sent() ) {
			foreach ( self::cors_headers_to_drop( $origin ) as $h ) {
				header_remove( $h );
			}
		}
		return $served;
	}

	/** The CORS headers to take away for a request from this Origin: none for this site, all of them for any other website. */
	public static function cors_headers_to_drop( $origin ) {
		if ( self::origin_is_this_site( $origin ) ) {
			return array();
		}
		return array( 'Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers', 'Access-Control-Expose-Headers' );
	}

	/** Never let a CDN or browser cache our API responses. */
	public static function no_store( $response, $server, $request ) {
		if ( 0 === strpos( $request->get_route(), '/' . self::NS ) ) {
			$response->header( 'Cache-Control', 'no-store, private' );
		}
		return $response;
	}

	public static function register_routes() {
		$pub = array( __CLASS__, 'perm_public' );
		$hst = array( __CLASS__, 'perm_hosting' );
		$ses = array( __CLASS__, 'perm_session' );

		register_rest_route( self::NS, '/page/(?P<slug>[a-z0-9][a-z0-9_-]{2,39})/releases', array( 'methods' => 'GET', 'callback' => array( 'PFG_Page', 'route_releases' ), 'permission_callback' => $pub ) );
		register_rest_route( self::NS, '/config', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'route_config' ), 'permission_callback' => $pub ) );
		$lkp = array( __CLASS__, 'perm_lookup' );
		register_rest_route( self::NS, '/lookup/feed', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_lookup_feed' ), 'permission_callback' => $lkp ) );
		register_rest_route( self::NS, '/lookup/guid', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_lookup_guid' ), 'permission_callback' => $lkp ) );
		register_rest_route( self::NS, '/lookup/search', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_lookup_search' ), 'permission_callback' => $lkp ) );
		register_rest_route( self::NS, '/auth/nonce', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_nonce' ), 'permission_callback' => $hst ) );
		register_rest_route( self::NS, '/auth/login', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_login' ), 'permission_callback' => $hst ) );
		register_rest_route( self::NS, '/auth/logout', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_logout' ), 'permission_callback' => $ses ) );
		register_rest_route( self::NS, '/me', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'route_me' ), 'permission_callback' => $ses ) );
		register_rest_route( self::NS, '/me/upgrade', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_upgrade' ), 'permission_callback' => $ses ) );
		register_rest_route(
			self::NS,
			'/me/feeds',
			array(
				array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'route_list' ), 'permission_callback' => $ses ),
				array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_create' ), 'permission_callback' => $ses ),
			)
		);
		register_rest_route( self::NS, '/me/feeds/email-code', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_email_code' ), 'permission_callback' => $ses ) );
		register_rest_route( self::NS, '/me/feeds/(?P<id>\d+)/move', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'route_move' ), 'permission_callback' => $ses ) );
		register_rest_route(
			self::NS,
			'/me/feeds/(?P<id>\d+)',
			array(
				array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'route_get' ), 'permission_callback' => $ses ),
				array( 'methods' => 'PUT', 'callback' => array( __CLASS__, 'route_update' ), 'permission_callback' => $ses ),
				array( 'methods' => 'DELETE', 'callback' => array( __CLASS__, 'route_delete' ), 'permission_callback' => $ses ),
			)
		);
	}

	/* ------------------------------------------------------------------ */
	/* Permissions                                                         */
	/* ------------------------------------------------------------------ */

	public static function perm_public() {
		return true;
	}

	/** Lookups are open to anonymous visitors, so they are rate limited. JSON only. */
	public static function perm_lookup( $request ) {
		return self::require_json_body( $request );
	}

	public static function route_lookup_feed( WP_REST_Request $r ) {
		// A signed-in person's page reads every release feed of their feed (to show which links are confirmed), so
		// they get a higher limit, counted per account. Anyone else is limited per address as before.
		$sess = PFG_Auth::load_session();
		$rl   = $sess ? PFG_Auth::rate_limit( 'lookup_acct', 200, 300, 'acct' . (int) $sess['account_id'] ) : PFG_Auth::rate_limit( 'lookup', 20, 300 );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		$xml  = PFG_Lookup::fetch_feed( is_array( $body ) && isset( $body['url'] ) ? $body['url'] : '' );
		return is_wp_error( $xml ) ? $xml : rest_ensure_response( array( 'xml' => $xml ) );
	}

	public static function route_lookup_guid( WP_REST_Request $r ) {
		$rl = PFG_Auth::rate_limit( 'search', 20, 300 );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		$res  = PFG_Lookup::details_for_guid( is_array( $body ) && isset( $body['guid'] ) ? $body['guid'] : '' );
		return is_wp_error( $res ) ? $res : rest_ensure_response( array( 'feed' => $res ) );
	}

	public static function route_lookup_search( WP_REST_Request $r ) {
		$rl = PFG_Auth::rate_limit( 'search', 20, 300 );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		$res  = PFG_Lookup::search( is_array( $body ) && isset( $body['q'] ) ? $body['q'] : '' );
		return is_wp_error( $res ) ? $res : rest_ensure_response( array( 'results' => $res ) );
	}

	public static function perm_hosting( $request ) {
		if ( ! pfg_hosting_available() ) {
			return new WP_Error( 'pfg_disabled', 'Hosting is not available on this site.', array( 'status' => 503 ) );
		}
		return self::require_json_body( $request );
	}

	public static function perm_session( $request ) {
		if ( ! pfg_hosting_available() ) {
			return new WP_Error( 'pfg_disabled', 'Hosting is not available on this site.', array( 'status' => 503 ) );
		}
		$s = PFG_Auth::load_session();
		if ( ! $s ) {
			return new WP_Error( 'pfg_auth', 'Please sign in.', array( 'status' => 401 ) );
		}
		if ( 'GET' !== $request->get_method() ) {
			if ( ! PFG_Auth::check_csrf( $s, $request->get_header( 'x-pfg-csrf' ) ) ) {
				return new WP_Error( 'pfg_csrf', 'Your session needs refreshing. Reload the page and try again.', array( 'status' => 403 ) );
			}
			return self::require_json_body( $request );
		}
		return true;
	}

	/**
	 * Any request that carries a body must declare JSON. (A custom Content-Type
	 * also means cross-site form posts cannot reach these endpoints.)
	 */
	private static function require_json_body( $request ) {
		if ( '' === $request->get_body() ) {
			return true;
		}
		$ct_info = $request->get_content_type();
		$ct      = is_array( $ct_info ) && isset( $ct_info['value'] ) ? strtolower( (string) $ct_info['value'] ) : '';
		if ( 'application/json' !== $ct ) {
			return new WP_Error( 'pfg_content_type', 'Expected application/json.', array( 'status' => 415 ) );
		}
		return true;
	}

	/* ------------------------------------------------------------------ */
	/* Config                                                              */
	/* ------------------------------------------------------------------ */

	public static function client_config() {
		$rels = array_values( array_unique( array_merge( PFG_Feed::builtin_rel_tokens(), array_filter( explode( ' ', (string) PFG_Settings::get( 'extra_rel_tokens' ) ) ) ) ) );
		return array(
			'siteName'               => get_bloginfo( 'name' ),
			'hostingAvailable'       => pfg_hosting_available(),
			'picturesAvailable'      => PFG_Storage::pictures_available(),
			'hostingNeedsGmp'        => ! extension_loaded( 'gmp' ),
			'requireApproval'        => (bool) PFG_Settings::get( 'require_approval' ),
			'urls'                   => array(
				'nonce'        => rest_url( self::NS . '/auth/nonce' ),
				'login'        => rest_url( self::NS . '/auth/login' ),
				'logout'       => rest_url( self::NS . '/auth/logout' ),
				'me'           => rest_url( self::NS . '/me' ),
				'upgrade'      => rest_url( self::NS . '/me/upgrade' ),
				'feeds'        => rest_url( self::NS . '/me/feeds' ),
				'feedTemplate' => rest_url( self::NS . '/me/feeds/0' ),
				'lookupFeed'   => rest_url( self::NS . '/lookup/feed' ),
				'lookupSearch' => rest_url( self::NS . '/lookup/search' ),
				'lookupGuid'   => rest_url( self::NS . '/lookup/guid' ),
				'emailCode'    => rest_url( self::NS . '/me/feeds/email-code' ),
			),
			'feedBaseUrl'            => PFG_Storage::base_url(),
			'moreInfoUrl'            => (string) PFG_Settings::get( 'more_info_url' ),
			'keepMovedDays'          => (int) PFG_Settings::get( 'keep_moved_days' ),
			'relays'                 => array_values( (array) PFG_Settings::get( 'relays' ) ),
			'personRoles'            => PFG_Settings::person_roles(),
			'personFeeds'            => (bool) PFG_Settings::get( 'person_feeds' ),
			'companyRelTokens'       => array_values( array_unique( array_merge( PFG_Feed::company_rel_tokens(), array_filter( explode( ' ', (string) PFG_Settings::get( 'extra_rel_tokens' ) ) ) ) ) ),
			'platform'               => array_values( PFG_Settings::platform_recipients() ),
			'defaults'               => array(
				'suggested' => (string) PFG_Settings::get( 'default_suggested' ),
				'method'    => (string) PFG_Settings::get( 'default_value_method' ),
			),
			'relTokens'              => array_values( array_unique( $rels ) ),
			'mediums'                => PFG_Feed::mediums(),
			'limits'                 => array(
				'maxReleases' => (int) PFG_Settings::get( 'max_releases' ),
				'maxFeeds'    => (int) PFG_Settings::get( 'max_feeds_per_account' ),
			),
		);
	}

	public static function route_config() {
		return rest_ensure_response( self::client_config() );
	}

	/* ------------------------------------------------------------------ */
	/* Auth routes                                                         */
	/* ------------------------------------------------------------------ */

	public static function route_nonce() {
		$rl = PFG_Auth::rate_limit( 'nonce', 30, 300 );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		return rest_ensure_response( PFG_Auth::issue_nonce() );
	}

	public static function route_login( WP_REST_Request $r ) {
		$rl = PFG_Auth::rate_limit( 'login', 10, 600 );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		if ( ! is_array( $body ) || ! isset( $body['event'] ) ) {
			return new WP_Error( 'pfg_bad_request', 'Missing signed event.', array( 'status' => 400 ) );
		}
		$res = PFG_Auth::login( $body['event'], rest_url( self::NS . '/auth/login' ), ! empty( $body['browserKey'] ) ? 'browser' : 'signer' );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		return rest_ensure_response( self::session_payload( $res['account'], $res['csrf'], $res['expires'] ) );
	}

	public static function route_logout() {
		$s = PFG_Auth::load_session();
		if ( $s ) {
			PFG_Auth::logout( $s );
		}
		return rest_ensure_response( array( 'ok' => true ) );
	}

	public static function route_me() {
		$s    = PFG_Auth::load_session();
		$acc  = PFG_Storage::get_account( (int) $s['account_id'] );
		$csrf = PFG_Auth::rotate_csrf( (int) $s['session_id'] );
		return rest_ensure_response( self::session_payload( $acc, $csrf, (int) $s['expires'] ) );
	}

	private static function session_payload( $acc, $csrf, $expires ) {
		return array(
			'pubkey'  => $acc['pubkey'],
			'kind'    => isset( $acc['kind'] ) && 'browser' === $acc['kind'] ? 'browser' : 'signer',
			'npub'    => PFG_Nostr::npub_encode( $acc['pubkey'] ),
			'csrf'    => $csrf,
			'expires' => (int) $expires,
			'feeds'   => array_map( array( __CLASS__, 'feed_summary' ), PFG_Storage::list_feeds_for_account( (int) $acc['id'] ) ),
		);
	}

	/* ------------------------------------------------------------------ */
	/* Feed routes                                                         */
	/* ------------------------------------------------------------------ */

	private static function feed_summary( $row ) {
		$moved_to = '';
		$releases = array();
		$kind     = 'publisher';
		$link     = '';
		$image    = '';
		if ( ! empty( $row['data'] ) ) {
			$dm       = json_decode( $row['data'], true );
			$kind     = is_array( $dm ) && isset( $dm['kind'] ) && 'person' === $dm['kind'] ? 'person' : 'publisher';
			$link     = is_array( $dm ) && isset( $dm['link'] ) ? (string) $dm['link'] : '';
			$image    = is_array( $dm ) && isset( $dm['image'] ) ? (string) $dm['image'] : '';
			$moved_to = is_array( $dm ) && ! empty( $dm['newFeedUrl'] ) && ! empty( $row['moved_at'] ) ? (string) $dm['newFeedUrl'] : '';
			// The releases, in short, for the My feeds list (the page checks each one's link back).
			foreach ( is_array( $dm ) && ! empty( $dm['releases'] ) && is_array( $dm['releases'] ) ? $dm['releases'] : array() as $rel ) {
				if ( ! is_array( $rel ) ) {
					continue;
				}
				$releases[] = array(
					'feedGuid' => isset( $rel['feedGuid'] ) ? (string) $rel['feedGuid'] : '',
					'feedUrl'  => isset( $rel['feedUrl'] ) ? (string) $rel['feedUrl'] : '',
					'title'    => isset( $rel['title'] ) ? (string) $rel['title'] : '',
					'feedImg'  => isset( $rel['feedImg'] ) ? (string) $rel['feedImg'] : '',
					'rel'      => isset( $rel['rel'] ) && is_array( $rel['rel'] ) ? array_values( array_map( 'strval', $rel['rel'] ) ) : array(),
					'roles'    => isset( $rel['roles'] ) && is_array( $rel['roles'] ) ? array_values( array_map( 'strval', $rel['roles'] ) ) : array(),
				);
			}
		}
		return array(
			'releases'  => $releases,
			'kind'      => $kind,
			'link'      => $link,
			'image'     => $image,
			'movedAt'   => (int) ( isset( $row['moved_at'] ) ? $row['moved_at'] : 0 ),
			'movedTo'   => $moved_to,
			'id'        => (int) $row['id'],
			'slug'      => $row['slug'],
			'guid'      => $row['guid'],
			'title'     => $row['title'],
			'status'    => $row['status'],
			'url'       => PFG_Storage::feed_url( $row['slug'] ),
			'pageUrl'   => 'published' === $row['status'] ? PFG_Page::url( $row['slug'] ) : '',
			'updatedAt' => (int) $row['updated_at'],
		);
	}

	private static function norm_opts( $slug, $guid ) {
		return array(
			'hosted'            => true,
			'guid'              => $guid,
			'feed_url'          => PFG_Storage::feed_url( $slug ),
			'platform'          => PFG_Settings::platform_recipients(),
			'max_releases'      => (int) PFG_Settings::get( 'max_releases' ),
			'default_method'    => (string) PFG_Settings::get( 'default_value_method' ),
			'default_suggested' => (string) PFG_Settings::get( 'default_suggested' ),
			'allow_attrs'       => false,
		);
	}

	/**
	 * Accounts whose key is kept in the person's browser may not set up payments (recipients or a funding link):
	 * a stolen browser key must not be able to redirect money. Returns a WP_Error, or null when allowed.
	 */
	private static function payments_lock( $session, $model ) {
		$acc = PFG_Storage::get_account( (int) $session['account_id'] );
		if ( ! $acc || empty( $acc['kind'] ) || 'browser' !== $acc['kind'] ) {
			return null;
		}
		$has_recipients = ! empty( $model['value']['recipients'] );
		$has_funding    = ! empty( $model['funding']['url'] );
		if ( $has_recipients || $has_funding ) {
			// Wording kept in step with the note in pfg-editor.js (the two must read the same).
			return new WP_Error( 'pfg_payments_locked', 'Payments are not supported when you sign in with a key kept in this browser. To set up payments, use a signer app or a browser extension.', array( 'status' => 403 ) );
		}
		return null;
	}

	private static function invalid( $errors ) {
		return new WP_Error( 'pfg_invalid', 'Please fix the highlighted problems.', array( 'status' => 422, 'errors' => $errors ) );
	}

	private static function owned_feed( $id, $session ) {
		$feed = PFG_Storage::get_feed( (int) $id );
		if ( ! $feed || (int) $feed['account_id'] !== (int) $session['account_id'] || 'deleted' === $feed['status'] ) {
			return new WP_Error( 'pfg_not_found', 'Feed not found.', array( 'status' => 404 ) );
		}
		return $feed;
	}

	public static function route_list() {
		$s = PFG_Auth::load_session();
		return rest_ensure_response( array_map( array( __CLASS__, 'feed_summary' ), PFG_Storage::list_feeds_for_account( (int) $s['account_id'] ) ) );
	}

	public static function route_get( WP_REST_Request $r ) {
		$s    = PFG_Auth::load_session();
		$feed = self::owned_feed( $r['id'], $s );
		if ( is_wp_error( $feed ) ) {
			return $feed;
		}
		$out = array_merge( self::feed_summary( $feed ), array( 'feed' => PFG_Storage::decode_model( $feed ) ) );
		if ( PFG_Storage::is_adopted_pending( $feed ) ) {
			$out['importXml'] = PFG_Storage::read_file( $feed['slug'] ); // the editor reads this existing file to fill the form.
		}
		return rest_ensure_response( $out );
	}

	/** Email a one-time code to a contact address, before a new feed with that address can be saved. */
	public static function route_email_code( WP_REST_Request $r ) {
		$s    = PFG_Auth::load_session();
		$body = $r->get_json_params();
		$sent = PFG_Verify::send( (int) $s['account_id'], is_array( $body ) && isset( $body['email'] ) && is_string( $body['email'] ) ? $body['email'] : '' );
		return is_wp_error( $sent ) ? $sent : rest_ensure_response( array( 'sent' => true, 'minutes' => (int) ( PFG_Verify::TTL / 60 ) ) );
	}

	/**
	 * A profile picture sent with a save (body "picture": base64 of a JPG, PNG or WebP). It is kept next to the feed file as
	 * <name>.jpg and the feed's image address is set to it. Returns null when none was sent, the address when saved, or a WP_Error.
	 */
	private static function take_picture( $body, $slug, $account_id, &$model ) {
		if ( ! isset( $body['picture'] ) || '' === $body['picture'] ) {
			return null;
		}
		$rl = PFG_Auth::rate_limit( 'picture', 20, HOUR_IN_SECONDS, 'acct' . (int) $account_id );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$data = is_string( $body['picture'] ) ? $body['picture'] : '';
		if ( strlen( $data ) > (int) ceil( PFG_Storage::PIC_MAX_BYTES * 4 / 3 ) + 8 ) {
			return new WP_Error( 'pfg_pic_big', 'That picture is larger than 3 MB. Choose a smaller one.', array( 'status' => 413 ) );
		}
		$bytes = base64_decode( $data, true );
		$url   = PFG_Storage::save_picture( $slug, false === $bytes ? '' : $bytes );
		if ( is_wp_error( $url ) ) {
			return $url;
		}
		$model['image'] = $url;
		return $url;
	}

	public static function route_create( WP_REST_Request $r ) {
		$s  = PFG_Auth::load_session();
		$rl = PFG_Auth::rate_limit( 'write', 30, 600, 'acct' . $s['account_id'] );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		if ( ! is_array( $body ) ) {
			return new WP_Error( 'pfg_bad_request', 'Invalid request.', array( 'status' => 400 ) );
		}
		$slug  = strtolower( trim( isset( $body['slug'] ) && is_string( $body['slug'] ) ? $body['slug'] : '' ) );
		if ( ! preg_match( '/^[a-z0-9][a-z0-9_-]{2,39}$/', $slug ) ) {
			return self::invalid( array( array( 'path' => 'slug', 'message' => PFG_Storage::slug_error( $slug ) ) ) );
		}
		// A name that is reserved, already used or already on disk is not an error: the next free one is used
		// (test, test1, test2 ...). The response carries the name that was used.
		$slug = PFG_Storage::available_slug( $slug );
		if ( '' === $slug ) {
			return new WP_Error( 'pfg_taken', 'That feed name is already taken. Please choose another.', array( 'status' => 409 ) );
		}
		if ( PFG_Storage::count_feeds_for_account( (int) $s['account_id'] ) >= (int) PFG_Settings::get( 'max_feeds_per_account' ) ) {
			return new WP_Error( 'pfg_limit', 'You have reached the maximum number of hosted feeds.', array( 'status' => 403 ) );
		}
		if ( isset( $body['feed'] ) && is_array( $body['feed'] ) ) {
			$body['feed']['newFeedUrl'] = ''; // a new feed has not moved anywhere.
		}
		$guid = PFG_Feed::guid_for_url( PFG_Storage::feed_url( $slug ) );
		if ( PFG_Storage::slug_or_guid_taken( $slug, $guid ) ) {
			return new WP_Error( 'pfg_taken', 'That feed name is already taken. Please choose another.', array( 'status' => 409 ) );
		}
		$res = PFG_Feed::normalize( isset( $body['feed'] ) ? $body['feed'] : array(), self::norm_opts( $slug, $guid ) );
		if ( $res['errors'] ) {
			return self::invalid( $res['errors'] );
		}
		$lock = self::payments_lock( $s, $res['model'] );
		if ( $lock ) {
			return $lock;
		}
		// A new feed is only saved once its contact address has been proved with a one-time code.
		if ( PFG_Verify::$required ) {
			$vc = PFG_Verify::check( (int) $s['account_id'], isset( $res['model']['ownerEmail'] ) ? $res['model']['ownerEmail'] : '', isset( $body['emailCode'] ) ? $body['emailCode'] : '' );
			if ( is_wp_error( $vc ) ) {
				return $vc;
			}
		}
		$res['model']['created'] = time(); // the server decides the creation date, whatever the browser sent.
		$pic = self::take_picture( $body, $slug, (int) $s['account_id'], $res['model'] );
		if ( is_wp_error( $pic ) ) {
			return $pic;
		}
		$status = PFG_Settings::get( 'require_approval' ) ? 'pending' : 'published';
		$id     = PFG_Storage::insert_feed( (int) $s['account_id'], $slug, $guid, $res['model'], $status );
		if ( ! $id ) {
			if ( $pic ) {
				PFG_Storage::delete_picture( $slug );
			}
			return new WP_Error( 'pfg_taken', 'That feed name is already taken. Please choose another.', array( 'status' => 409 ) );
		}
		// Two requests at the same moment can both pass the count above. Count again now that this feed is in: if the
		// account is over its limit, this one gives way.
		if ( PFG_Storage::count_feeds_for_account( (int) $s['account_id'] ) > (int) PFG_Settings::get( 'max_feeds_per_account' ) ) {
			global $wpdb;
			$wpdb->delete( PFG_Installer::table( 'feeds' ), array( 'id' => $id ), array( '%d' ) );
			if ( $pic ) {
				PFG_Storage::delete_picture( $slug );
			}
			return new WP_Error( 'pfg_limit', 'You have reached the maximum number of hosted feeds.', array( 'status' => 403 ) );
		}
		$xml = null;
		if ( 'published' === $status ) {
			$xml = PFG_Storage::publish( array( 'slug' => $slug ), $res['model'] );
			if ( is_wp_error( $xml ) ) {
				global $wpdb;
				$wpdb->delete( PFG_Installer::table( 'feeds' ), array( 'id' => $id ), array( '%d' ) );
				if ( $pic ) {
					PFG_Storage::delete_picture( $slug );
				}
				return $xml;
			}
		}
		$row = PFG_Storage::get_feed( $id );
		if ( ! empty( $res['model']['value']['recipients'] ) || ! empty( $res['model']['funding']['url'] ) ) {
			PFG_Notify::payments_changed( $row, 'set' );
		}
		$out = rest_ensure_response( array_merge( self::feed_summary( $row ), array( 'feed' => $res['model'], 'xml' => $xml ) ) );
		$out->set_status( 201 );
		return $out;
	}

	public static function route_update( WP_REST_Request $r ) {
		$s    = PFG_Auth::load_session();
		$feed = self::owned_feed( $r['id'], $s );
		if ( is_wp_error( $feed ) ) {
			return $feed;
		}
		$rl = PFG_Auth::rate_limit( 'write', 30, 600, 'acct' . $s['account_id'] );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		if ( ! is_array( $body ) ) {
			return new WP_Error( 'pfg_bad_request', 'Invalid request.', array( 'status' => 400 ) );
		}
		// The new feed address is only ever set by the "Move feed" action, never by an ordinary save.
		$stored_model = PFG_Storage::decode_model( $feed );
		if ( isset( $body['feed'] ) && is_array( $body['feed'] ) ) {
			$body['feed']['newFeedUrl'] = isset( $stored_model['newFeedUrl'] ) ? (string) $stored_model['newFeedUrl'] : '';
		}
		$res = PFG_Feed::normalize( isset( $body['feed'] ) ? $body['feed'] : array(), self::norm_opts( $feed['slug'], $feed['guid'] ) );
		if ( $res['errors'] ) {
			return self::invalid( $res['errors'] );
		}
		$lock = self::payments_lock( $s, $res['model'] );
		if ( $lock ) {
			return $lock;
		}
		$old = PFG_Storage::decode_model( $feed );
		if ( PFG_Feed::payment_fingerprint( $old ) !== PFG_Feed::payment_fingerprint( $res['model'] ) ) {
			$fresh = self::verify_fresh_auth( $r, rest_url( self::NS . '/me/feeds/' . (int) $feed['id'] ), 'PUT', $s );
			if ( is_wp_error( $fresh ) ) {
				return $fresh;
			}
		}
		$res['model']['created'] = (int) $feed['created_at']; // never changes after creation.
		// Compare what is stored with what is being saved, so no change can slip past unchecked. The old address is only
		// written to if it is a single valid address.
		$old_raw       = strtolower( trim( isset( $old['ownerEmail'] ) ? (string) $old['ownerEmail'] : '' ) );
		$new_email     = strtolower( isset( $res['model']['ownerEmail'] ) ? $res['model']['ownerEmail'] : '' );
		$old_email     = '' !== $old_raw && is_email( $old_raw ) ? $old_raw : '';
		$email_changed = $old_raw !== $new_email;
		if ( $email_changed && PFG_Verify::$required ) { // a new contact address must be proved with an emailed code.
			$ck = PFG_Verify::check( (int) $s['account_id'], $new_email, isset( $body['emailCode'] ) ? $body['emailCode'] : '' );
			if ( is_wp_error( $ck ) ) {
				return $ck;
			}
		}
		$pic = self::take_picture( $body, $feed['slug'], (int) $s['account_id'], $res['model'] );
		if ( is_wp_error( $pic ) ) {
			return $pic;
		}
		$xml = null;
		if ( 'published' === $feed['status'] ) {
			PFG_Notify::$quiet = $email_changed; // the change notice below replaces the generic "updated" email.
			$xml = PFG_Storage::publish( $feed, $res['model'] );
			PFG_Notify::$quiet = false;
			if ( is_wp_error( $xml ) ) {
				return $xml;
			}
		}
		PFG_Storage::update_feed_data( (int) $feed['id'], $res['model'] );
		// The picture kept on this site is only deleted when the feed stops using it (removed, or an outside address used instead).
		$own = PFG_Storage::picture_path( $feed['slug'] );
		if ( $own && ! $pic && isset( $old['image'] ) && $old['image'] === $own['url'] && ( isset( $res['model']['image'] ) ? $res['model']['image'] : '' ) !== $own['url'] ) {
			PFG_Storage::delete_picture( $feed['slug'] );
		}
		$row = PFG_Storage::get_feed( (int) $feed['id'] );
		if ( PFG_Feed::payment_fingerprint( $old ) !== PFG_Feed::payment_fingerprint( $res['model'] ) ) {
			PFG_Notify::payments_changed( $row, 'changed' );
		}
		if ( $email_changed ) {
			PFG_Notify::owner_email_changed( $row, $old_email, $new_email );
		}
		return rest_ensure_response( array_merge( self::feed_summary( $row ), array( 'feed' => $res['model'], 'xml' => $xml ) ) );
	}

	/**
	 * Move a browser-key account to a safer key (a signer app or extension). Both keys must sign, so nobody can
	 * take over an account without the old key and nobody can be given an account without agreeing to it:
	 * - the old key signs a fresh NIP-98 event (X-PFG-Auth) and must be the key of this session;
	 * - the new key signs a fresh NIP-98 event (X-PFG-Auth-New);
	 * - both events are for this URL and bound to the same body, which names the new key.
	 * Feeds stay with the account, so URLs and GUIDs do not change.
	 */
	public static function route_upgrade( WP_REST_Request $r ) {
		$s   = PFG_Auth::load_session();
		$acc = PFG_Storage::get_account( (int) $s['account_id'] );
		if ( ! $acc || 'browser' !== $acc['kind'] ) {
			return new WP_Error( 'pfg_upgrade', 'Only an account created with a key kept in the browser can be upgraded.', array( 'status' => 409 ) );
		}
		$rl = PFG_Auth::rate_limit( 'upgrade', 10, 600, (string) $acc['id'] );
		if ( is_wp_error( $rl ) ) {
			return $rl;
		}
		$body = $r->get_json_params();
		$new  = is_array( $body ) && isset( $body['newPubkey'] ) && is_string( $body['newPubkey'] ) ? strtolower( $body['newPubkey'] ) : '';
		if ( ! preg_match( '/^[0-9a-f]{64}$/', $new ) ) {
			return new WP_Error( 'pfg_bad_request', 'Missing the new public key.', array( 'status' => 400 ) );
		}
		if ( hash_equals( $acc['pubkey'], $new ) ) {
			return new WP_Error( 'pfg_upgrade', 'That is the same key you are signed in with. Connect a different signer.', array( 'status' => 422 ) );
		}
		$url = rest_url( self::NS . '/me/upgrade' );
		$raw = $r->get_body();
		// Old key: validated first, but its nonce is only spent once both signatures are good.
		$hdr_old = $r->get_header( 'x-pfg-auth' );
		$hdr_new = $r->get_header( 'x-pfg-auth-new' );
		if ( ! $hdr_old || ! $hdr_new ) {
			return new WP_Error( 'pfg_fresh_auth_required', 'Both your old and your new key must confirm this move.', array( 'status' => 428 ) );
		}
		$vs = array();
		foreach ( array( 'old' => $hdr_old, 'new' => $hdr_new ) as $which => $hdr ) {
			$json  = base64_decode( $hdr, true );
			$event = false === $json ? null : json_decode( $json, true );
			$v     = PFG_Nostr::prepare_http_auth( $event, $url, 'POST', $raw );
			if ( is_wp_error( $v ) ) {
				return $v;
			}
			$vs[ $which ] = $v;
		}
		if ( ! hash_equals( $acc['pubkey'], $vs['old']['pubkey'] ) ) {
			return new WP_Error( 'pfg_bad_auth', 'The first signature is not from the key you are signed in with.', array( 'status' => 403 ) );
		}
		if ( ! hash_equals( $new, $vs['new']['pubkey'] ) ) {
			return new WP_Error( 'pfg_bad_auth', 'The second signature is not from the new key.', array( 'status' => 403 ) );
		}
		if ( hash_equals( $vs['old']['nonce'], $vs['new']['nonce'] ) ) {
			return new WP_Error( 'pfg_bad_auth', 'Each key must sign its own request.', array( 'status' => 401 ) );
		}
		$existing = PFG_Storage::get_account_by_pubkey( $new );
		if ( $existing && 'active' !== $existing['status'] ) { // never erase a blocked account: that would lift the block
			return new WP_Error( 'pfg_blocked', 'That key is not allowed to sign in here.', array( 'status' => 403 ) );
		}
		if ( $existing && PFG_Storage::count_feeds_for_account( (int) $existing['id'] ) > 0 ) {
			return new WP_Error( 'pfg_upgrade', 'That key already has an account with feeds here. Use a key that has not been used on this site, or ask the site owner to move the feeds for you.', array( 'status' => 409 ) );
		}
		foreach ( $vs as $v ) {
			if ( ! PFG_Auth::consume_nonce( $v['nonce'] ) ) {
				return new WP_Error( 'pfg_fresh_auth_required', 'That confirmation expired. Please confirm again.', array( 'status' => 428 ) );
			}
		}
		foreach ( $vs as $v ) { // the slow signature checks come last, once both nonces are spent
			$sig = PFG_Nostr::check_signature( $v['event'] );
			if ( is_wp_error( $sig ) ) {
				return $sig;
			}
		}
		if ( $existing ) {
			// An empty account left by earlier sign-ins with the new key: the new key just proved it is theirs.
			PFG_Storage::delete_empty_account( (int) $existing['id'] );
		}
		if ( ! PFG_Storage::change_account_key( (int) $acc['id'], $new ) ) {
			return new WP_Error( 'pfg_upgrade', 'The account could not be moved.', array( 'status' => 500 ) );
		}
		$acc  = PFG_Storage::get_account( (int) $acc['id'] );
		PFG_Storage::set_key_kind_for_account( (int) $acc['id'], 'signer' );
		PFG_Notify::account_upgraded( (int) $acc['id'] );
		// Anyone still signed in from before the move is signed out; this browser gets a new session.
		$new_session = PFG_Auth::restart_sessions( (int) $acc['id'] );
		return rest_ensure_response( self::session_payload( $acc, $new_session['csrf'], $new_session['expires'] ) );
	}

	/**
	 * Tell apps that a feed has moved: writes <itunes:new-feed-url> into the feed and publishes it. The feed stays
	 * on this site (the admin deletes it after `keep_moved_days`). Needs a fresh signature like other sensitive changes.
	 */
	public static function route_move( WP_REST_Request $r ) {
		$s    = PFG_Auth::load_session();
		$feed = self::owned_feed( $r['id'], $s );
		if ( is_wp_error( $feed ) ) {
			return $feed;
		}
		if ( PFG_Storage::is_adopted_pending( $feed ) ) {
			return new WP_Error( 'pfg_move', 'Open this feed and save it once before moving it, so the file is rebuilt with the new address.', array( 'status' => 409 ) );
		}
		$body = $r->get_json_params();
		$new  = is_array( $body ) && isset( $body['newFeedUrl'] ) && is_string( $body['newFeedUrl'] ) ? trim( $body['newFeedUrl'] ) : '';
		if ( '' === $new || strlen( $new ) > 2000 || ! PFG_Feed::is_https_url( $new ) ) {
			return self::invalid( array( array( 'path' => 'newFeedUrl', 'message' => 'The new address must be a full https:// URL.' ) ) );
		}
		if ( $new === PFG_Storage::feed_url( $feed['slug'] ) ) {
			return self::invalid( array( array( 'path' => 'newFeedUrl', 'message' => 'That is this feed\'s current address.' ) ) );
		}
		$fresh = self::verify_fresh_auth( $r, rest_url( self::NS . '/me/feeds/' . (int) $feed['id'] . '/move' ), 'POST', $s );
		if ( is_wp_error( $fresh ) ) {
			return $fresh;
		}
		$model               = PFG_Storage::decode_model( $feed );
		$model['newFeedUrl'] = $new;
		$xml                 = null;
		if ( 'published' === $feed['status'] ) {
			PFG_Notify::$quiet = true; // the move has its own email below
			$xml               = PFG_Storage::publish( $feed, $model );
			PFG_Notify::$quiet = false;
			if ( is_wp_error( $xml ) ) {
				return $xml;
			}
		}
		// Podping: not built yet. When it is, it is sent here, right after the feed is published.
		PFG_Storage::update_feed_data( (int) $feed['id'], $model );
		PFG_Storage::set_moved_at( (int) $feed['id'], time() );
		PFG_Notify::feed_moved( $feed, $model );
		return rest_ensure_response( self::feed_summary( PFG_Storage::get_feed( (int) $feed['id'] ) ) );
	}

	public static function route_delete( WP_REST_Request $r ) {
		$s    = PFG_Auth::load_session();
		$feed = self::owned_feed( $r['id'], $s );
		if ( is_wp_error( $feed ) ) {
			return $feed;
		}
		$fresh = self::verify_fresh_auth( $r, rest_url( self::NS . '/me/feeds/' . (int) $feed['id'] ), 'DELETE', $s );
		if ( is_wp_error( $fresh ) ) {
			return $fresh;
		}
		PFG_Storage::tombstone_feed( $feed );
		return rest_ensure_response( array( 'ok' => true ) );
	}

	/**
	 * Require a fresh NIP-98 signature (X-PFG-Auth: base64 of the signed event JSON)
	 * from the same key as the session, bound to this URL, method, body and a new nonce.
	 */
	private static function verify_fresh_auth( WP_REST_Request $r, $url, $method, $session ) {
		$hdr = $r->get_header( 'x-pfg-auth' );
		if ( ! $hdr ) {
			return new WP_Error( 'pfg_fresh_auth_required', 'Confirm this change with your signer.', array( 'status' => 428 ) );
		}
		$json  = base64_decode( $hdr, true );
		$event = false === $json ? null : json_decode( $json, true );
		$v     = PFG_Nostr::prepare_http_auth( $event, $url, $method, $r->get_body() );
		if ( is_wp_error( $v ) ) {
			return $v;
		}
		if ( ! hash_equals( $session['pubkey'], $v['pubkey'] ) ) {
			return new WP_Error( 'pfg_bad_auth', 'The signature is from a different key than your session.', array( 'status' => 403 ) );
		}
		if ( ! PFG_Auth::consume_nonce( $v['nonce'] ) ) {
			return new WP_Error( 'pfg_fresh_auth_required', 'That confirmation expired. Please confirm again.', array( 'status' => 428 ) );
		}
		$sig = PFG_Nostr::check_signature( $v['event'] ); // last: it is the slow part
		if ( is_wp_error( $sig ) ) {
			return $sig;
		}
		return true;
	}
}
