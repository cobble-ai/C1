# Prompt 23: decisions

Decisions I made without asking, as the goal says. Each one is reversible in the draft PR.

1. **Base.** `t3/p23-shoot` is branched from `t3/p24-chat` at ed4e53c3 (prompt 24's last commit, its draft PR #4). The PR goes into `t3/p24-chat`. Prompt 24 was finished first.
2. **The worktree.** I reused prompt 24's worktree folder (`…/worktrees/cobble-desktop/t3-p24-chat`) and made the new branch in it with `git checkout -b`. Nothing of prompt 24 was left uncommitted, so nothing mixed.
3. **"Ask Peter first".** Prompt 23 is Peter's own request and it needs the bridge (`packages/agent-bridge/`), the cut builder and plan check (core plan code), the playbook (`AGENTS.md`, `skill/SKILL.md`), tool descriptions and the saved plan format (new optional fields). All of it is in the draft PR for his yes; nothing is merged. No dependency was added.

## Part 0: prompt 22's gap

4. **Diagnosed first, in a bare page** (`lockdown.js` and a counting server outside the repo). With only the view's CSP: `location.href`, `assign`, `replace`, an anchor click, a meta refresh, `window.open(_self)` and an SVG link each sent a request; WebRTC sent STUN packets, directly and from nested frames (srcdoc, `javascript:`, a closed shadow root, `setHTMLUnsafe`, `innerHTML`, `DOMParser`, a Range fragment). The Navigation API's `navigate` event does not fire in an opaque-origin sandbox, and Chrome ignores CSP `webrtc 'block'`, so neither could be the fix.
5. **The fix.** The view now sits inside a holder frame of the editor's own origin, with no script, whose CSP has `frame-src 'none'`: the browser blocks every self-navigation of the view before a request leaves (srcdoc still loads). A lockdown script runs before anything else in the view: it removes the `RTC*` globals and refuses frame elements however they are made (createElement, every insertion method, innerHTML and its relatives, `document.write`, `execCommand`), all non-configurable. Views that hold frame or `shadowrootmode` markup are refused when made or changed, with words. The security e2e fails if the test server gets any request; it got none (`[]`). With the fix taken out, it fails.
6. **Print/PDF and PNG** are click-tested: the PNG download is a real PNG; print opens with the view's picture (the dialog itself is stubbed, as a test can't press Print).

## Part 1: the placeholder timeline

7. **Computed, never stored.** `placeholderTimeline(plan, rate, radio)` in core makes the cards from the plan every time, so a line or shot change shows at once and nothing can drift. Only `preview: {at}` is stored, meaning "this plan was seen as a video".
8. **A-roll and B-roll** come from the layout: the speaker's layouts (face-close, face-full, custom) are A-roll; a screen, a face-over-screen split and B-roll are B-roll (the picture changes).
9. **Lengths.** A read line runs its spoken seconds plus a 0.3 s breath; otherwise `estimateLength` at the person's rate; never under 1 s. A recording made for different words no longer counts (it shows as an estimate, "read it again").
10. **The video's shape** is the project's frame size (vertical 1080×1920 for a new video).
11. **Reordering** a card runs `plan/reorder`: one undo step, the same as moving the line in the script.
12. **"Still to film".** Once a plan was seen as a video, the cut builder keeps a card's length for a line with no clip and puts a "Still to film · Line 4" marker over it, so the cut keeps its shape. Check the cut lists it as "Still to film, at 0:07.". Lines that were filmed are trimmed to their real words, as before.
13. **Where it opens.** A "See it as a video" chip in the stage strip at Shots (not orange: Ready to edit stays the one orange action), a Video tab in the dock, and Claude's `timeline_preview`. Play is the pane's one orange button.
14. **The Timeline view template plays** (a Play button, a playhead that runs once and stops; no looping animation).
15. **Draft export** is made in the browser with mediabunny (already a dependency): the cards drawn as they play, the radio edit's voice under them, saved as "<title> (draft).mp4". It never goes into the media library or the timeline.

## Part 2: the radio edit

16. **Recording.** "Read it out" shows one line at a time, large (Film view's one-line prompter). The mic starts only inside the record button's handler and stops after each line. The spoken span (first sound to last) sets the card's length.
17. **The check** uses the same speech engine as clips (Cobble's whisper.cpp when the companion runs, else Whisper in the browser). Under 60% of the script's words heard in order, it asks "That sounded different from the script. Keep it, or redo?". If no engine can run, the length still counts and nothing is claimed about the words.
18. **The audio is kept on the device** (IndexedDB, keyed by project and line), apart from the media library. The plan keeps only lengths and who read each line.
19. **The voice: the Mac's own `say`, through the bridge.** Research (kept short):
    - Kokoro-82M: the weights are Apache-2.0, but kokoro-js turns words into phonemes with the `phonemizer` package, which is espeak-ng (GPL-3.0). Rejected (no GPL).
    - Piper: MIT, but its phonemes come from espeak-ng (GPL-3.0). Rejected.
    - Meta MMS-TTS: CC-BY-NC-4.0. Rejected (not for commercial use).
    - Cloud voices: not on by default, by the prompt.
    - SpeechT5 in transformers.js: MIT, no phonemizer, but a large download, and its files are not in our model bucket. Kept as the later option for hosted Cobble and Windows.
    - Chosen: `/usr/bin/say` on the person's Mac, run by the bridge (`/voice`, `/voice/say`, behind the pairing token like every other route). No network, no download, no new dependency, nothing to add to `scripts/upload-models.mjs` (so nothing was).
    - **Speed, measured:** 7.06 s of speech made in 0.42–0.62 s, about 15× faster than real time; the first call includes loading the voice.
    - **Voices offered:** Samantha (American), Daniel (British), Karen (Australian); Moira and Alex if one is missing. At most 3.
    - Hosted and Windows: no voice yet; it says "No voice on this computer yet. Record it yourself instead." Recording works everywhere.
20. **Never the final audio** unless the person ticks "Use this as voice-over", and then only when every line with words has audio. Then, after a full build, the read-through goes on its own track, "Voice-over (read-through)", replaced on every build so it is never doubled.
21. **The timing everywhere.** The script header ("about 41 s"), the canvases' data and prompt 17's on-line check use the spoken seconds for read lines. The check says "The hook takes 5.2 s to say. Keep it under 4.4 s." when a hook within its word limit is slow to say (limit ÷ 2.7 words a second).

## Part 3: the inspiration timeline

22. **The reel's beats** are its cuts (`cutTimes`, from studying it), or its spoken pieces when no cut was seen. The first beat is the hook; the payoff is the beat at the time the breakdown names ("Lands at 0:26"), else the last. Thumbnails are the study's frames when this session still has them (they are not stored), else plain blocks.
23. **The numbers**: how often each cuts (length ÷ beats), when each hook ends and when each payoff lands, in one sentence. Lines link hook to hook, payoff to payoff, and up to four beats between by where they fall.
24. **Match its pacing.** With Claude connected, the button asks Claude, which proposes through `compare_pacing`. Without Claude, Cobble proposes from the numbers alone (the payoff earlier; a B-roll cut on the longest talking line). Each proposal has its numbers (`why`, required), and is accepted or declined one by one; accepting is one undo step. A proposal whose new words repeat 5 or more of the reel's words in a row is refused.
25. **Where it opens.** The studied reel card's "Compare with my plan", the reel picker in the Video tab, and an Inspiration chip's "Compare" in the @ menu's chips. The Compare view template (prompt 22) still shows the reel's words beside the plan.

## Part 4: tools and playbook

26. **Tools**: `timeline_preview` ("See the plan as a video"), `radio_edit` ("Read the script out"), `compare_pacing` ("Compare with a studied reel"), `timeline_look` ("Look at the video preview"). They are registered with the plan tools, so the agent's allowlist has them.
27. **The offer once.** After shots, the context asks Claude to offer "Want to see it as a video before you film?" once per video. The storyboard offer (prompt 22) now waits for the next turn, so two offers never come at once.

## Tests

28. **The fake mic.** On this Mac, Chrome's fake audio device never answers getUserMedia (the TCC state noted in `voiceover-lib.ts`). The e2e asks it first, then, after 3 s, plays the same `say` speech through a generated track. The run says which answered (here: the speech track, every time). The mic is still only asked for after record is pressed.
29. **The speech check in e2e** hears through a stand-in (`__cobbleE2EHear`, dev builds only), so no Whisper model is downloaded in a test. It makes line 1's first take "sound different", to test Keep it, or redo?.
30. **The generated shoot** for "Ready to edit" is `e2e/plan-shoot.ts`, the in-test shoot made with `say` and ffmpeg (six lines, one never filmed). The test builds the cut the way the Making the cut screen does (`runCutBuild`).
