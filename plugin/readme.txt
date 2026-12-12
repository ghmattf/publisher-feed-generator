=== Publisher Feed Generator ===
Contributors: phafe
Tags: podcasting 2.0, rss, publisher feed, nostr, music
Requires at least: 5.8
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 0.10.0
License: GPLv2 or later

A page where labels, studios, engineers, hosts and artists build Podcasting 2.0 publisher feeds (podcast:medium "publisher"). Export the XML to host yourself, or sign in with a Nostr remote signer and have it hosted on your site.

== Description ==

Add the shortcode `[publisher_feed_generator]` to any page.

Anonymous mode (no login, nothing stored on your server):
* Create a publisher feed from scratch, with no account, and download it.
* Add releases with roles (label, studio, engineer, host, artist, ...). Paste a release feed's XML to fill in its details and check that it links back to the publisher. The page shows the exact text the release owner must add to their own feed.
* Payments are optional. With no payment recipients the feed simply has no payment block.
* Search Music Index (api.musicindex.org) for a release, or paste a release feed's https address (or its XML), and the details are filled in for you. Lookups run on your server, need no account and are rate limited.
* Download or copy the XML. Drafts are kept in the visitor's browser only.
* "Get your npub" fills the npub field by asking a signer app for its public key. Nothing is saved on your server.

Hosted mode (optional):
* Sign in with a Nostr browser extension (NIP-07, for example Alby or nos2x) or a remote signer (NIP-46: bunker:// link or QR code). Your private key never reaches the server.
* New feeds are written to wp-content/pubfeeds/{name}.xml and can be edited later. Feeds made by earlier versions keep their folder (wp-content/pubfeeds/{name}/{name}.xml) or their old uploads folder, and are never moved.
* A new feed is prefilled from your Nostr profile (name, description, website, image, Lightning address). Only empty fields are filled and you can change everything.
* Changing payment recipients or the funding link, or deleting a feed, asks the signer for a fresh signature (NIP-98).
* Upgrading a browser key signs out every other browser signed in to that account.
* Emailed verification codes are limited per account, per contact address, per visitor IP address and for the whole site (100 a day). Behind Cloudflare, tick "Behind Cloudflare" in the settings, or all visitors share one IP limit.
* The contact email in a feed is emailed every time the feed is written, and when the account's key is upgraded. Administrators see a notice in the WordPress admin when payment details or a funding link are set or changed.
* Hosted accounts are stored in their own table, keyed by public key. They are not WordPress users.
* Deleted feeds keep their name and GUID reserved so they cannot be taken over.

Only publisher feeds are created. Albums and tracks are not.

== Installation ==

1. Upload the plugin folder to wp-content/plugins and activate it.
2. Add `[publisher_feed_generator]` to a page.
3. Review Settings > Publisher Feeds. Check the "Support the developers" recipients (defaults: Phafe.com, musicindex.org, Podcastindex.org, 1% each) before going live.

Requirements for hosted mode: HTTPS, and the PHP GMP extension (used to verify Nostr signatures). Without GMP the page still works in anonymous mode.

If you use Cloudflare, purge the cache for a feed URL after publishing if apps show an old copy, or add a cache rule for /wp-content/pubfeeds/*.

== Notes ==

* Music Index search fills in the release's GUID, title, image and medium. If the API does not return the release's feed address, the page asks you to paste it.

* "Support the developers" recipients are appended to every feed that has payment recipients. Creators can change each split (0 leaves one out); users' own recipients must total 100 minus the support splits. Changing the settings only affects feeds saved afterwards.
* Roles follow the podcast-namespace "rel" proposal (podcast-namespace PR 793): a link is confirmed when both feeds point at each other with the same roles. "studio" and "engineer" are built in; more can be added in settings.
* The generated value block uses method="lnaddress" by default (changeable per feed). Check this against the current Podcasting 2.0 spec for your use.
* The signer connection details are kept in the visitor's sessionStorage so signing keeps working after a page reload. They are cleared on sign out or when the tab closes.
* Uninstalling removes data only if "Delete accounts, feeds and settings" is ticked. Published XML files are never deleted.
