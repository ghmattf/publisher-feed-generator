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
102. Batch of wording and behaviour changes (Owner, 2026-12-02): (1) centre the "Upgrade my sign-in" button; (2) Move feed screen: heading "Move your feed", subheading "Ready to move your feed somewhere else?", then the warning "Make sure you have everything set up correctly and publicly accessible before you continue.", and the "Move" button becomes "Do it!"; (3) Edit feed screen: with no releases added, "Save changes" shows a pop-up "You need to add a release that you have work first."; saving returns to the My feeds screen; remove the "Published at ..." message; "Add a feed image so apps can show your artwork." becomes "Add a Profile pic so apps can display it."; (4) "Save changes" becomes "Save" and "Back to my feeds" becomes "Back"; (5) the "My feeds" heading becomes "My feed" (an account has only one feed).
