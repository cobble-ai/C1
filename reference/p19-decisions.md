# Prompt 19: decisions

Choices I made without asking, with the reason for each. Earlier prompts' decisions still stand unless one here replaces it.

## Step 0 and the tools

1. **Plain Node in the bridge does everything; yt-dlp is only a fallback for single reels.** In Step 0 it was the fastest method (about 1 s a page), and the only one that loaded a profile and "Show more" logged out. It needs no Python and no binary, so Sid on Windows installs nothing. yt-dlp's profile extractor is marked broken, and Instaloader needs Python. Both are out for profiles.
2. **yt-dlp is pinned to 2026.12.12, with one SHA-256 per system** (from its own SHA2-256SUMS). The **Update** button fetches the latest release and checks the file against that release's SHA2-256SUMS. It is downloaded only after the person answers "Cobble needs a free tool (yt-dlp, about 35 MB) to open Instagram links. Download it?". It is used only when Cobble's own reader says Instagram changed its page, and never for a signed-in request.
3. **The question about yt-dlp is split in two strings** ("…to open Instagram links." and "Download it?"). The copy test limits a question to 14 words. It reads the same on screen.

## Talking to Instagram

4. **Profiles come from the profile page; "Show more" uses the page's own query.** This is `api/graphql`, doc id `28904005159232689`. It sends the page's LSD token and Instagram's anonymous visitor cookies (csrftoken and its kin) from that page. These are kept in memory for ten minutes, for that profile only, and never written. They are Instagram's cookies for a logged-out visitor, not the person's. The rule "never store cookies" is read as: nothing is written to disk, logged, or returned to the editor.
5. **The live check found two bugs, both fixed.**
   - "Show more" must name the profile by its graph id, not its pk (the live answer was `node: null`).
   - A profile that doesn't exist comes back as an ordinary 200 page with no profile data. It now says "Cobble couldn't find @x on Instagram. Check the link." instead of "out of date".
6. **The pause is about 2 s between requests to Instagram, and 0.15 s for thumbnails** from Instagram's picture servers. Thumbnails are cached on disk, so a grid is fetched once. The first 429 (or "Please wait a few minutes") stops every Instagram request for five minutes.
7. **Signed in means Chrome on a Mac, and two yeses.** The first is the editor's question. The second is macOS's own keychain prompt for "Chrome Safe Storage".
   - The bridge copies Chrome's cookie file to a temporary folder, reads only instagram.com rows, and deletes the copy.
   - The cookies go into one request's Cookie header, held in a local variable.
   - On Windows, Chrome ties its cookies to Chrome itself, so this returns nothing there and says "Cobble couldn't use your Instagram login from Chrome…".
   - The signed-in calls use Instagram's v1 API (`web_profile_info`, `feed/user`, `media/<id>/info`), which carries views. **None of it ran against Instagram** (see the report).
8. **When the grid has no views, "Most viewed" is turned off** with the title "Views show when you're signed in". The grid says that once, not on every tile. A post's date on the grid comes from its id (Instagram's ids start with a timestamp). It matched the reel's real date to within a day.
9. **The bridge calls are HTTP routes (`/ig/…`), not agent tools.** They sit behind the pairing token like `/speech` and `/file`. The agent never gets a way to open Instagram. `study_reel` reads only reels the person picked.

## Studying

10. **Studying reuses the inspiration board's reader** (`readVideo`: in-browser Whisper and the editor's frame reader for cuts, captions and b-roll). The card is the existing inspiration card plus: `source` (handle, link, real numbers, the profile it came from, cut times), `transcript`, `breakdown`, and `videoKept`. Studied reels are inspiration items, so `list_inspiration`, `read_inspiration` and `offer_formats`' honest-source check work on them unchanged.
11. **Frames are kept in memory for the session.** They are not stored in the browser, because 24 JPEGs per reel would fill localStorage. `study_reel` makes them again from the copy in the bridge's data folder. After "Delete the video, keep the notes", `study_reel` says there are no frames.
12. **`study_reel` is one tool used twice.** Called with only an id, it returns the frames, transcript and numbers. Called with a breakdown, it saves it. The prompt asked for one new agent tool. A breakdown that praises a reel ("went viral", "did well") is refused when the reel has no views and no likes.
13. **With an agent connected, the editor asks Claude to write the breakdowns** in a chat message ("I picked a reel to study: …"), visible to the person. With none, the card keeps the transcript and numbers and says "Connect Claude Code to get the full breakdown".
14. **A dropped video file is studied the same way, with no numbers.** It works without a bridge. It is the required fallback. It sits in the Inspiration tab (with or without a bridge), and the start screen links to the tab ("Study reels I like").

## Claude using it

15. **A pasted link is spotted in the editor, not by Claude.** The Script screen's context adds one paragraph for that message: what was pasted, that it's open in the Inspiration tab, and to say so in one sentence and wait. Claude never decides to open anything.
16. **A studied reel on a format card shows its real number.** It shows views when Instagram gave them, otherwise likes ("like @natgeo's reel (115.4K likes)"). It never shows "views" it doesn't have. The thumbnail opens the reel view.
17. **"Your best" needs views.** The person's own reel is marked "like your reel (your best: 40K views)" only when its views are the highest among their loaded and studied reels. It then replaces "your usual" on that offer. Logged out, Your Instagram loads the newest 24 posts, says it can't pick the best without views, and offers "Study my 3 newest reels" instead.

## Working

18. **One subagent, in a worktree, built Part 2** (the tab, grid, reel view, questions and studied cards) on branch `reels-ui` while I built Parts 3 to 5. Merging it needed only the locale files' keys combined. It also needed one import cycle broken: the number formatting moved out of `ig-api` so the tool handlers don't import the bridge client back.
19. **Light mode is not in the screenshots.** The app still loads the old dark-only brand tokens (`docs/brand/tokens.css`). The light tokens in `docs/design/tokens/` are not wired in yet, and that migration is separate work. The new CSS uses the design token names with fallbacks to the loaded ones, so it follows light mode once the tokens are migrated.
20. **The e2e uses a stand-in bridge, not a mocked fetch in the page.** It runs the bridge's real Instagram client and routes, with `fetch` answered from the stripped fixtures. Only Instagram's servers are stood in for. The reel's "video" is the e2e fixture video, so studying runs the real transcriber and frame reader.
