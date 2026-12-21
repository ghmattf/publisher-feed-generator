<?php
/**
 * A one-time code sent to a feed's contact email before a new feed can be saved (TODO 113).
 *
 * The code is 6 digits, valid for 15 minutes, can be tried 5 times and is used once. It is stored only as a keyed
 * hash, tied to the signed-in account and the address, so a code sent for one address or one account is no use for
 * another. Sending is limited per account and per address.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Verify {

	const TTL       = 900;
	const MAX_TRIES = 5;

	/* How many codes may be sent. Accounts cost nothing to make, so the per-address and whole-site caps matter most. */
	const PER_ACCOUNT_HOUR = 5;
	const PER_EMAIL_HOUR   = 5;
	const PER_IP_HOUR      = 10;
	const PER_IP_DAY       = 20;
	const SITE_DAY         = 100;

	/** Tests switch this off to create feeds without a code; it is always on in the plugin. */
	public static $required = true;

	private static function key( $account_id, $email ) {
		return 'pfg_ec_' . hash_hmac( 'sha256', (int) $account_id . '|' . strtolower( $email ), wp_salt( 'auth' ) );
	}

	private static function hash( $code, $account_id, $email ) {
		return hash_hmac( 'sha256', $code . '|' . (int) $account_id . '|' . strtolower( $email ), wp_salt( 'auth' ) );
	}

	/** Make and email a code. @return true|WP_Error */
	public static function send( $account_id, $email ) {
		$email = PFG_Storage::clean_email( $email );
		if ( '' === $email ) {
			return new WP_Error( 'pfg_bad_email', 'Enter a valid contact email address first.', array( 'status' => 400 ) );
		}
		$ip     = PFG_Auth::ip_bucket( PFG_Auth::client_ip() );
		$limits = array( // in this order: a refused request must not use up the allowance of an address or of the site.
			array( 'ecsend_ip', self::PER_IP_HOUR, HOUR_IN_SECONDS, 'ip' . $ip ),
			array( 'ecsend_ipday', self::PER_IP_DAY, DAY_IN_SECONDS, 'ip' . $ip ),
			array( 'ecsend', self::PER_ACCOUNT_HOUR, HOUR_IN_SECONDS, 'acct' . (int) $account_id ),
			array( 'ecsend', self::PER_EMAIL_HOUR, HOUR_IN_SECONDS, 'to' . $email ),
			array( 'ecsend_site', self::SITE_DAY, DAY_IN_SECONDS, 'site' ),
		);
		foreach ( $limits as $l ) {
			$rl = PFG_Auth::rate_limit( $l[0], $l[1], $l[2], $l[3] );
			if ( is_wp_error( $rl ) ) {
				return new WP_Error( 'pfg_rate', 'Too many codes have been sent. Please wait a while and try again.', array( 'status' => 429 ) );
			}
		}
		$code = str_pad( (string) random_int( 0, 999999 ), 6, '0', STR_PAD_LEFT );
		PFG_Auth::rate_reset( 'ectry', self::key( $account_id, $email ) );
		set_transient( self::key( $account_id, $email ), array( 'h' => self::hash( $code, $account_id, $email ) ), self::TTL );
		if ( ! PFG_Notify::verification_code( $email, $code ) ) {
			return new WP_Error( 'pfg_mail', 'The email could not be sent. Please check the address and try again in a little while.', array( 'status' => 502 ) );
		}
		return true;
	}

	/** Check (and use up) a code. @return true|WP_Error */
	public static function check( $account_id, $email, $code ) {
		$email = PFG_Storage::clean_email( $email );
		$code  = is_string( $code ) ? preg_replace( '/\s+/', '', $code ) : '';
		if ( '' === $code ) {
			return new WP_Error( 'pfg_email_code_required', 'We need to check your email address first. Enter the code we email to you.', array( 'status' => 403 ) );
		}
		$key = self::key( $account_id, $email );
		$rec = '' === $email ? false : get_transient( $key );
		if ( ! is_array( $rec ) || empty( $rec['h'] ) ) {
			return new WP_Error( 'pfg_email_code', 'That code has expired or was sent to a different address. Ask for a new one.', array( 'status' => 403 ) );
		}
		// Every try is counted first, in one atomic step, so parallel guesses cannot get past the limit.
		if ( is_wp_error( PFG_Auth::rate_limit( 'ectry', self::MAX_TRIES, self::TTL, $key ) ) ) {
			delete_transient( $key );
			return new WP_Error( 'pfg_email_code', 'Too many wrong tries. Ask for a new code.', array( 'status' => 403 ) );
		}
		if ( ! hash_equals( $rec['h'], self::hash( $code, $account_id, $email ) ) ) {
			return new WP_Error( 'pfg_email_code', 'That code is not right. Check it and try again.', array( 'status' => 403 ) );
		}
		delete_transient( $key ); // used once.
		return true;
	}
}
