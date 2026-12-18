# Prompt 9 report: import and export, trial reels, inspiration, open source, login

Run on `main`, 18 Dec 2026, from about 12:10 to 14:00 NZDT: about 2 hours of the 5-hour budget. Every part was finished and committed. Three helpers ran in their own worktrees and were merged after the full suite passed: interchange (Sonnet), the editor layout (Sonnet) and login and sync (Opus, because it is auth). Nothing was deployed, no account was made, and no key is in the repo.

## Step 0

The full suite and the production build passed before any change. The `/speech` routes now need the pairing token, like every other bridge route (`3d2907c6`), and tests cover no token, a wrong token and the CORS preflight.

## Part 1: other editors

- **Formats:** import reads FCPXML, Premiere XML (xmeml), CMX 3600 EDL and OTIO. Export writes FCPXML 1.10, Premiere XML v4, OTIO and EDL. The importer and exporter carry clips, in and out points, track order, gaps, speed, volume, titles, captions (as titles; for Premiere XML, which has no captions, as an `.srt` beside it) and markers.
- **Missing footage:** relinking matches by file name, then by length. The import window asks only for the files it still cannot find ("Find…").
- **Loss list:** every import and export lists what could not be carried over: effects, transitions other than cross-dissolves, colour, keyframes, and captions in EDL. It never fails silently.
- **Agent tools:** `import_timeline` previews first and changes the edit only with `apply`. `export_timeline` returns the file and its loss list.
- **Tests:** round trips for every format, in the core interchange tests. There are 23 real OTIO, EDL, xmeml and FCPXML files from the OpenTimelineIO projects (Apache-2.0); their sources are in `__fixtures__/samples/SOURCES.md`. Two e2e tests cover export, import with one undo, and relinking by length.
- **Real editor: NOT TESTED.** DaVinci Resolve is installed, but it is the free edition, which cannot be scripted from outside, so no exported FCPXML was opened in it. Final Cut is not installed.
- **Which editor reads and writes what** is in `reference/p9-research-formats.md`.
- **Palmier Pro** (installed here, v1.0.8) exports Premiere XML, FCPXML and its own `.palmier` package. It has no EDL or OTIO export. Its app contains an FCPXML reader, but an import command was not confirmed. Its source was GPLv3 only up to v0.7.6, so none of its code was read for this work.

## Part 2: trial reels: PASS

- **Building a set:** `create_trial_set` builds the matrix, at most 8 versions. Each version changes only its own variables: hook, opening line, length, pace, caption style, first frame, or overlay.
- **The Trial reels view** (Versions menu) shows each version's first 3 seconds looping, with a one-line difference on each card. It exports the picked versions with clear file names and `trial-set.csv` beside them.
- **Results** are typed or pasted from Instagram's insights screen. Nothing is fetched or posted.
- **The winner** is said in plain words. A warning appears under 1,000 views per version, or when the gap is within chance (a two-proportion test).
- **Saving to the style:** winners are saved only when asked. Small samples are never saved. The style keeps a count, for example "question hooks beat bold claims, 3 of 3 tests".
- **Tests:** 11 unit tests (3×2 gives 6 versions that differ only in what was asked, the CSV is exact, and the winner and warning are right) and 2 e2e tests.

## Part 3: inspiration: PASS

- **Adding to the board:** a dropped reel is read on this computer with the existing transcription and frame tools. A link is kept with its note and is never opened.
- **What a card shows:** hook pattern, first-3-seconds structure, pace, caption style, B-roll share, on-screen text and length. Each field can be corrected by hand.
- **Using it:** `apply_inspiration` makes a version with that hook structure, in the person's own words. `suggest_next_test` uses the board together with past results.
- **Agent tools:** list, read, edit, add a link, and apply.
- **Tests:** unit tests and one e2e test (reads a saved reel, corrects the card, keeps the link without opening it).

## Part 4: open source

- **History scan:** all 518 commits on every branch, with gitleaks (MIT). No real secret: the 17 hits are all false positives. Found:
  - your email in the metadata of 144 commits;
  - the OpenReel author's home paths (fixed in the current files, still in history);
  - `.superpowers/` session files;
  - a built binary with a path compiled in;
  - `apps/web/e2e/fixtures/real-interview.mp4`, which shows a real person and has no recorded licence.
- **Cleanup:** the exact git-filter-repo commands are in `reference/history-cleanup.md`. Nothing was rewritten.
- **Repo files:** LICENSE (MIT, keeping OpenReel's notice), README, CONTRIBUTING, SECURITY, TRADEMARK, `.env.example`. `.env*` is gitignored.
- **Local by default:** with no config, the editor makes no network calls to us, tested in e2e. To pass that test honestly, the speech model now downloads only after the person agrees ("Get it now"). Before, it downloaded on first run.
- **Hosted page:**
  - Chrome can reach the companion from an HTTPS page after a one-time "local network" prompt, using `targetAddressSpace: 'loopback'`.
  - Firefox shows a similar prompt as it rolls out.
  - Safari most likely blocks it as mixed content.
  - The test page is `public/local-network-test.html`. The companion now sends CORP on its refusals so the page can tell why it failed.
  - Decision: the local editor stays the default, and a hosted editor is opt-in, for Chrome first.

## Part 5: login and sync: PASS (against a local server)

- **Server:** `packages/sync-server` uses Better Auth 1.7 (MIT), self-hosted, with SQLite locally and Postgres when `DATABASE_URL` says so.
- **Sign-in:** email code, Google and GitHub. Each method is on only when its variables are set.
- **What syncs:** styles, trial results and inspiration cards. Never footage, transcripts or projects.
- **Security, each tested:**
  - httpOnly, SameSite=Lax session cookie (Secure off localhost);
  - CSRF: exact Origin plus a custom header on every change;
  - rate limits on asking for codes, entering codes (per email), starting OAuth, and the API;
  - codes work once, expire after 10 minutes, and allow 5 tries;
  - every request is scoped to its user (A never reads B);
  - account deletion removes all data and sessions;
  - JSON export with no tokens.
- **Conflicts:** the last edit wins, and replaced versions are kept for 30 days.
- **Editor:** "Sign in to sync", a status dot and a menu sit in the top bar next to Style. Decision: they are in the top bar, not a menu, because the editor's menus are for editing. With no server set, nothing shows and no request is made.
- **Tests:** 35 server tests. One e2e test runs against a real local server and a local mail catcher: two browsers sync, the last write wins, another user sees nothing, and deleting an account and signing out both work.
- **Steps for you:** `DEPLOY.md`.

## NOT TESTED

- Opening an exported file in a real editor (Resolve or Final Cut).
- Real Google and GitHub sign-in (a fake OAuth provider was used).
- Postgres.
- A hosted HTTPS page reaching the companion in real Chrome, Firefox or Safari.
- Palmier's import.
- The new sync strings are still English in the other five languages.

## Decisions written down

- At most 8 versions in a trial set.
- Fewer than 1,000 views per version is "too few to tell".
- The sync server must be on the same site as the editor, because of SameSite=Lax.
- `kysely` is pinned to 0.29.9 for Better Auth. Remove the pin when Better Auth updates.

## Summary

1. Stopped because every part was finished and committed; ran about 2 hours of the 5.
2. Import FCPXML, Premiere XML, EDL and OTIO; export FCPXML, Premiere XML, OTIO and EDL. Effects, colour, motion, fades, keyframes and code overlays are lost and listed; transitions are approximated. Not tested in a real editor (Resolve here is the free edition, which cannot be scripted).
3. Palmier exports Premiere XML, FCPXML and `.palmier`; no EDL or OTIO. It has an FCPXML reader inside, but an import command was not confirmed.
4. Trial reels: PASS (11 unit tests, 2 e2e).
5. Inspiration: PASS (unit tests and 1 e2e).
6. No real secrets. Found: your email in 144 commits, upstream home paths, `.superpowers/` files, a binary with a path, and `real-interview.mp4` with no licence. Cleanup commands are in `reference/history-cleanup.md`.
7. A hosted page can reach the companion in Chrome after a one-time prompt, probably in Firefox after a prompt, and probably not in Safari; so local stays the default.
8. Login and sync: PASS against a local server. Checks: httpOnly cookie, CSRF (Origin plus header), rate limits, per-user scoping, real deletion, export.
9. NOT TESTED: real editor import, real Google and GitHub, Postgres, a hosted page in real browsers, Palmier import.
10. First, by hand: confirm or remove `real-interview.mp4`, then run the history cleanup on a fresh mirror before any public push.
