# Prompt 26: the ideas buddy

**Base:** `origin/main` (1b466ecf), which contains prompt 25. **Footage:** the external drive wasn't mounted, so no real footage was used. Decisions: [p26-decisions.md](p26-decisions.md). Shots: [p26-shots](p26-shots/).

## What it does now

- **What Cobble knows about you** (Settings, or ask Claude to show it). It lists what you said, your preferences, the videos you made and the creators you saved. Each line has its chat and date, with Edit and Delete, plus Forget everything.
- **Saved creators.** Cobble checks them when the bridge starts, then every 6 hours while Cobble is open. It never logs in.
- **Ideas for you on Home.** At most 3 cards, each with its sources, a reason, and sometimes a tiny question. Plan this opens Plan at the angle stage. "any ideas?" in the chat shows the same cards.
- **One nudge a day** at most, at the top of Home.

## The live check (once, logged out)

@natgeo and @instagram, both from `reference/`.

| | |
|---|---|
| Requests in the run | **12**: 2 profiles, 5 reel pages, 5 videos. All answered 200, in 33 s, no cookie sent |
| Requests while building | 2 more (1 profile, 1 reel page), so 14 in all |
| Worked | Finding new reels, their likes and comment counts, their videos, 6 to 11 comments on each page |
| Didn't | "Did it do better?" needs numbers from 6 other reels, and 5 opens a day don't reach that on day one. Every reel said "too few numbers yet". Views are hidden when logged out |
| Viewers' questions | 1 in 47 comments, so "viewers asked" ideas will be rare from accounts like these |

## Three runs with real Claude (Sonnet)

A fresh profile with prompt 21's two videos and four lines about the founder. The runs reused what the live check found and asked Instagram for nothing. A separate agent reviewed every idea.

| | First three runs | Final three runs |
|---|---|---|
| Ideas kept | 5 | 5 |
| Every source real | 5 | 5 |
| Made-up facts | 0 | **1** |
| Lines copied | 0 | 0 |
| Tiny questions asked | 2 | 5 |
| Ideas missing a needed question | **3** | 0 |

- **The zero for made-up facts was missed by one.** The card said "Carl keeps coming up", when the person had said only that he keeps DMing. The check now refuses that wording, with a unit test. I didn't run the real agent again after adding it.
- **Between the two columns** I made Cobble refuse a "how" or "step by step" idea without a question, and stopped it calling an older video "your last". One more set of three ran in between; it showed that second mistake.
- **The reviewer's other notes:** one question was weak (what to show, not how it was built), and five ideas covered only two topics.
- **The check does real work.** In the final runs it turned back at least one idea every time, and Claude fixed most of them.
- **Time:** about 2 to 3 minutes to read 5 reels on this Mac, then about 40 s to think.

## Found and fixed on the way

- "Plan this" opened the new video but lost its first message.
- The design's spacing steps were never loaded in the app, so my new cards had no padding.
- An idea could say a structure "is working" with no numbers behind it.

## Checks

- **PASS:** typecheck, the i18n check, the web build, unit tests (web 4078, bridge 238).
- **End to end:** the 3 new scenarios pass. Scenario 1 failed twice in earlier runs: once while I was editing the code under it, and once because reading two reels took longer than the 2 minutes I allowed. With 5 minutes it passed 4 of 4, taking 77 to 87 s. Scenario 2 failed once while the whole suite was running beside it, for a reason I didn't capture; it has passed 7 of 7 since.
- **Older specs that touch Home, Plan and the chat:** 10 files, all passing, 1 test skipped.

## Summary

1. **Why I stopped:** every part is done. About 2 h 15 min of the 8 hours.
2. **Memory:** saves only the person's own words, with the chat and date, and shows "Saved" with Undo. Everything can be edited or deleted. A deleted line leaves only scrambled words, enough to refuse it if it comes back. Sensitive things need "remember that".
3. **Research:** when the bridge starts, then every 6 hours while Cobble is open, never during a run. 10 profile checks and 5 reels a day. The first login wall, block or limit stops it until tomorrow, and Home says so.
4. **Web search for buddy runs:** works on this Mac (it didn't on 19 Dec). It's allowed only there. In the real runs Claude never chose to use it.
5. **Comments logged out:** readable, about 12 on each page. Questions become "N viewers asked about…". Shown working with the stand-in; the live reels had one question.
6. **"Why did this one do better?":** its likes (or views) against the average of that creator's last 12 reels, and more comments per like if that stands out. Under 6 reels it says there are too few numbers.
7. **Home:** at most 3 cards with sources, Plan this, Not for me and Later. One nudge a day, about new reels or 5 to 30 days since the last video.
8. **Real-agent runs (final 3):** 5 ideas, 5 with real sources, 1 made-up fact, 0 copied lines, 5 tiny questions.
9. **NOT TESTED:** a creator's usual on live numbers (needs a few days), a real block from Instagram, a full 6-hour wait, a web source in a real idea, Windows, the hosted build, real footage, Codex (not used for ideas).
10. **Draft pull request:** https://github.com/cobble-ai/C1/pull/8
