<?php
/**
 * Authentication for hosted feeds: single-use nonces, Nostr (NIP-98) login,
 * cookie sessions with a CSRF token, and simple rate limiting.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Auth {

	const COOKIE    = 'pfg_session';
	const NONCE_TTL = 120;

	/** @var array|null Session loaded for the current request. */
	public static $session = null;

	/* ------------------------------------------------------------------ */
	/* Helpers                                                             */
	/* ------------------------------------------------------------------ */

	public static function client_ip() {
		$ip = isset( $_SERVER['REMOTE_ADDR'] ) ? (string) $_SERVER['REMOTE_ADDR'] : '';
		// The header is believed only when the connection itself comes from Cloudflare: anyone who reaches the
		// server directly could send a made-up header and get a fresh rate-limit bucket every time.
		if ( PFG_Settings::get( 'trust_cf_ip' ) && ! empty( $_SERVER['HTTP_CF_CONNECTING_IP'] ) && self::is_cloudflare_ip( $ip ) ) {
			$cf = (string) $_SERVER['HTTP_CF_CONNECTING_IP'];
			if ( filter_var( $cf, FILTER_VALIDATE_IP ) ) {
				$ip = $cf;
			}
		}
		return filter_var( $ip, FILTER_VALIDATE_IP ) ? $ip : '0.0.0.0';
	}

	/** Cloudflare's published address ranges (https://www.cloudflare.com/ips/, checked 2026-12-01). They change rarely. */
	const CLOUDFLARE_RANGES = array(
		'103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '104.16.0.0/13', '104.24.0.0/14', '108.162.192.0/18',
		'131.0.72.0/22', '141.101.64.0/18', '162.158.0.0/15', '172.64.0.0/13', '173.245.48.0/20', '188.114.96.0/20',
		'190.93.240.0/20', '197.234.240.0/22', '198.41.128.0/17',
		'2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
	);

	/** Is this address inside one of Cloudflare's ranges? */
	public static function is_cloudflare_ip( $ip ) {
		foreach ( self::CLOUDFLARE_RANGES as $range ) {
			if ( self::ip_in_cidr( $ip, $range ) ) {
				return true;
			}
		}
		return false;
	}

	/** Is this IPv4 or IPv6 address inside the CIDR range? (An IPv4 address is never in an IPv6 range, and the reverse.) */
	public static function ip_in_cidr( $ip, $cidr ) {
		$parts = explode( '/', (string) $cidr );
		if ( 2 !== count( $parts ) ) {
			return false;
		}
		$a = @inet_pton( (string) $ip );
		$b = @inet_pton( $parts[0] );
		if ( false === $a || false === $b || strlen( $a ) !== strlen( $b ) ) {
			return false;
		}
		$bits  = (int) $parts[1];
		$bytes = intdiv( $bits, 8 );
		if ( $bits < 0 || $bits > strlen( $b ) * 8 || substr( $a, 0, $bytes ) !== substr( $b, 0, $bytes ) ) {
			return false;
		}
		$rest = $bits % 8;
		if ( 0 === $rest ) {
			return true;
		}
		$mask = ( 0xFF << ( 8 - $rest ) ) & 0xFF;
		return ( ord( $a[ $bytes ] ) & $mask ) === ( ord( $b[ $bytes ] ) & $mask );
	}

	/**
	 * What per-address limits count against: an IPv4 address as it is, an IPv6 address by its /64 network (one
	 * subscriber usually holds the whole /64, so single addresses cost nothing to change).
	 */
	public static function ip_bucket( $ip ) {
		$b = @inet_pton( (string) $ip );
		if ( false === $b || 16 !== strlen( $b ) ) {
			return (string) $ip;
		}
		if ( str_repeat( "\0", 10 ) . "\xff\xff" === substr( $b, 0, 12 ) ) {
			return inet_ntop( substr( $b, 12 ) ); // an IPv4 address written as IPv6.
		}
		return inet_ntop( substr( $b, 0, 8 ) . str_repeat( "\0", 8 ) ) . '/64';
	}

	/**
	 * Fixed-window rate limit. Returns true when allowed, a WP_Error when not.
	 *
	 * The count lives in its own table (one row per bucket and caller) and every change is a
	 * single statement, so concurrent requests queue on the row lock instead of reading the
	 * same number and writing it back: a burst cannot slip past the limit.
	 */
	/** Forget the count of one bucket (a new email code starts a fresh count of tries). */
	public static function rate_reset( $bucket, $who ) {
		global $wpdb;
		$wpdb->delete( PFG_Installer::table( 'limits' ), array( 'bk' => substr( hash( 'sha256', $bucket . '|' . $who ), 0, 32 ) ), array( '%s' ) );
	}

	public static function rate_limit( $bucket, $max, $window, $who = null ) {
		global $wpdb;
		$who  = null === $who ? self::ip_bucket( self::client_ip() ) : $who;
		$key  = substr( hash( 'sha256', $bucket . '|' . $who ), 0, 32 );
		$t    = PFG_Installer::table( 'limits' );
		$now  = time();
		$max  = (int) $max;
		$win  = (int) $window;
		$hits = (int) $max;
		$sql  = "UPDATE {$t} SET hits = hits + 1 WHERE bk = %s AND expires > %d AND hits < %d"; // phpcs:ignore WordPress.DB.PreparedSQL

		// Housekeeping: a caller nobody has heard from for a day leaves no row behind.
		// (The rows the old transient limiter left in wp_options expire on their own.) // phpcs:ignore
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$t} WHERE expires < %d", $now - DAY_IN_SECONDS ) ); // phpcs:ignore

		// 1. The window is still running and there is room left: this request is counted.
		if ( 1 === (int) $wpdb->query( $wpdb->prepare( $sql, $key, $now, $hits ) ) ) { // phpcs:ignore
			return true;
		}

		$row = $wpdb->get_row( $wpdb->prepare( "SELECT hits, expires FROM {$t} WHERE bk = %s", $key ), ARRAY_A ); // phpcs:ignore
		if ( ! $row ) {
			// 2. First request from this caller: make the row (the primary key makes a
			// concurrent duplicate fail, and the loser counts into the winner's row below).
			if ( $wpdb->query( $wpdb->prepare( "INSERT INTO {$t} (bk, hits, expires) VALUES (%s, 1, %d)", $key, $now + $win ) ) ) { // phpcs:ignore
				return true;
			}
		} elseif ( (int) $row['expires'] <= $now ) {
			// 3. The window has run out: open the next one, but only while it is still
			// closed (a concurrent request may have opened it a moment ago).
			if ( 1 === (int) $wpdb->query( $wpdb->prepare( "UPDATE {$t} SET hits = 1, expires = %d WHERE bk = %s AND expires <= %d", $now + $win, $key, $now ) ) ) { // phpcs:ignore
				return true;
			}
		}

		// 4. Lost a race in 2 or 3: the row now exists with a running window, so count once more.
		if ( 1 === (int) $wpdb->query( $wpdb->prepare( $sql, $key, $now, $hits ) ) ) { // phpcs:ignore
			return true;
		}

		return new WP_Error( 'pfg_rate', 'Too many requests. Please wait a moment and try again.', array( 'status' => 429 ) );
	}

	/* ------------------------------------------------------------------ */
	/* Nonces                                                              */
	/* ------------------------------------------------------------------ */

	public static function issue_nonce() {
		global $wpdb;
		$t   = PFG_Installer::table( 'nonces' );
		$now = time();
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$t} WHERE expires < %d", $now ) ); // phpcs:ignore
		$nonce = bin2hex( random_bytes( 16 ) );
		$wpdb->insert(
			$t,
			array(
				'nonce_hash' => hash( 'sha256', $nonce ),
				'expires'    => $now + self::NONCE_TTL,
			),
			array( '%s', '%d' )
		);
		return array(
			'nonce'   => $nonce,
			'expires' => $now + self::NONCE_TTL,
		);
	}

	/**
	 * Atomically consume a nonce (deleting the row is the proof it was unused).
	 */
	public static function consume_nonce( $nonce ) {
		global $wpdb;
		$t    = PFG_Installer::table( 'nonces' );
		$rows = $wpdb->query( $wpdb->prepare( "DELETE FROM {$t} WHERE nonce_hash = %s AND expires >= %d", hash( 'sha256', $nonce ), time() ) ); // phpcs:ignore
		return 1 === (int) $rows;
	}

	/* ------------------------------------------------------------------ */
	/* Login / sessions                                                    */
	/* ------------------------------------------------------------------ */

	/**
	 * Complete a login from a signed NIP-98 event.
	 *
	 * @return array|WP_Error array( account, csrf, expires, token )
	 */
	public static function login( $event, $login_url, $kind = 'signer' ) {
		// Cheap checks first, then the nonce is spent, and only then the slow signature check (see prepare_http_auth).
		$v = PFG_Nostr::prepare_http_auth( $event, $login_url, 'POST', null );
		if ( is_wp_error( $v ) ) {
			return $v;
		}
		if ( ! self::consume_nonce( $v['nonce'] ) ) {
			return new WP_Error( 'pfg_bad_auth', 'That sign-in request has expired or was already used. Please try again.', array( 'status' => 401 ) );
		}
		$sig = PFG_Nostr::check_signature( $v['event'] );
		if ( is_wp_error( $sig ) ) {
			return $sig;
		}
		$acc = PFG_Storage::touch_account( $v['pubkey'], $kind ); // $kind only matters when the account is created.
		if ( ! $acc || 'active' !== $acc['status'] ) {
			return new WP_Error( 'pfg_blocked', 'This account is not allowed to sign in.', array( 'status' => 403 ) );
		}
		return self::create_session( $acc );
	}

	private static function create_session( $acc ) {
		global $wpdb;
		$t       = PFG_Installer::table( 'sessions' );
		$now     = time();
		$expires = $now + (int) PFG_Settings::get( 'session_hours' ) * HOUR_IN_SECONDS;
		$token   = bin2hex( random_bytes( 32 ) );
		$csrf    = bin2hex( random_bytes( 24 ) );
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$t} WHERE expires < %d", $now ) ); // phpcs:ignore
		$wpdb->insert(
			$t,
			array(
				'token_hash' => hash( 'sha256', $token ),
				'csrf_hash'  => hash( 'sha256', $csrf ),
				'account_id' => (int) $acc['id'],
				'created_at' => $now,
				'expires'    => $expires,
			),
			array( '%s', '%s', '%d', '%d', '%d' )
		);
		self::set_cookie( $token, $expires );
		return array(
			'account' => $acc,
			'csrf'    => $csrf,
			'expires' => $expires,
		);
	}

	/**
	 * End every session of an account and start one new one for this request (used when the account's key changes).
	 *
	 * @return array array( account, csrf, expires )
	 */
	public static function restart_sessions( $account_id ) {
		self::destroy_account_sessions( (int) $account_id );
		self::$session = null;
		return self::create_session( PFG_Storage::get_account( (int) $account_id ) );
	}

	private static function set_cookie( $value, $expires ) {
		if ( headers_sent() ) {
			return;
		}
		setcookie(
			self::COOKIE,
			$value,
			array(
				'expires'  => $expires,
				'path'     => '/',
				'secure'   => is_ssl(),
				'httponly' => true,
				'samesite' => 'Strict',
			)
		);
	}

	/**
	 * Load the session for this request from the cookie. Returns the session row
	 * joined with its account, or null.
	 */
	public static function load_session() {
		if ( null !== self::$session ) {
			return self::$session ? self::$session : null;
		}
		self::$session = false;
		if ( empty( $_COOKIE[ self::COOKIE ] ) || ! is_string( $_COOKIE[ self::COOKIE ] ) || ! preg_match( '/^[0-9a-f]{64}$/', $_COOKIE[ self::COOKIE ] ) ) {
			return null;
		}
		global $wpdb;
		$s   = PFG_Installer::table( 'sessions' );
		$a   = PFG_Installer::table( 'accounts' );
		$row = $wpdb->get_row( $wpdb->prepare( "SELECT s.id AS session_id, s.csrf_hash, s.expires, a.id AS account_id, a.pubkey, a.status FROM {$s} s INNER JOIN {$a} a ON a.id = s.account_id WHERE s.token_hash = %s AND s.expires >= %d", hash( 'sha256', $_COOKIE[ self::COOKIE ] ), time() ), ARRAY_A ); // phpcs:ignore
		if ( ! $row || 'active' !== $row['status'] ) {
			return null;
		}
		self::$session = $row;
		return $row;
	}

	/**
	 * Rotate the CSRF token (used by GET /me so a reloaded page can obtain it).
	 */
	public static function rotate_csrf( $session_id ) {
		global $wpdb;
		$csrf = bin2hex( random_bytes( 24 ) );
		$wpdb->update( PFG_Installer::table( 'sessions' ), array( 'csrf_hash' => hash( 'sha256', $csrf ) ), array( 'id' => (int) $session_id ), array( '%s' ), array( '%d' ) );
		return $csrf;
	}

	public static function check_csrf( $session, $header ) {
		return is_string( $header ) && preg_match( '/^[0-9a-f]{48}$/', $header ) && hash_equals( $session['csrf_hash'], hash( 'sha256', $header ) );
	}

	public static function logout( $session ) {
		global $wpdb;
		$wpdb->delete( PFG_Installer::table( 'sessions' ), array( 'id' => (int) $session['session_id'] ), array( '%d' ) );
		self::set_cookie( '', time() - DAY_IN_SECONDS );
		self::$session = null;
	}

	public static function destroy_account_sessions( $account_id ) {
		global $wpdb;
		$wpdb->delete( PFG_Installer::table( 'sessions' ), array( 'account_id' => (int) $account_id ), array( '%d' ) );
	}
}
