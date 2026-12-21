# Prompt 19 report: Instagram inside Cobble

## Step 0: what actually works (tested on this Mac, 21 Dec 2026, logged out)

Test targets: the public accounts @natgeo and @instagram, and reels `Dg9JAcch-b6` (from @natgeo's grid) and `Chunk8-jurw` (@instagram). About 45 requests in all, one at a time with pauses.

| Method | Single reel | Profile grid (12 newest) | Notes |
|---|---|---|---|
| **yt-dlp standalone binary** 2026.12.12 (`yt-dlp_macos`, 38 MB; `.exe` 24 MB). SHA-256 matched the publisher's `SHA2-256SUMS`. Includes browser impersonation (curl_cffi, Chrome and macOS/Windows targets). | **Worked logged out**, 11–12 s. Likes, comments, date, caption, uploader, 9 formats. **No views** and no length (ffprobe gives the length after download). Download worked: 720×1280, 11 s. | **Blocked.** The `instagram:user` extractor is marked "CURRENTLY BROKEN" and fails with "Unable to extract data" (9 s). | 6 requests. Single reels only. |
| **Instaloader** 4.16.1 (MIT, needs Python) | **Worked logged out**, 4.6 s. Likes, date, caption. **No views** and no length. | **Worked logged out.** @natgeo: followers and 12 posts with likes and dates, **no views**. @instagram: the same. 38 s, because it loads one page per post. | ~27 requests, over the ~20 budget because of the per-post loads. It needs Python, which Sid on Windows doesn't have. |
| **Plain Node in the bridge**, making the requests Instagram's own web page makes | **Worked logged out**, 1.1 s. The reel's page (`/p/<code>/`) embeds likes, comments, date, caption, owner and 3 direct video links. **No views** (and no view field at all). The video file downloaded from Instagram's video host: 720×1280 with sound, 13.6 s, 1 s. | **Worked logged out**, 0.8–1.4 s. The profile page embeds name, picture, followers and the 12 newest posts (code, reel or not, thumbnail, caption) plus a cursor. **"Show more" worked:** the web app's `api/graphql` query with the page's cursor returned the next 12 in 0.5 s. The grid has no likes, views or dates; those come from each reel's page. | ~14 requests. The JSON API (`web_profile_info`) gave **404** logged out, with or without Instagram's anonymous visitor cookie. The page only carries its data when the request has a browser's navigation headers (`Sec-Fetch-Dest: document`, `Sec-Fetch-Mode: navigate`); without them Instagram serves an empty app shell. |
| **Public embed page** (`/reel/<id>/embed/captioned/`) | **Blocked**: 200, but the page held no data (no video, likes, user or caption), with plain or iframe-style headers. | (The profile embed `/natgeo/embed/` is the same empty shell.) | 3 requests. |
| **Any method with Chrome's cookies** | **NOT TESTED** | **NOT TESTED** | Reading your Chrome's Instagram cookies needs your yes in the app, and this run couldn't ask. The login path is built behind that question, but it has never been run. |

**Logged out, nothing returns view counts.** Every method gives likes, comments, date and caption, but no views. The grid and the reel view show likes and say "Views show when you're signed in", instead of a made-up number.

**Choice:** plain Node in the bridge for everything, with yt-dlp as the single-reel fallback (line 4 below).

## What was built, in ten lines

1. **Why I stopped and how long:** every part is done, including Your Instagram and the dropped-file fallback, so I stopped. The optional TikTok and Shorts links and "Why did this one do better?" were not built. By the commit clock the work ran from 00:15 (prompt 18's last commit) to about 14:00, and I can't tell how much of that the machine sat idle, so the 6-hour budget may have been passed. One subagent built Part 2 in a worktree.
2. **Single reel:** logged out, **PASS live**. Real Instagram, through the bridge's own client: page 1.3 s (likes 115,417, comments 450, no views), video 1080×1920 downloaded in 2.7 s, thumbnail 0.2 s. Logged in: **NOT TESTED**. It is built behind the in-app question (Chrome on a Mac, after the keychain's own prompt, for one request), but it never ran.
3. **Profile:** logged out, **PASS live** on both accounts: @natgeo (12 posts, 267M followers) and @instagram (12 posts, 684M followers), each under 3 s. "Show more" passed after a fix (it needs the profile's graph id). A missing profile now says "couldn't find". Logged in: **NOT TESTED**. A blocked profile shows "Instagram didn't let Cobble open this profile. Paste reel links instead."
4. **Tools chosen:** plain Node in the bridge (no Python, no binary, the only one that did profiles and "Show more"). yt-dlp is the asked-for fallback for single reels: SHA-256 checked, with its version and an Update button. Both are in `LICENSES.md` (Unlicense; nothing GPL). The rules are in `ARCHITECTURE.md` and the playbook.
5. **The views:**
   - A new **Inspiration** tab next to Script and Shot list.
   - Profile view: the header, Newest / Most viewed, and a 9:16 grid with ticks and "Show more".
   - Reel view: plays the downloaded copy, with likes, comments, date, the one orange "Use as inspiration", "Not this one", and arrows.
   - The two in-app questions, and "Connect it first" with no bridge.
   - Shots are in `reference/p19-shots`, of the stand-in @natgeo only. **Dark only**: the app has no light theme until its tokens move to `docs/design`.
6. **A breakdown has:** hook, format, pace, captions, roll, length (and where the payoff lands), payoff, numbers (only the real ones), and why it may have worked (as a guess).
   - Underneath, Cobble's own reading: the hook kind, first line, cuts, words a minute, captions, b-roll and length, plus a timed transcript.
   - Frames: every 0.5 s for 3 s, then one per shot, at most 24.
   - Studying one 6 s reel took under 3 minutes in the test browser, most of it the in-browser transcriber. The first time also downloads its model.
   - With no agent: transcript and numbers, and "Connect Claude Code to get the full breakdown".
7. **How Claude uses it:**
   - A link pasted in the chat opens the tab. Claude is told to say what it is and wait.
   - `study_reel` gives the frames, transcript and numbers, then saves the breakdown. It refuses praise when there are no numbers.
   - `offer_formats` names a studied reel ("like @natgeo's reel (115.4K likes)"), with a thumbnail that opens it.
   - The playbook lines are in, word for word.
   - Unit-tested, and e2e with a stand-in agent. **Not tried with real Claude.**
8. **Your own profile:** in Your style, paste your link once. Cobble loads your newest 24 and shows your top 3 by views with "Study these". Your own best studied reel then shows "like your reel (your best: 40K views)" instead of "your usual". Logged out there are no views, so it says so and offers your 3 newest instead. Unit-tested; **NOT TESTED live**, because your account wasn't used.
9. **NOT TESTED:**
   - anything signed in (Chrome cookies, views, the v1 API);
   - yt-dlp inside Cobble (download, fallback and Update ran only as Step 0's standalone test and unit tests);
   - Windows (Sid);
   - real Claude writing a breakdown;
   - light mode;
   - a rate limit from the real Instagram (unit-tested with a stand-in 429);
   - Lighthouse on the new tab.
10. **The biggest risk:** Instagram changes its page or its "Show more" query, and the doc id is the most fragile part. Cobble then says "Instagram changed its page" and the person can still drop the video file in. Signed out it never shows views, so "Most viewed" and "your best" only work after the untested signed-in path.

Tests: bridge unit 216 PASS (link parser, errors, rate limit, one-at-a-time, cache delete, cookie-leak, checksum); editor unit 3487 PASS (studying, `study_reel`, format source, the tab); e2e `reels.spec.ts` 2 PASS (stand-in bridge flow; no bridge plus a dropped mp4), and the neighbouring script-v3, script and inspiration-board e2e 8 PASS. The fixtures are stripped: captions are replaced and other people's handles removed. FINDINGS pointer and decisions: [p19-decisions.md](p19-decisions.md).
