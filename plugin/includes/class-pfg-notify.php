<?php
/**
 * Notices about hosted feeds:
 *  - an email to the feed owner (the contact email written in the feed) every time the feed file is written, and when
 *    the key of their account is upgraded;
 *  - a notice in the WordPress admin area when a feed's payment details are set or changed. Payments take effect
 *    straight away: nothing waits for approval.
 *
 * Sending is best effort: a failure to send never stops a save. To stop one address being flooded by someone who
 * types it into feeds that are not theirs, at most MAIL_MAX emails an hour go to the same address.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Notify {

	const LOG_OPTION = 'pfg_payment_notices';
	const LOG_MAX    = 50;
	const MAIL_MAX   = 10;

	/* ------------------------------------------------------------------ */
	/* Email                                                               */
	/* ------------------------------------------------------------------ */

	/** The contact email written in a feed's XML, or '' when there is none or it is not valid. */
	public static function owner_email( $xml ) {
		if ( ! preg_match( '#<itunes:email>(.*?)</itunes:email>#s', (string) $xml, $mt ) ) {
			return '';
		}
		$e = trim( html_entity_decode( $mt[1], ENT_QUOTES, 'UTF-8' ) );
		return function_exists( 'is_email' ) && is_email( $e ) ? $e : '';
	}

	private static function site_name() {
		$n = function_exists( 'wp_specialchars_decode' ) ? wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ) : get_bloginfo( 'name' );
		return preg_replace( '/[\r\n]+/', ' ', (string) $n );
	}

	private static function send( $to, $subject, $body ) {
		if ( ! function_exists( 'wp_mail' ) || '' === $to ) {
			return false;
		}
		if ( is_wp_error( PFG_Auth::rate_limit( 'mail', self::MAIL_MAX, HOUR_IN_SECONDS, 'mail' . strtolower( $to ) ) ) ) {
			return false;
		}
		return (bool) wp_mail( $to, $subject, $body );
	}

	/**
	 * A feed file was written: tell the owner.
	 *
	 * @param string $slug  Feed name.
	 * @param string $xml   The XML that was written.
	 * @param string $event 'created', 'updated' or 'restored'.
	 */
	public static function feed_written( $slug, $xml, $event = 'updated' ) {
		$to = self::owner_email( $xml );
		if ( '' === $to ) {
			return false;
		}
		$site  = self::site_name();
		$verbs = array( 'created' => 'was created', 'restored' => 'was put back online', 'updated' => 'was updated' );
		$verb  = isset( $verbs[ $event ] ) ? $verbs[ $event ] : $verbs['updated'];
		$url   = PFG_Storage::feed_url( $slug );
		$body  = sprintf( "Your publisher feed \"%s\" %s on %s.\n\nFeed address: %s\nWhen: %s UTC\n\n", $slug, $verb, $site, $url, gmdate( 'Y-m-d H:i' ) )
			. "If you did this, there is nothing to do.\n"
			. "If you did not, someone else may have access to your sign-in key. Please contact the site owner at " . home_url() . " straight away.\n"
			. "You get this email because your address is the contact email in the feed.\n";
		return self::send( $to, sprintf( '[%s] Your publisher feed "%s" %s', $site, $slug, $verb ), $body );
	}

	/** The key of an account was upgraded to a signer key: tell the contact address of each of its feeds. */
	public static function account_upgraded( $account_id ) {
		$sent = array();
		foreach ( (array) PFG_Storage::list_feeds_for_account( (int) $account_id ) as $f ) {
			if ( 'deleted' === $f['status'] ) {
				continue;
			}
			$m  = PFG_Storage::decode_model( $f );
			$to = isset( $m['ownerEmail'] ) ? trim( (string) $m['ownerEmail'] ) : '';
			if ( '' === $to || ! is_email( $to ) || isset( $sent[ strtolower( $to ) ] ) ) {
				continue;
			}
			$sent[ strtolower( $to ) ] = true;
			$site = self::site_name();
			$body = sprintf( "The sign-in key for your account on %s was upgraded to a signer key. Payment settings can now be changed with the new key.\n\nWhen: %s UTC\n\n", $site, gmdate( 'Y-m-d H:i' ) )
				. "If you did this, there is nothing to do.\n"
				. "If you did not, someone else has access to your account. Please contact the site owner at " . home_url() . " straight away.\n"
				. "You get this email because your address is the contact email in one of the account's feeds.\n";
			self::send( $to, sprintf( '[%s] The sign-in key for your feed account was upgraded', $site ), $body );
		}
	}

	/* ------------------------------------------------------------------ */
	/* Admin notice                                                        */
	/* ------------------------------------------------------------------ */

	/** Record that a feed's payment details were set ('set') or changed ('changed'). */
	public static function payments_changed( $feed, $how ) {
		$acc  = isset( $feed['account_id'] ) ? PFG_Storage::get_account( (int) $feed['account_id'] ) : null;
		$npub = $acc ? PFG_Nostr::npub_encode( (string) $acc['pubkey'] ) : '';
		$log  = get_option( self::LOG_OPTION, array() );
		$log  = is_array( $log ) ? $log : array();
		$log[] = array(
			'time' => time(),
			'id'   => isset( $feed['id'] ) ? (int) $feed['id'] : 0,
			'slug' => (string) $feed['slug'],
			'how'  => 'set' === $how ? 'set' : 'changed',
			'npub' => (string) $npub,
		);
		update_option( self::LOG_OPTION, array_slice( $log, -self::LOG_MAX ), false );
	}

	public static function pending_notices() {
		$log = get_option( self::LOG_OPTION, array() );
		return is_array( $log ) ? $log : array();
	}

	public static function dismiss_all() {
		delete_option( self::LOG_OPTION );
	}

	/** admin_notices: shown to administrators on every admin screen until dismissed. */
	public static function admin_notice() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$log = self::pending_notices();
		if ( ! $log ) {
			return;
		}
		$rows = array_slice( array_reverse( $log ), 0, 10 );
		echo '<div class="notice notice-warning"><p><strong>Publisher Feeds: payment details were changed on hosted feeds.</strong> They are live; nothing is held for approval.</p><ul style="list-style:disc;margin-left:20px">';
		foreach ( $rows as $e ) {
			$who = $e['npub'] ? substr( $e['npub'], 0, 12 ) . '…' . substr( $e['npub'], -6 ) : 'unknown owner';
			echo '<li>' . esc_html( wp_date( 'Y-m-d H:i', (int) $e['time'] ) . ' · ' . $e['slug'] . ' · ' . ( 'set' === $e['how'] ? 'payments set' : 'payments changed' ) . ' · ' . $who ) . '</li>';
		}
		if ( count( $log ) > count( $rows ) ) {
			echo '<li>and ' . (int) ( count( $log ) - count( $rows ) ) . ' earlier</li>';
		}
		echo '</ul><form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '"><input type="hidden" name="action" value="pfg_dismiss_payments" />';
		wp_nonce_field( 'pfg_dismiss_payments' );
		echo '<p><button class="button button-small">Dismiss</button></p></form></div>';
	}

	public static function handle_dismiss() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Not allowed.', 403 );
		}
		check_admin_referer( 'pfg_dismiss_payments' );
		self::dismiss_all();
		wp_safe_redirect( wp_get_referer() ? wp_get_referer() : admin_url() );
		exit;
	}
}
