# To do (owner requests, not yet done)

Added 2026-11-13. Wording is the owner's. Completed items are removed from this list (the history is in git and docs/DECISIONS.md).


## New (2026-11-13, evening)

## Testing still to do
14. Test other browser extensions for NIP-07 sign-in (for example nos2x).
16. A wider look over the UI in different browsers.


## New (2026-11-15)

47. When creating or editing a feed, make the errors and warnings clickable so they take the user to the field that needs to be fixed. (Owner, 2026-11-16.)
53. Podping: send a Podping for any feed that is updated (published, saved or moved), not only moved feeds. (Owner, 2026-11-16.)
57. Check for music feeds that reference one of the feeds referenced by the currently logged-in account. (Owner, 2026-11-17.) Approach (checked against the Stophammer API.md, 2026-11-17; not yet tried against the live API): for each publisher feed of the account, call `GET https://api.musicindex.org/v1/feeds/{guid}?include=publisher` (server side, through PFG_Lookup, cached for a few minutes) and read its `publisher` rows. Show three lists: (a) music feeds that name the publisher feed but are not listed by it (`music_names_publisher` true, `publisher_lists_music` false), which are candidates to add as releases; (b) feeds the publisher lists that do not name it back (`music_names_publisher` false), where the release owner still needs the snippet; (c) confirmed both ways (`two_way_validated` true). Only works for feeds Music Index has crawled. Fallback: `GET /v1/publishers/{publisher}` searches by publisher name text.
64. Reword the "Move feed" screen. (Owner, 2026-11-18.)


## New (2026-11-24)



## Security review (2026-11-27)

Findings from the owner-requested security review. Do not implement until the owner says so. Full write-up: docs/SECURITY-REVIEW.md. (Owner, 2026-11-27.)

77. Low. The suspended-feeds folder relies on .htaccess (ignored by nginx); the HMAC-derived names are the real protection. Fix: say so in the docs and the admin screen, and offer an nginx snippet. Owner (2026-12-01): not a priority, the owner does not use nginx.
97. A page that presents the publisher feed details nicely, for the industry professional to share or view themselves. (Owner, 2026-12-02.)
101. Move the "Send details to ..." and "Show code" buttons for each release to the list of releases on the "My feeds" screen. (Owner, 2026-12-02. Not started.)

104. Work out the process for removing feeds that have been submitted to podcastindex.org (what happens to a feed already in the index when a hosted feed is deleted or moved, and what we can do or must ask them to do). Research only; no code until the process is agreed. (Owner, 2026-12-02.) Research (2026-12-02): Podcast Index has no public API to delete a feed. The documented route is an email to info@podcastindex.org with the show name, feed URL and Podcast Index listing URL (per the RSS.com help article; ownership proof and timing are not documented). Otherwise a feed goes 'dead' only after ~1000 failed pulls and is then still re-checked monthly, so simply deleting a hosted feed does not remove it. The API's /add/byfeedurl needs a write key, so submitting is possible but removing is not. Our deleted feeds currently stop being served (file removed, row tombstoned; no HTTP 410 body or itunes:new-feed-url left behind). Proposed process, awaiting owner decision: (1) a moved feed keeps itunes:new-feed-url for keep_moved_days so the index follows the move; (2) for a delete, the delete email to the contact explains that the feed may remain in Podcast Index and gives a pre-filled removal email to info@podcastindex.org (show name, feed URL); (3) optionally the admin screen offers the same pre-filled email for deleted feeds. Block tag (spec read 2026-12-02, docs/tags/block.md): <podcast:block id="podcastindex">yes</podcast:block> (or an unbounded <podcast:block>yes</podcast:block>, or <itunes:block>yes</itunes:block>) tells a platform not to ingest/display the feed; the `id` is a slug from serviceslugs.txt, and 'podcastindex' appears in the starter list on a mirror of the repo (current list not checked). It only works while the feed is still served, so a delete would have to leave a blocked stub feed (title-less, no items) instead of removing the file; whether Podcast Index honours it, and whether it removes an existing listing, is not documented. Open questions for Podcast Index: do they require the request to come from the feed's contact email, and do they honour a 410 Gone, and do they honour podcast:block / itunes:block (and drop an existing listing).
