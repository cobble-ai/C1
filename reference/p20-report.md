# Prompt 20: the start box, media on Plan, links, the Inspiration tab, styles, `@`, speed

Branch `start-box`, cut from `reels`. Seven commits, not merged or pushed. 40 decisions are in [p20-decisions.md](p20-decisions.md); screenshots of rows E and F are in [p20-shots/](p20-shots/).

## What was built, part by part

- **6. Media while planning** (done first).
  - Files added on Plan go into a store of their own, never the project's media. They show as attachment cards (name, thumbnail, length).
  - Claude reads them with a new read-only tool, `read_reference`: an image as one JPEG; a video as up to 8 frames plus a transcript.
  - Each video card has one option: Study as inspiration. There is no "Use as my clips" anywhere on Plan.
  - The rule is in `skill/SKILL.md`, `AGENTS.md`, the bridge's run instructions and the tool description.
  - "Ready to edit →" replaces "Ready to film". It's quiet until there are lines and no gaps; otherwise it asks first: "1 gap left…" or "No plan yet…".
  - Film is still reachable from the path bar.
- **1. The start.**
  - "What happened this week?", the line under it, and one box with + (Images or videos / Script from a file / Instagram link), the style pill, mic and send.
  - The three chips, "or write it yourself →", and the Claude Code pill top right. The same box is used in the chat.
- **2. A pasted script.**
  - A bar in the box: "Looks like a script · 5 lines · about 14 s [Use it as my script] [Just talk about it]".
  - The same rule applies to a script file. Line breaks from Docs and Notion are kept.
  - Use it as my script keeps the words exactly, sets "Script: yours" and the Script stage, and Claude can't replace the whole script (`plan_set` is refused).
- **3. Links.**
  - Profile and reel cards appear as soon as a link is pasted (Open profile / Watch and study, and Just send the link).
  - TikTok and Shorts say "Cobble can't open this link yet". Any other link gets no card.
  - With no bridge, the card says "Connect Claude Code to open Instagram links".
- **4. The Inspiration tab.**
  - A sticky "2 picked · Clear · Study 2 reels" bar, orange only when something is picked.
  - Likes and time on the tiles. Logged out, Cobble reads the newest 12 reels' pages one after another, because the grid itself has no likes.
  - Newest / Most liked, plus Most viewed when signed in. A quiet "Sign in to see views" goes through the in-app question first.
  - "17× their usual likes", only with 6 or more other posts.
  - After studying, Claude offers formats with the reel as the source and ends with what the reels have in common and how that fits your story.
  - The breakdown card has the thumbnail on the left, the seven rows, the two delete buttons and a progress line ("transcript done, finding cuts").
- **5. The style pill.**
  - "Style: Calm talk ▾" opens your styles (each with a line and a tick), No style, "Make a style from videos I like…" and "Manage styles".
  - The style is per video, the last pick is remembered for new videos, and Claude is told with the next message.
- **7. `@`.**
  - Styles › / Your videos › / Inspiration › / Library › / Upload from this computer….
  - Typing filters across every group; the arrows, Enter, Tab and Escape work. A pick writes @Name and adds a chip, and Claude gets that item's data.
- **8. Speed.** Measured per step first, then the words and the picture were read at the same time (below).

## Tests (PASS means it ran)

- **Unit: PASS.**
  - Web: 606 files, 3,916 tests. Core: 7,508. Bridge: 216.
  - New this week: script detection, link recognition, the usual comparison (6+ posts), styles per video, Ready to edit's three states, no plan file reaching media, clips or the cut, and `@`.
- **e2e with a stand-in agent and bridge: PASS, 7 of 7 in `e2e/p20.spec.ts`.**
  1. The whole way: profile link → Open profile → tick 2 → Study → summary → format card → draft → Ready to edit → New video.
  2. Pasted script → Use it as my script → Ready to edit.
  3. Dropped video and image → attachments, frames and transcript → Study as inspiration → New video has no clips.
  4. `@` → Inspiration → a chip.
  5. Style pill → change → Claude is told.
  6. Links (profile card, reel card in the chat).
  7. No bridge: the card says connect, and Just send the link works.
  - Also PASS: `reels`, `script-v2`, `script-v3` and `cobble-journey`.
- **Real agent (Claude Code, claude-sonnet-5-5): PASS, 2 runs, 1 each.**
  - A bug screenshot: Claude called `read_reference`, wrote "Screenshot: an 'Export failed' error, access denied writing launch-final.mp4", and asked "Have you found the cause yet?". Media and clips stayed at 0.
  - A pasted 5-line script: the lines were unchanged after the run, `plan_set` was never called, and Claude offered angles.
- **Live, logged out, @natgeo: PASS** (about 16 requests).
  - Profile: picture, 267M followers and 5 thumbnails, but no post count, because Instagram's logged-out page gives none.
  - Likes for 6 of 6 reels in 14 s.
  - A reel: 116,193 likes, no views, the date and its caption line.
  - The usual line correctly didn't show: each reel had only 5 other reels.

## Speed (a 30 s reel with speech, in the browser, one run each)

| | Before | After |
|---|---|---|
| Warm (model loaded) | 4.96 s (words 2.3 s, picture 2.5 s) | **3.54 s** (both at once) |
| Cold (first model download and load) | 81.0 s | 75.6 s (noise; it's the download) |

The target (under 30 s once loaded) was already met. The transcript was real: 98 words, starting "I launched my app last week and nobody came." whisper.cpp on Mac (the companion engine) isn't installed here: NOT TESTED.

## Found, not fixed

- The breakdown prompt was refused at first: formats need an angle. The prompt now says to offer angles first. A pasted script still asks for an angle (decision 40).
- When Playwright scrolled the last tile into view, the whole app scrolled up (screenshot E4-study-bar). Something above the dock can scroll; a keyboard user could hit this too.
- Logged out, the usual line usually needs Show more: @natgeo has only 6 reels in its newest 12 posts.

## Summary

1. Stopped because every part is done and tested. Time: commits from 23:02 to 00:45 by this machine's clock, plus the Part 6 and Part 1 work before the first commit; slow in-browser study runs in e2e took the most wall time.
2. The start: one box with +, the style pill, mic and send; three chips; "or write it yourself →"; the Claude Code pill top right; the same box in the chat.
3. Pasting a script: the bar appears at 3+ lines, 250+ characters or labels; Use it as my script keeps every word (PASS live with Sonnet: 5 of 5 lines unchanged).
4. Links: profile and reel cards as you paste, TikTok and Shorts "can't open yet", no card for other links, "Connect Claude Code" without a bridge; live @natgeo PASS.
5. Inspiration: sticky study bar, likes on tiles (read per reel, logged out), Newest / Most liked, plus Most viewed signed in; "Sign in to see views" is built but never run (no logins).
6. Media: references, never clips (unit and e2e proof: media and clips unchanged, New video empty); real Sonnet read the bug screenshot as information.
7. Ready to edit: quiet, then orange once there are lines and no gaps; asks before "1 gap left" or "No plan yet"; opens New video.
8. `@` and the style pill: both work by keyboard and mouse; Claude gets the picked item's data, and is told about a style change with the next message.
9. Speed: warm 4.96 s → 3.54 s for a 30 s reel (target under 30 s met); cold 81 s → 76 s, still mostly the model download.
10. NOT TESTED: signed in to Instagram by me (views, Most viewed; your own try failed with "page doesn't exist" and is fixed with fallbacks, decision 41), whisper.cpp on Mac, TikTok and Shorts beyond the "can't open" card, .docx scripts (no parser), and real speech into the mic.
