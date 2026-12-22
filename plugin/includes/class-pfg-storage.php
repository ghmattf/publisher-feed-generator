<?php
/**
 * Database access and feed-file writing for hosted feeds.
 *
 * @package Publisher_Feed_Generator
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class PFG_Storage {

	/** Slugs that can never be claimed. */
	public static function reserved_slugs() {
		return array( 'admin', 'api', 'feed', 'feeds', 'index', 'music', 'phafe', 'publishers', 'rss', 'test', 'wp-admin', 'wp-content', 'wp-json', 'www' );
	}

	public static function slug_error( $slug ) {
		if ( ! preg_match( '/^[a-z0-9][a-z0-9_-]{2,39}$/', $slug ) ) {
			return 'The feed name must be 3-40 characters: lowercase letters, numbers, "-" and "_".';
		}
		if ( in_array( $slug, self::reserved_slugs(), true ) ) {
			return 'That feed name is reserved. Please choose another.';
		}
		return '';
	}

	/**
	 * Is this feed name usable for a new feed? A real check, not just the reserved list: it must not be reserved,
	 * not be in the database (a feed or a deleted feed that keeps its name), not match a feed address already
	 * used, and no folder or file of that name may exist on disk (in the feed folder or a recorded legacy folder).
	 */
	public static function slug_is_free( $slug ) {
		if ( self::slug_error( $slug ) ) {
			return false;
		}
		if ( self::slug_or_guid_taken( $slug, PFG_Feed::guid_for_url( self::feed_url( $slug ) ) ) ) {
			return false;
		}
		$map = self::legacy_map();
		if ( isset( $map[ $slug ] ) ) {
			return false;
		}
		foreach ( array( self::DIR, self::OLD_DIR ) as $d ) {
			$dir = wp_normalize_path( WP_CONTENT_DIR ) . '/' . $d . '/' . $slug;
			if ( file_exists( $dir ) || file_exists( $dir . '.xml' ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * The first free feed name starting from `$slug`: test, test1, test2 ... (the base is shortened if the number
	 * would make the name longer than 40 characters). Returns '' if the name is not well formed or none is free.
	 */
	public static function available_slug( $slug ) {
		if ( ! preg_match( '/^[a-z0-9][a-z0-9_-]{2,39}$/', $slug ) ) {
			return '';
		}
		for ( $n = 0; $n <= 500; $n++ ) {
			$suffix    = 0 === $n ? '' : (string) $n;
			$candidate = substr( $slug, 0, 40 - strlen( $suffix ) ) . $suffix;
			if ( self::slug_is_free( $candidate ) ) {
				return $candidate;
			}
		}
		return '';
	}

	/* ------------------------------------------------------------------ */
	/* Paths                                                               */
	/* ------------------------------------------------------------------ */

	/** Folder (inside wp-content) that holds every new hosted feed (since 0.11.0; TODO 143). */
	const DIR = 'pfeeds';

	/** Folder used before that. A feed already in it stays there: its address may be registered with podcast apps. */
	const OLD_DIR = 'pubfeeds';

	const OLD_OPTION = 'pfg_pubfeeds_slugs';

	/** Profile pictures (TODO 150): one per account, a JPEG kept in pfeeds/img/. */
	const PIC_DIR       = 'img';
	const PIC_MAX_BYTES = 3145728; // 3 MB.
	const PIC_SIZE      = 1000;    // pixels, each side.
	const PIC_MAX_PIXELS = 25000000; // refuse a picture that would need too much memory to open.

	/** Can this server make profile pictures? (It needs PHP's image library, GD.) */
	public static function pictures_available() {
		return function_exists( 'imagecreatefromstring' ) && function_exists( 'imagecreatetruecolor' ) && function_exists( 'imagejpeg' );
	}

	/** Where an account's profile picture lives: array( dir, file, url ). The name cannot be guessed from the account number. */
	public static function picture_path( $account_id ) {
		$name = 'pic-' . substr( hash_hmac( 'sha256', 'pic|' . (int) $account_id, wp_salt( 'auth' ) ), 0, 20 ) . '.jpg';
		$dir  = wp_normalize_path( WP_CONTENT_DIR ) . '/' . self::DIR . '/' . self::PIC_DIR;
		return array(
			'dir'  => $dir,
			'file' => $dir . '/' . $name,
			'url'  => trailingslashit( content_url( self::DIR . '/' . self::PIC_DIR ) ) . $name,
		);
	}

	/**
	 * Make a profile picture from uploaded bytes and keep it, replacing the account's earlier one (same file, same address).
	 * JPEG, PNG or WebP up to 3 MB. The picture is cut to a square from the middle, cut down to 1000 pixels, and saved
	 * again as a JPEG, so nothing hidden in the original file (location, scripts) is kept.
	 *
	 * @return string|WP_Error The picture's address.
	 */
	public static function save_picture( $account_id, $bytes ) {
		if ( ! self::pictures_available() ) {
			return new WP_Error( 'pfg_pic_unavailable', 'This site cannot process pictures (the PHP image library is missing). Paste a picture address instead.', array( 'status' => 501 ) );
		}
		if ( ! is_string( $bytes ) || '' === $bytes ) {
			return new WP_Error( 'pfg_pic_bad', 'Choose a picture to upload.', array( 'status' => 400 ) );
		}
		if ( strlen( $bytes ) > self::PIC_MAX_BYTES ) {
			return new WP_Error( 'pfg_pic_big', 'That picture is larger than 3 MB. Choose a smaller one.', array( 'status' => 413 ) );
		}
		$info = @getimagesizefromstring( $bytes ); // phpcs:ignore
		$ok   = array( IMAGETYPE_JPEG, IMAGETYPE_PNG, defined( 'IMAGETYPE_WEBP' ) ? IMAGETYPE_WEBP : -1 );
		if ( ! is_array( $info ) || ! in_array( $info[2], $ok, true ) ) {
			return new WP_Error( 'pfg_pic_type', 'Use a JPG, PNG or WebP picture.', array( 'status' => 415 ) );
		}
		$w = (int) $info[0];
		$h = (int) $info[1];
		if ( $w < 1 || $h < 1 || $w * $h > self::PIC_MAX_PIXELS ) {
			return new WP_Error( 'pfg_pic_big', 'That picture has too many pixels. Choose a smaller one.', array( 'status' => 413 ) );
		}
		$src = @imagecreatefromstring( $bytes ); // phpcs:ignore
		if ( ! $src ) {
			return new WP_Error( 'pfg_pic_bad', 'That picture could not be read. Try another one.', array( 'status' => 422 ) );
		}
		$side = min( $w, $h ); // a square from the middle
		$out  = min( self::PIC_SIZE, $side );
		$dst  = imagecreatetruecolor( $out, $out );
		imagefill( $dst, 0, 0, imagecolorallocate( $dst, 255, 255, 255 ) ); // see-through parts become white
		imagecopyresampled( $dst, $src, 0, 0, (int) floor( ( $w - $side ) / 2 ), (int) floor( ( $h - $side ) / 2 ), $out, $out, $side, $side );
		ob_start();
		imagejpeg( $dst, null, 88 );
		$jpeg = (string) ob_get_clean();
		imagedestroy( $src );
		imagedestroy( $dst );
		$p = self::picture_path( $account_id );
		if ( '' === $jpeg || ! wp_mkdir_p( $p['dir'] ) ) {
			return new WP_Error( 'pfg_pic_write', 'The server could not save the picture.', array( 'status' => 500 ) );
		}
		if ( ! file_exists( $p['dir'] . '/index.html' ) ) {
			@file_put_contents( $p['dir'] . '/index.html', '' ); // phpcs:ignore -- stops directory listing.
		}
		$tmp = tempnam( $p['dir'], '.pfg' );
		if ( false === $tmp || false === file_put_contents( $tmp, $jpeg ) ) { // phpcs:ignore
			return new WP_Error( 'pfg_pic_write', 'The server could not save the picture.', array( 'status' => 500 ) );
		}
		@chmod( $tmp, 0644 ); // phpcs:ignore
		if ( ! @rename( $tmp, $p['file'] ) ) { // phpcs:ignore
			@unlink( $tmp ); // phpcs:ignore
			return new WP_Error( 'pfg_pic_write', 'The server could not save the picture.', array( 'status' => 500 ) );
		}
		return $p['url'];
	}

	/** Remove an account's profile picture, if it has one. */
	public static function delete_picture( $account_id ) {
		$p = self::picture_path( $account_id );
		if ( file_exists( $p['file'] ) ) {
			@unlink( $p['file'] ); // phpcs:ignore
		}
	}

	/** Slugs of the feeds that were made before the pfeeds folder existed, and so live in pubfeeds. */
	private static function old_dir_slugs() {
		$o = get_option( self::OLD_OPTION );
		return is_array( $o ) ? $o : array();
	}

	/** Called once when upgrading from a version that wrote feeds to pubfeeds: remember them so they never move. */
	public static function record_pubfeeds() {
		global $wpdb;
		$t     = PFG_Installer::table( 'feeds' );
		$slugs = array_column( (array) $wpdb->get_results( "SELECT slug FROM {$t}", ARRAY_A ), 'slug' ); // phpcs:ignore
		$slugs = array_values( array_diff( $slugs, array_keys( self::legacy_map() ) ) );
		update_option( self::OLD_OPTION, $slugs, false );
	}

	/** Which folder (below wp-content) holds this feed: the old one for a feed made before pfeeds, otherwise the new one. */
	private static function dir_for( $slug ) {
		if ( in_array( $slug, self::old_dir_slugs(), true ) ) {
			return self::OLD_DIR;
		}
		$old = wp_normalize_path( WP_CONTENT_DIR ) . '/' . self::OLD_DIR . '/' . $slug;
		return ( file_exists( $old . '.xml' ) || is_dir( $old ) ) ? self::OLD_DIR : self::DIR;
	}

	const LEGACY_OPTION = 'pfg_legacy_feeds';

	/**
	 * Folder (below uploads) of a feed made before /wp-content/pubfeeds/
	 * existed, or '' for any other feed. Such feeds are never moved: their URL
	 * may already be registered with podcast apps and directories.
	 */
	private static function legacy_map() {
		$l = get_option( self::LEGACY_OPTION );
		if ( ! is_array( $l ) ) {
			return array();
		}
		$map = isset( $l['map'] ) && is_array( $l['map'] ) ? $l['map'] : array();
		if ( ! empty( $l['subdir'] ) && ! empty( $l['slugs'] ) ) { // first (0.5.x) shape: one folder for many feeds.
			foreach ( (array) $l['slugs'] as $sl ) {
				if ( ! isset( $map[ $sl ] ) ) {
					$map[ $sl ] = $l['subdir'];
				}
			}
		}
		return $map;
	}

	private static function legacy_subdir( $slug ) {
		$map = self::legacy_map();
		return isset( $map[ $slug ] ) ? (string) $map[ $slug ] : '';
	}

	private static function add_legacy( $slug, $subdir ) {
		$map          = self::legacy_map();
		$map[ $slug ] = $subdir;
		update_option( self::LEGACY_OPTION, array( 'map' => $map ), false );
	}

	/**
	 * Called once when upgrading from a version that saved feeds in uploads:
	 * remember which feeds live there so they stay where they are.
	 */
	public static function record_legacy_feeds() {
		global $wpdb;
		$t     = PFG_Installer::table( 'feeds' );
		$slugs = array_column( (array) $wpdb->get_results( "SELECT slug FROM {$t}", ARRAY_A ), 'slug' ); // phpcs:ignore
		if ( ! $slugs ) {
			return;
		}
		$opt    = get_option( PFG_Settings::OPTION );
		$subdir = is_array( $opt ) && isset( $opt['feed_subdir'] ) ? trim( (string) $opt['feed_subdir'], " \t\n\r\0\x0B/" ) : 'rssfeed/publishers';
		if ( ! preg_match( '#^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+){0,3}$#', $subdir ) ) {
			$subdir = 'rssfeed/publishers';
		}
		update_option( self::LEGACY_OPTION, array( 'subdir' => $subdir, 'slugs' => array_values( $slugs ) ), false );
	}

	/**
	 * Does this feed have a folder of its own (pubfeeds/{slug}/{slug}.xml)? That was the layout until 0.9.3;
	 * such a feed stays where it is because its address may already be registered with podcast apps and
	 * directories. Anything else is written straight into the feed folder.
	 */
	private static function in_own_folder( $slug ) {
		return is_dir( wp_normalize_path( WP_CONTENT_DIR ) . '/' . self::dir_for( $slug ) . '/' . $slug );
	}

	public static function feed_url( $slug ) {
		$legacy = self::legacy_subdir( $slug );
		if ( '' !== $legacy ) {
			$u = wp_get_upload_dir();
			return trailingslashit( $u['baseurl'] ) . $legacy . '/' . $slug . '/' . $slug . '.xml';
		}
		if ( self::in_own_folder( $slug ) ) {
			return trailingslashit( content_url( self::dir_for( $slug ) ) ) . $slug . '/' . $slug . '.xml';
		}
		return trailingslashit( content_url( self::dir_for( $slug ) ) ) . $slug . '.xml';
	}

	/** Public base URL of the feed folder for new feeds, with a trailing slash. */
	public static function base_url() {
		return trailingslashit( content_url( self::DIR ) );
	}

	/**
	 * Absolute file path for a slug, or false if the slug is not allowed.
	 * The feed folder is created on demand when a feed is written; a new feed is written straight into it
	 * (pubfeeds/{slug}.xml) and only a feed that already has a folder of its own keeps that layout.
	 */
	public static function feed_path( $slug ) {
		if ( self::slug_error( $slug ) ) {
			return false;
		}
		$legacy = self::legacy_subdir( $slug );
		if ( '' !== $legacy ) {
			$u    = wp_get_upload_dir();
			$base = wp_normalize_path( $u['basedir'] );
			$dir  = $base . '/' . $legacy . '/' . $slug;
		} else {
			$base = wp_normalize_path( WP_CONTENT_DIR ) . '/' . self::dir_for( $slug );
			$dir  = self::in_own_folder( $slug ) ? $base . '/' . $slug : $base;
		}
		return array(
			'dir'    => $dir,
			'file'   => $dir . '/' . $slug . '.xml',
			'base'   => $base,
			'legacy' => '' !== $legacy,
			'flat'   => '' === $legacy && $dir === $base, // written straight into the feed folder
		);
	}

	/**
	 * Write the feed XML atomically. Returns true or a WP_Error.
	 */
	public static function write_file( $slug, $xml, $event = 'updated' ) {
		$p = self::feed_path( $slug );
		if ( ! $p ) {
			return new WP_Error( 'pfg_path', 'Invalid feed path.', array( 'status' => 400 ) );
		}
		if ( ! wp_mkdir_p( $p['base'] ) || ! wp_mkdir_p( $p['dir'] ) ) {
			return new WP_Error( 'pfg_mkdir', 'The server could not create the feed folder.', array( 'status' => 500 ) );
		}
		$real_dir  = realpath( $p['dir'] );
		$real_base = realpath( $p['base'] );
		if ( false === $real_dir || false === $real_base || 0 !== strpos( wp_normalize_path( $real_dir ) . '/', wp_normalize_path( $real_base ) . '/' ) ) {
			return new WP_Error( 'pfg_path', 'Invalid feed path.', array( 'status' => 400 ) );
		}
		$index = $real_base . '/index.html';
		if ( empty( $p['legacy'] ) && ! file_exists( $index ) ) {
			@file_put_contents( $index, '' ); // phpcs:ignore -- stops directory listing.
		}
		$tmp = tempnam( $real_dir, '.pfg' );
		if ( false === $tmp ) {
			return new WP_Error( 'pfg_write', 'The server could not write the feed file.', array( 'status' => 500 ) );
		}
		if ( false === file_put_contents( $tmp, $xml ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions
			@unlink( $tmp ); // phpcs:ignore
			return new WP_Error( 'pfg_write', 'The server could not write the feed file.', array( 'status' => 500 ) );
		}
		@chmod( $tmp, 0644 ); // phpcs:ignore
		if ( ! @rename( $tmp, $real_dir . '/' . $slug . '.xml' ) ) { // phpcs:ignore
			@unlink( $tmp ); // phpcs:ignore
			return new WP_Error( 'pfg_write', 'The server could not write the feed file.', array( 'status' => 500 ) );
		}
		self::sweep_temp_files( $real_dir );
		PFG_Notify::feed_written( $slug, $xml, $event ); // the owner is told every time the file is written.
		return true;
	}

	/**
	 * Remove temp files (.pfg...) that an interrupted write left in a feed's folder. Done on every write, so no scheduled
	 * task is needed. Only files older than an hour go: a write in progress is never touched.
	 */
	public static function sweep_temp_files( $dir, $max_age = 3600 ) {
		$files = glob( rtrim( $dir, '/' ) . '/.pfg*' );
		if ( ! is_array( $files ) ) {
			return 0;
		}
		$n = 0;
		foreach ( $files as $f ) {
			if ( is_file( $f ) && ! is_link( $f ) && filemtime( $f ) < time() - $max_age && @unlink( $f ) ) { // phpcs:ignore
				++$n;
			}
		}
		return $n;
	}

	public static function delete_file( $slug ) {
		$p = self::feed_path( $slug );
		if ( $p && file_exists( $p['file'] ) ) {
			@unlink( $p['file'] ); // phpcs:ignore
		}
	}

	/* ------------------------------------------------------------------ */
	/* Suspended feeds: the file is moved out of public view, not deleted */
	/* ------------------------------------------------------------------ */

	/** Folder that holds the files of suspended feeds. Closed to web access, and the file names cannot be guessed. */
	private static function quarantine_path( $slug ) {
		$dir  = wp_normalize_path( WP_CONTENT_DIR ) . '/pubfeeds-suspended';
		$salt = function_exists( 'wp_salt' ) ? wp_salt( 'auth' ) : 'pfg';
		return array(
			'dir'  => $dir,
			'file' => $dir . '/' . $slug . '-' . substr( hash_hmac( 'sha256', $slug, $salt ), 0, 16 ) . '.xml',
		);
	}

	/** Take a feed offline but keep its file, so it can be put back exactly as it was. */
	public static function suspend_feed( $feed ) {
		$p = self::feed_path( $feed['slug'] );
		if ( $p && file_exists( $p['file'] ) ) {
			$q = self::quarantine_path( $feed['slug'] );
			if ( wp_mkdir_p( $q['dir'] ) ) {
				if ( ! file_exists( $q['dir'] . '/index.html' ) ) {
					@file_put_contents( $q['dir'] . '/index.html', '' ); // phpcs:ignore
				}
				if ( ! file_exists( $q['dir'] . '/.htaccess' ) ) {
					@file_put_contents( $q['dir'] . "/.htaccess", "Require all denied\nDeny from all\n" ); // phpcs:ignore
				}
				if ( ! @rename( $p['file'], $q['file'] ) ) { // phpcs:ignore
					@copy( $p['file'], $q['file'] ); // phpcs:ignore
					@unlink( $p['file'] ); // phpcs:ignore
				}
			} else {
				self::delete_file( $feed['slug'] ); // could not make the folder: still take it offline; unsuspending rebuilds it from the saved settings.
			}
		}
		self::set_feed_status( (int) $feed['id'], 'suspended' );
	}

	/**
	 * Put a suspended (or waiting for approval) feed back online. The file kept at suspension is put back as it
	 * was; if there is none, the file is rebuilt from the saved settings. Returns true or a WP_Error.
	 */
	public static function unsuspend_feed( $feed ) {
		$q = self::quarantine_path( $feed['slug'] );
		$p = self::feed_path( $feed['slug'] );
		if ( $p && file_exists( $q['file'] ) ) {
			$xml = file_get_contents( $q['file'] ); // phpcs:ignore
			if ( false !== $xml && '' !== $xml ) {
				$res = self::write_file( $feed['slug'], $xml, 'restored' );
				if ( is_wp_error( $res ) ) {
					return $res;
				}
				@unlink( $q['file'] ); // phpcs:ignore
				self::set_feed_status( (int) $feed['id'], 'published' );
				return true;
			}
		}
		$model = self::decode_model( $feed );
		if ( ! empty( $model['adopted'] ) ) { // the original file is still in place and untouched.
			self::set_feed_status( (int) $feed['id'], 'published' );
			return true;
		}
		$res = $model ? self::publish( $feed, $model ) : new WP_Error( 'pfg_nodata', 'No data' );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		self::set_feed_status( (int) $feed['id'], 'published' );
		return true;
	}

	/* ------------------------------------------------------------------ */
	/* Accounts                                                            */
	/* ------------------------------------------------------------------ */

	public static function get_account_by_pubkey( $pubkey ) {
		global $wpdb;
		$t = PFG_Installer::table( 'accounts' );
		return $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t} WHERE pubkey = %s", $pubkey ), ARRAY_A ); // phpcs:ignore
	}

	public static function get_account( $id ) {
		global $wpdb;
		$t = PFG_Installer::table( 'accounts' );
		return $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore
	}

	/** Accounts whose key lives in the person's browser ('browser') cannot change payments. Others are 'signer'. */
	public static function touch_account( $pubkey, $kind = 'signer' ) {
		global $wpdb;
		$t   = PFG_Installer::table( 'accounts' );
		$now = time();
		$acc = self::get_account_by_pubkey( $pubkey );
		if ( ! $acc ) {
			$wpdb->insert(
				$t,
				array(
					'pubkey'     => $pubkey,
					'status'     => 'active',
					'kind'       => 'browser' === $kind ? 'browser' : 'signer',
					'created_at' => $now,
					'last_login' => $now,
				),
				array( '%s', '%s', '%s', '%d', '%d' )
			);
			return self::get_account_by_pubkey( $pubkey );
		}
		$wpdb->update( $t, array( 'last_login' => $now ), array( 'id' => (int) $acc['id'] ), array( '%d' ), array( '%d' ) );
		return $acc;
	}

	/**
	 * Point an account at a new key (the two-key move). Feeds, GUIDs and URLs stay as they are because feeds belong
	 * to the account, not to the key. The account becomes a normal signer account, so payments unlock.
	 */
	public static function change_account_key( $id, $new_pubkey ) {
		global $wpdb;
		return false !== $wpdb->update( PFG_Installer::table( 'accounts' ), array( 'pubkey' => $new_pubkey, 'kind' => 'signer' ), array( 'id' => (int) $id ), array( '%s', '%s' ), array( '%d' ) );
	}

	/** Delete an account that owns no feeds, with its sessions. */
	public static function delete_empty_account( $id ) {
		global $wpdb;
		if ( self::count_feeds_for_account( (int) $id ) > 0 ) {
			return false;
		}
		PFG_Auth::destroy_account_sessions( (int) $id );
		$wpdb->delete( PFG_Installer::table( 'accounts' ), array( 'id' => (int) $id ), array( '%d' ) );
		return true;
	}

	/** Give a feed to another account. The file, URL and GUID do not change. */
	public static function reassign_feed( $feed_id, $account_id ) {
		global $wpdb;
		return false !== $wpdb->update( PFG_Installer::table( 'feeds' ), array( 'account_id' => (int) $account_id ), array( 'id' => (int) $feed_id ), array( '%d' ), array( '%d' ) );
	}

	public static function set_account_status( $id, $status ) {
		global $wpdb;
		$wpdb->update( PFG_Installer::table( 'accounts' ), array( 'status' => $status ), array( 'id' => (int) $id ), array( '%s' ), array( '%d' ) );
	}

	/* ------------------------------------------------------------------ */
	/* Feeds                                                               */
	/* ------------------------------------------------------------------ */

	public static function get_feed( $id ) {
		global $wpdb;
		$t = PFG_Installer::table( 'feeds' );
		return $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$t} WHERE id = %d", $id ), ARRAY_A ); // phpcs:ignore
	}

	public static function slug_or_guid_taken( $slug, $guid ) {
		global $wpdb;
		$t = PFG_Installer::table( 'feeds' );
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$t} WHERE slug = %s OR guid = %s", $slug, $guid ) ) > 0; // phpcs:ignore
	}

	public static function count_feeds_for_account( $account_id ) {
		global $wpdb;
		$t = PFG_Installer::table( 'feeds' );
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$t} WHERE account_id = %d AND status <> 'deleted'", $account_id ) ); // phpcs:ignore
	}

	public static function list_feeds_for_account( $account_id ) {
		global $wpdb;
		$t = PFG_Installer::table( 'feeds' );
		return $wpdb->get_results( $wpdb->prepare( "SELECT id, slug, guid, title, status, created_at, updated_at, moved_at, data FROM {$t} WHERE account_id = %d AND status <> 'deleted' ORDER BY id ASC", $account_id ), ARRAY_A ); // phpcs:ignore
	}

	public static function list_all_feeds() {
		global $wpdb;
		$f = PFG_Installer::table( 'feeds' );
		$a = PFG_Installer::table( 'accounts' );
		return $wpdb->get_results( "SELECT f.id, f.slug, f.guid, f.title, f.status, f.created_at, f.updated_at, f.moved_at, f.owner_email, f.key_kind, f.data, f.account_id, a.pubkey, a.status AS account_status FROM {$f} f LEFT JOIN {$a} a ON a.id = f.account_id ORDER BY f.id DESC LIMIT 500", ARRAY_A ); // phpcs:ignore
	}

	/** Record that a feed was moved to a new address (the time it was moved). */
	public static function set_moved_at( $id, $when ) {
		global $wpdb;
		return false !== $wpdb->update( PFG_Installer::table( 'feeds' ), array( 'moved_at' => (int) $when ), array( 'id' => (int) $id ), array( '%d' ), array( '%d' ) );
	}

	/** Feeds that were moved more than `keep_moved_days` days ago, so the admin can delete them. */
	public static function moved_ready_to_delete() {
		$cutoff = time() - (int) PFG_Settings::get( 'keep_moved_days' ) * DAY_IN_SECONDS;
		$out    = array();
		foreach ( (array) self::list_all_feeds() as $f ) {
			if ( 'deleted' !== $f['status'] && (int) $f['moved_at'] > 0 && (int) $f['moved_at'] < $cutoff ) {
				$out[] = $f;
			}
		}
		return $out;
	}

	public static function insert_feed( $account_id, $slug, $guid, $model, $status ) {
		global $wpdb;
		$now = time();
		$ok  = $wpdb->insert(
			PFG_Installer::table( 'feeds' ),
			array(
				'account_id' => $account_id,
				'slug'       => $slug,
				'guid'       => $guid,
				'title'      => mb_substr( $model['title'], 0, 200 ),
				'status'     => $status,
				'data'       => wp_json_encode( $model ),
				'created_at' => $now,
				'updated_at' => $now,
				'owner_email' => self::clean_email( isset( $model['ownerEmail'] ) ? $model['ownerEmail'] : '' ),
				'key_kind'   => self::account_kind( (int) $account_id ),
			),
			array( '%d', '%s', '%s', '%s', '%s', '%s', '%d', '%d', '%s', '%s' )
		);
		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/** A contact address for the admin list and for finding a feed by its owner: lower case, or '' if it is not an address. */
	public static function clean_email( $e ) {
		$e = strtolower( trim( (string) $e ) );
		return PFG_Feed::is_email_address( $e ) ? $e : '';
	}

	/** 'browser' (a key kept in the browser), 'signer' (a signer app or extension) or '' when the account is not known. */
	public static function account_kind( $account_id ) {
		$acc = $account_id ? self::get_account( (int) $account_id ) : null;
		return $acc && ! empty( $acc['kind'] ) ? (string) $acc['kind'] : '';
	}

	/** Saving a feed records its contact address and the kind of key its account uses (old feeds fill in when re-saved). */
	public static function update_feed_data( $id, $model ) {
		global $wpdb;
		$row = self::get_feed( (int) $id );
		return false !== $wpdb->update(
			PFG_Installer::table( 'feeds' ),
			array(
				'title'       => mb_substr( $model['title'], 0, 200 ),
				'data'        => wp_json_encode( $model ),
				'updated_at'  => time(),
				'owner_email' => self::clean_email( isset( $model['ownerEmail'] ) ? $model['ownerEmail'] : '' ),
				'key_kind'    => self::account_kind( $row ? (int) $row['account_id'] : 0 ),
			),
			array( 'id' => (int) $id ),
			array( '%s', '%s', '%d', '%s', '%s' ),
			array( '%d' )
		);
	}

	/** An account's key kind changed (browser key upgraded to a signer): feeds that already record it follow. */
	public static function set_key_kind_for_account( $account_id, $kind ) {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( 'UPDATE ' . PFG_Installer::table( 'feeds' ) . " SET key_kind = %s WHERE account_id = %d AND key_kind <> ''", $kind, (int) $account_id ) ); // phpcs:ignore
	}

	public static function set_feed_status( $id, $status ) {
		global $wpdb;
		$wpdb->update( PFG_Installer::table( 'feeds' ), array( 'status' => $status, 'updated_at' => time() ), array( 'id' => (int) $id ), array( '%s', '%d' ), array( '%d' ) );
	}

	/**
	 * Soft delete: drop the data and file but keep the row so the slug (and so the GUID) cannot be reused by someone else.
	 */
	public static function tombstone_feed( $feed ) {
		global $wpdb;
		$was_live = isset( $feed['status'] ) && 'deleted' !== $feed['status'];
		self::delete_file( $feed['slug'] );
		$q = self::quarantine_path( $feed['slug'] );
		if ( file_exists( $q['file'] ) ) {
			@unlink( $q['file'] ); // phpcs:ignore -- deleting is final: the kept copy goes too.
		}
		$wpdb->update(
			PFG_Installer::table( 'feeds' ),
			array(
				'status'     => 'deleted',
				'data'       => '{}',
				'title'      => '',
				'updated_at' => time(),
			),
			array( 'id' => (int) $feed['id'] ),
			array( '%s', '%s', '%s', '%d' ),
			array( '%d' )
		);
		if ( ! empty( $feed['account_id'] ) && 0 === self::count_feeds_for_account( (int) $feed['account_id'] ) ) {
			self::delete_picture( (int) $feed['account_id'] ); // the picture goes with the feed (TODO 150).
		}
		if ( $was_live ) {
			PFG_Notify::feed_deleted( $feed ); // the row passed in still holds the contact email
		}
	}

	/**
	 * Wipe a deleted feed from the table entirely (admin action). Only feeds already marked deleted can be purged.
	 * The name becomes free to use again.
	 *
	 * @return bool
	 */
	public static function purge_feed( $feed ) {
		global $wpdb;
		if ( ! is_array( $feed ) || empty( $feed['id'] ) || 'deleted' !== $feed['status'] ) {
			return false;
		}
		self::delete_file( $feed['slug'] ); // normally already gone; make sure nothing is left behind.
		$q = self::quarantine_path( $feed['slug'] );
		if ( file_exists( $q['file'] ) ) {
			@unlink( $q['file'] ); // phpcs:ignore
		}
		$p = self::feed_path( $feed['slug'] );
		if ( $p && '' === self::legacy_subdir( $feed['slug'] ) && empty( $p['flat'] ) && is_dir( $p['dir'] ) ) {
			foreach ( array( 'index.html', 'index.php' ) as $idx ) { // only the guard files we may have written; a folder with anything else is left alone.
				if ( file_exists( $p['dir'] . '/' . $idx ) ) {
					@unlink( $p['dir'] . '/' . $idx ); // phpcs:ignore
				}
			}
			@rmdir( $p['dir'] ); // phpcs:ignore -- fails harmlessly if the folder is not empty.
		}
		return false !== $wpdb->delete( PFG_Installer::table( 'feeds' ), array( 'id' => (int) $feed['id'] ), array( '%d' ) );
	}

	/** True for a feed taken over from an existing file that has not been saved from the editor yet. */
	public static function is_adopted_pending( $feed ) {
		$m = self::decode_model( $feed );
		return ! empty( $m['adopted'] );
	}

	/** Current contents of a feed's file, or '' if it is not there. */
	public static function read_file( $slug ) {
		$p = self::feed_path( $slug );
		if ( ! $p || ! is_readable( $p['file'] ) ) {
			return '';
		}
		$x = file_get_contents( $p['file'] ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		return false === $x ? '' : $x;
	}

	public static function list_accounts() {
		global $wpdb;
		$t = PFG_Installer::table( 'accounts' );
		return (array) $wpdb->get_results( "SELECT id, pubkey, status FROM {$t} ORDER BY id ASC LIMIT 500", ARRAY_A ); // phpcs:ignore
	}

	/**
	 * Take over a feed file that already exists in this site's uploads folder, so its owner can edit it in the
	 * editor. The file stays where it is and keeps its GUID. Admin use only (the caller checks the capability).
	 * Returns the new feed id or a WP_Error.
	 */
	public static function adopt_from_url( $url, $account_id ) {
		$u    = wp_get_upload_dir();
		$base = trailingslashit( $u['baseurl'] );
		$url  = trim( (string) $url );
		if ( 0 !== strpos( $url, $base ) ) {
			return new WP_Error( 'pfg_adopt', 'The feed must be a file on this site, under ' . $base );
		}
		$rel = substr( $url, strlen( $base ) );
		if ( ! preg_match( '#^((?:[A-Za-z0-9_-]+/){1,4})([a-z0-9][a-z0-9_-]{2,39})/\2\.xml$#', $rel, $mm ) ) {
			return new WP_Error( 'pfg_adopt', 'The address must look like ' . $base . 'folder/name/name.xml (the file name must repeat the folder name).' );
		}
		$subdir = rtrim( $mm[1], '/' );
		$slug   = $mm[2];
		if ( self::slug_error( $slug ) ) {
			return new WP_Error( 'pfg_adopt', self::slug_error( $slug ) );
		}
		$basedir = realpath( $u['basedir'] );
		$file    = realpath( wp_normalize_path( $u['basedir'] ) . '/' . $rel );
		if ( false === $basedir || false === $file || 0 !== strpos( wp_normalize_path( $file ), wp_normalize_path( $basedir ) . '/' ) || ! is_file( $file ) ) {
			return new WP_Error( 'pfg_adopt', 'That file was not found on this server.' );
		}
		if ( filesize( $file ) > 1048576 ) {
			return new WP_Error( 'pfg_adopt', 'That file is larger than 1 MB.' );
		}
		$xml = file_get_contents( $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		if ( preg_match( '/<!DOCTYPE|<!ENTITY/i', (string) $xml ) ) {
			return new WP_Error( 'pfg_adopt', 'That file contains a DOCTYPE or entity declaration, which is not allowed.' );
		}
		$doc = new DOMDocument();
		$prev = libxml_use_internal_errors( true );
		$ok   = $xml && $doc->loadXML( $xml, LIBXML_NONET );
		libxml_clear_errors();
		libxml_use_internal_errors( $prev );
		if ( ! $ok ) {
			return new WP_Error( 'pfg_adopt', 'That file is not well-formed XML.' );
		}
		$xp = new DOMXPath( $doc );
		$xp->registerNamespace( 'podcast', PFG_Xml::NS_PODCAST );
		$medium = $xp->evaluate( 'string(/rss/channel/podcast:medium)' );
		if ( 'publisher' !== trim( $medium ) ) {
			return new WP_Error( 'pfg_adopt', 'That is not a publisher feed (podcast:medium must be "publisher").' );
		}
		$guid = strtolower( trim( $xp->evaluate( 'string(/rss/channel/podcast:guid)' ) ) );
		if ( ! PFG_Feed::is_uuid( $guid ) ) {
			return new WP_Error( 'pfg_adopt', 'The feed has no valid podcast:guid, so it cannot be adopted.' );
		}
		$title = trim( $xp->evaluate( 'string(/rss/channel/title)' ) );
		if ( ! self::get_account( (int) $account_id ) ) {
			return new WP_Error( 'pfg_adopt', 'Choose the account that will own this feed.' );
		}
		if ( self::slug_or_guid_taken( $slug, $guid ) ) {
			return new WP_Error( 'pfg_adopt', 'This feed name or GUID is already managed by the plugin.' );
		}
		$id = self::insert_feed( (int) $account_id, $slug, $guid, array( 'title' => $title, 'adopted' => true ), 'published' );
		if ( ! $id ) {
			return new WP_Error( 'pfg_adopt', 'The feed could not be saved.' );
		}
		self::add_legacy( $slug, $subdir );
		return $id;
	}

	/** The website a feed points to: the channel link in its settings, or, for an adopted feed, in its file. */
	public static function feed_website( $feed ) {
		$m = self::decode_model( $feed );
		if ( ! empty( $m['link'] ) && is_string( $m['link'] ) ) {
			return $m['link'];
		}
		$xml = self::read_file( $feed['slug'] );
		if ( '' === $xml || strlen( $xml ) > 2097152 || preg_match( '/<!DOCTYPE|<!ENTITY/i', $xml ) ) {
			return '';
		}
		$doc  = new DOMDocument();
		$prev = libxml_use_internal_errors( true );
		$ok   = $doc->loadXML( $xml, LIBXML_NONET );
		libxml_clear_errors();
		libxml_use_internal_errors( $prev );
		if ( ! $ok ) {
			return '';
		}
		$xp = new DOMXPath( $doc );
		return trim( $xp->evaluate( 'string(/rss/channel/link)' ) );
	}

	/**
	 * Admin action: give a feed to another account (new owner = a Nostr key). The file, URL and GUID do not change.
	 * Unless `$skip_check`, the new owner must show control of the feed's website (see verify_domain_control).
	 * Returns array( 'account_id', 'how' ) or a WP_Error.
	 */
	public static function move_feed( $feed_id, $new_key, $skip_check = false ) {
		$feed = self::get_feed( (int) $feed_id );
		if ( ! $feed || 'deleted' === $feed['status'] ) {
			return new WP_Error( 'pfg_move', 'Choose a feed to move.' );
		}
		$new_key = trim( (string) $new_key );
		$hex     = preg_match( '/^[0-9a-fA-F]{64}$/', $new_key ) ? strtolower( $new_key ) : PFG_Nostr::npub_decode( $new_key );
		if ( ! $hex ) {
			return new WP_Error( 'pfg_move', 'The new owner must be an npub1… address (or 64 hex characters).' );
		}
		$old = self::get_account( (int) $feed['account_id'] );
		if ( $old && hash_equals( $old['pubkey'], $hex ) ) {
			return new WP_Error( 'pfg_move', 'That key already owns this feed.' );
		}
		$existing = self::get_account_by_pubkey( $hex );
		if ( $existing && 'active' !== $existing['status'] ) {
			return new WP_Error( 'pfg_move', 'That account is blocked.' );
		}
		$how = 'checked by the administrator, not by the plugin';
		if ( ! $skip_check ) {
			$site = self::feed_website( $feed );
			if ( '' === $site ) {
				return new WP_Error( 'pfg_move', 'The feed has no website address to check. Confirm the new owner another way and tick the box to skip the check.' );
			}
			$v = PFG_Lookup::verify_domain_control( $site, $hex );
			if ( ! $v['ok'] ) {
				return new WP_Error( 'pfg_move', 'The new owner has not shown control of ' . $site . '. They can add their npub (' . PFG_Nostr::npub_encode( $hex ) . ') anywhere on that page, or list their key in /.well-known/nostr.json on that domain (NIP-05). Checked: ' . implode( ', ', $v['checked'] ) . '. Or confirm another way and tick the box to skip the check.' );
			}
			$how = $v['how'];
		}
		$acc = $existing ? $existing : self::touch_account( $hex, 'signer' );
		if ( ! $acc || ! self::reassign_feed( (int) $feed['id'], (int) $acc['id'] ) ) {
			return new WP_Error( 'pfg_move', 'The feed could not be moved.' );
		}
		return array( 'account_id' => (int) $acc['id'], 'how' => $how );
	}

	public static function decode_model( $feed ) {
		$m = json_decode( isset( $feed['data'] ) ? $feed['data'] : '{}', true );
		return is_array( $m ) ? $m : array();
	}

	/**
	 * Build and publish the XML for a feed row. Returns the XML string or a WP_Error.
	 */
	public static function publish( $feed, $model ) {
		if ( empty( $model['created'] ) && ! empty( $feed['created_at'] ) ) {
			$model['created'] = (int) $feed['created_at']; // feeds saved before pubDate existed: use the date the feed row was made.
		}
		$platform = PFG_Feed::active_platform( PFG_Settings::platform_recipients(), isset( $model['support'] ) ? $model['support'] : null );
		$xml      = PFG_Xml::build( $model, $platform, time() );
		$res      = self::write_file( $feed['slug'], $xml, empty( $feed['id'] ) ? 'created' : 'updated' );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		return $xml;
	}
}
