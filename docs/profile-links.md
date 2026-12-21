# Person feed profile links: how they work (TODO 152, 2026-12-21)

Checked against the code of v0.11.3. The editor's Links screen is hidden since v0.11.3 (TODO 153).

## What happens to a link
1. Entry: one `https://` address per line, at most 20, repeats dropped (browser and server both check).
2. Feed: each is written at channel level as `<atom:link rel="me" href="..." />`. Person feeds only.
3. Public page: a "Links" card shows them as ordinary links with `rel="me noopener"`.

## What does not happen
- Nothing checks that the person owns the address.
- Links do not affect credit confirmation or the badges.
- They are not filled in from the Nostr profile.
- Person feeds cannot be imported, so links never come in that way.

## Who reads them
- Apps: none known. The Podtunes developer had not answered about `rel="me"` (2026-12-13).
- Mastodon: if a person adds their `/pubfeed/{slug}/` address to their Mastodon profile, Mastodon looks for a `rel="me"` link back to that profile on the page and marks it verified (https://docs.joinmastodon.org/user/profile). This needs their Mastodon profile among the feed's links. Not tried on the live site.

## While the screen is hidden
- New feeds cannot get links.
- Feeds that already have links keep them in the XML and on the public page, and the owner cannot edit or remove them.
