# To do (owner requests, not yet done)

Added 2026-11-13. Wording is the owner's. Completed items are removed from this list (the history is in git and docs/DECISIONS.md).


## New (2026-11-13, evening)

## Testing still to do
14. Test other browser extensions for NIP-07 sign-in (for example nos2x).
16. A wider look over the UI in different browsers.


## New (2026-11-15)

47. When creating or editing a feed, make the errors and warnings clickable so they take the user to the field that needs to be fixed. (Owner, 2026-11-16.)
53. Podping: send a Podping for any feed that is updated (published, saved or moved), not only moved feeds. (Owner, 2026-11-16.)


## New (2026-11-24)



## Security review (2026-11-27)

Findings from the owner-requested security review. Do not implement until the owner says so. Full write-up: docs/SECURITY-REVIEW.md. (Owner, 2026-11-27.)

77. Low. The suspended-feeds folder relies on .htaccess (ignored by nginx); the HMAC-derived names are the real protection. Fix: say so in the docs and the admin screen, and offer an nginx snippet. Owner (2026-12-01): not a priority, the owner does not use nginx.

104. Work out the process for removing feeds that have been submitted to podcastindex.org (what happens to a feed already in the index when a hosted feed is deleted or moved, and what we can do or must ask them to do). Research only; no code until the process is agreed. (Owner, 2026-12-02.) Research (2026-12-02): Podcast Index has no public API to delete a feed. The documented route is an email to info@podcastindex.org with the show name, feed URL and Podcast Index listing URL (per the RSS.com help article; ownership proof and timing are not documented). Otherwise a feed goes 'dead' only after ~1000 failed pulls and is then still re-checked monthly, so simply deleting a hosted feed does not remove it. The API's /add/byfeedurl needs a write key, so submitting is possible but removing is not. Our deleted feeds currently stop being served (file removed, row tombstoned; no HTTP 410 body or itunes:new-feed-url left behind). Proposed process, awaiting owner decision: (1) a moved feed keeps itunes:new-feed-url for keep_moved_days so the index follows the move; (2) for a delete, the delete email to the contact explains that the feed may remain in Podcast Index and gives a pre-filled removal email to info@podcastindex.org (show name, feed URL); (3) optionally the admin screen offers the same pre-filled email for deleted feeds. Block tag (spec read 2026-12-02, docs/tags/block.md): <podcast:block id="podcastindex">yes</podcast:block> (or an unbounded <podcast:block>yes</podcast:block>, or <itunes:block>yes</itunes:block>) tells a platform not to ingest/display the feed; the `id` is a slug from serviceslugs.txt, and 'podcastindex' appears in the starter list on a mirror of the repo (current list not checked). It only works while the feed is still served, so a delete would have to leave a blocked stub feed (title-less, no items) instead of removing the file; whether Podcast Index honours it, and whether it removes an existing listing, is not documented. Open questions for Podcast Index: do they require the request to come from the feed's contact email, and do they honour a 410 Gone, and do they honour podcast:block / itunes:block (and drop an existing listing).




110. Process for adopting a feed (owner 2026-12-03). PLAN: (a) Entry: the "Can't access my account" section on Get started, after signing in with Nostr (a feed is adopted into the signed-in Nostr account, never into a browser-only account). (b) One feed per account: if the account already has a feed, say so ("delete your existing feed, or sign in with different credentials") and do not go further. (c) Ask for the feed owner's email. If no feed has that contact email, do NOT send a code; say the address is not known. (d) Otherwise email a one-time code (6 digits, 15 minutes, 5 tries, sending limited per account and per address, nothing in the reply that confirms which feeds exist until the code is right). (e) After the correct code, list every feed with that email and let the person pick one. (f) Adopting moves the feed to the account (new owner key), signed with a fresh NIP-98 signature, then emails the old contact address and the account owner to say it happened (and the feed keeps its address, GUID and file). Depends on 112 (owner email recorded on each feed) so only feeds saved after that change can be found; older feeds are adopted by an admin until they are re-saved. Not built yet.
111. Investigate a short description for each credit on a publisher link (owner 2026-12-03), e.g. rel="musician" plus "Lead guitar on tracks 2 and 4": the attribute name (note / description), where it is written (our feed's remoteItem, the release feed's publisher link, the invite link), length and escaping, how it appears on the public page, whether to propose it to the Podcasting 2.0 namespace, and that apps ignore unknown attributes (our import already keeps them). Investigation only.
112. Plugin admin "Hosted feeds": record and show the owner (contact) email and whether the feed's account is an in-browser key, for each feed (owner 2026-12-03). Recorded whenever a feed is saved; existing feeds are not looked up, they fill in when re-saved.
113. New feed: saving sends a one-time code to the owner email address and the feed cannot be saved until the code is entered correctly (owner 2026-12-03). Enforced on the server.
114. Changing a feed's owner email sends a notice to both the old and the new address, listing the old and new addresses (owner 2026-12-03).
