# To do (owner requests, not yet done)

Added 2026-11-13. Wording is the owner's. Completed items are removed from this list (the history is in git and docs/DECISIONS.md).


## New (2026-11-13, evening)

## Testing still to do
14. Test other browser extensions for NIP-07 sign-in (for example nos2x).
16. A wider look over the UI in different browsers.


## New (2026-11-15)

38. "Want to self-host?" section on the start page: change the "Start" button to "New Feed" and add a new button "Existing Feed" that imports an existing feed from its URL only (no pasting XML). (Owner, 2026-11-16.)
45. Improve the initial screen. (Owner, 2026-11-16.)
47. When creating or editing a feed, make the errors and warnings clickable so they take the user to the field that needs to be fixed. (Owner, 2026-11-16.)
53. Podping: send a Podping for any feed that is updated (published, saved or moved), not only moved feeds. (Owner, 2026-11-16.)
57. Check for music feeds that reference one of the feeds referenced by the currently logged-in account. (Owner, 2026-11-17.) Approach (checked against the Stophammer API.md, 2026-11-17; not yet tried against the live API): for each publisher feed of the account, call `GET https://api.musicindex.org/v1/feeds/{guid}?include=publisher` (server side, through PFG_Lookup, cached for a few minutes) and read its `publisher` rows. Show three lists: (a) music feeds that name the publisher feed but are not listed by it (`music_names_publisher` true, `publisher_lists_music` false), which are candidates to add as releases; (b) feeds the publisher lists that do not name it back (`music_names_publisher` false), where the release owner still needs the snippet; (c) confirmed both ways (`two_way_validated` true). Only works for feeds Music Index has crawled. Fallback: `GET /v1/publishers/{publisher}` searches by publisher name text.
62. Improve the editor's Basics section, which now also holds what used to be the "Identity and links" section (npub, feed URL and GUID, people, support link). (Owner, 2026-11-18.)
64. Reword the "Move feed" screen. (Owner, 2026-11-18.)


## New (2026-11-24)

66. 'For Artists' on front page. (Owner, 2026-11-24.)


## Security review (2026-11-27)

Findings from the owner-requested security review. Do not implement until the owner says so. Full write-up: docs/SECURITY-REVIEW.md. (Owner, 2026-11-27.)

72. Low. Session cookie Secure flag depends on is_ssl(), which is false behind some proxies; no __Host- prefix. Fix: also honour X-Forwarded-Proto when trusted, and use the __Host- prefix when Secure.
73. Low. trust_cf_ip can allow forged client IPs unless the origin only accepts Cloudflare traffic; behind any other proxy all users share one IP and one rate-limit bucket. Fix: document it next to the setting, and warn in the settings screen.
75. Low. Check-then-insert race on the max-feeds-per-account check (the slug and GUID already have unique database keys, so a duplicate slug is rejected). Fix: count and insert inside one transaction, or lock per account.
76. Low. Leftover .pfg temp files if a feed write fails part-way. Fix: remove the temp file on every failure path and sweep stale ones.
77. Low. The suspended-feeds folder relies on .htaccess (ignored by nginx); the HMAC-derived names are the real protection. Fix: say so in the docs and the admin screen, and offer an nginx snippet. Owner (2026-12-01): not a priority, the owner does not use nginx.
78. Low. Search amplification: one search can trigger up to 9 outbound Music Index calls, and details_for_guid 404s are not cached. Fix: cache misses briefly and lower the per-search detail lookups.
