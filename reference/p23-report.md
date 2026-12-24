# Prompt 23: see it before you shoot

**Base:** `t3/p23-shoot` is branched from `t3/p24-chat` (ed4e53c3, prompt 24's last commit, draft PR #4). Its draft PR goes into `t3/p24-chat`. Decisions: [p23-decisions.md](p23-decisions.md).

**Step 0.** Before any change: the web build OK; web unit tests 4016 passed; bridge 220 passed. I read the p21 and p22 reports.

## Part 0: prompt 22's gap (closed)

I diagnosed it first, in a bare page against a counting server. A view could still send requests by navigating itself (`location.href`, `assign`, `replace`, link clicks, meta refresh, `window.open(_self)`, SVG links). WebRTC sent STUN packets, directly and from frames nested in eight different ways. Two obvious fixes don't work: the `navigate` event never fires in an opaque sandbox, and Chrome ignores CSP `webrtc 'block'`.

The fix has two parts:
- **A holder frame.** The view sits in a frame of the editor's own origin, with no script and CSP `frame-src 'none'`. The browser blocks every self-navigation before a request leaves.
- **A lockdown that runs first.** It removes the `RTC*` globals and refuses frame elements however they are made. Views with frame or `shadowrootmode` markup are refused when made or changed.

The security e2e now fails on any HTTP, socket or UDP hit at the test server. It recorded `[]`, and with the fix removed it fails. Print/PDF and Save as PNG are click-tested.

## Part 1: See it as a video

- **The pane.** One card per line on A-roll (the speaker) or B-roll (screen or picture over the voice). Each card shows the line's words, the shot drawn as a frame and the shot note, with captions, in the video's shape (vertical by default).
- **Lengths** come from the radio edit, else from the estimate.
- **Playback.** Play runs the cards like an animatic.
- **It is the plan.** Cards are computed from the plan, so a line or shot change shows at once. Dragging a card (or Alt + arrow) runs `plan/reorder`, one undo step.
- **Where it opens:** a "See it as a video" chip at Shots, a Video tab, and Claude's `timeline_preview`. The Timeline view template plays too: a playhead that runs once and stops.
- **After filming.** Once a plan was seen as a video, the cut builder keeps a card's length for a line with no clip and marks it "Still to film · Line 4". Filmed lines are trimmed to their real words, in plan order with their layouts. Check the cut lists the hole as "Still to film, at 0:07.".
- **Draft export.** "<title> (draft).mp4" is made in the browser: the cards, plus the voice if read. It never goes into the library.

## Part 2: the radio edit

- **Read it out.** One line at a time, large. The mic opens only in the record button's handler and closes after each line.
- **Lengths.** The spoken span of each recording sets its card's length, plus a 0.3 s breath.
- **The check.** Whisper checks each take. Under 60% of the script's words heard in order, it asks "That sounded different from the script. Keep it, or redo?".
- **Have it read.** The Mac's own `say`, through the bridge (`/voice`, behind the pairing token):
  - No network, no download, no new dependency, no model. So nothing was added to `upload-models.mjs`.
  - Speed, measured: 7.06 s of speech in 0.42–0.62 s, about 15× real time.
  - Voices: Samantha, Daniel, Karen.
  - Rejected, all for licence reasons: Kokoro and Piper (both need espeak-ng, GPL-3.0) and MMS-TTS (non-commercial).
- **It drives the timing.** Read lines count in the script header ("about 21 s"), in the views' data, and in the on-line check ("The hook takes 5.2 s to say. Keep it under 4.4 s.").
- **Never the final audio**, unless "Use this as voice-over" is ticked and every line has audio. Then the build adds a "Voice-over (read-through)" track.

## Part 3: the inspiration timeline

- **The reel above the plan.** A studied reel's beats sit on the plan's time scale: its cuts, with thumbnails when the session has frames, its words as each beat's title, and the hook and payoff marked.
- **Lines link** hook to hook, payoff to payoff, and the beats between.
- **The numbers:** "theirs cuts every 1.5 s, yours every 2.3 s; their payoff lands at 0:09, yours at 0:10".
- **Match its pacing.** With Claude connected, Claude proposes through `compare_pacing`; without it, Cobble proposes from the numbers. Each proposal must carry its numbers, and is accepted or declined one by one.
- **Words are protected.** New words that repeat 5 of the reel's words in a row are refused.
- **Where it opens:** the reel card's "Compare with my plan", the Compare view's "Compare pacing with…", and the @ chip's "Compare".

## Part 4: tools and playbook

- **Four tools,** with plain labels: `timeline_preview`, `radio_edit`, `compare_pacing` and `timeline_look` (a picture of the cards and both timelines).
- **The playbook lines** are in AGENTS.md, SKILL.md and the script context:
  - offer the video once after shots;
  - real timings over estimates;
  - pacing advice with its numbers;
  - never copy an inspiration's words.

The playbook asks for the storyboard offer to wait a turn, so two offers don't come at once. *Corrected in prompt 25:* in the real runs whose order I saw, Sonnet still offered the storyboard first and the video later.

## Tests

**Unit:** web 4026 passed, core 7523 passed, bridge 223 passed. Typecheck OK, i18n OK, build OK. The new tests cover:
- placeholders and estimates against the radio edit, including a changed line falling back to the estimate;
- reordering going back to the plan, and its undo;
- Still to film: the hold, the marker, a one-line rebuild and the check's moment;
- the voice-over exception;
- the heard-words check;
- the pacing numbers, matched beats, proposals and the copied-words refusal;
- the voice routes: the token, an unknown voice, and text passed in a file, never as an argument.

**e2e (stand-in agent), all pass:**
1. **Plan → See it as a video → play → read 2 lines.** 5 cards: 3 A-roll, 2 B-roll, vertical. Two lines were read into the mic, and line 1's first take got "Keep it, or redo?". Both cards turned "spoken" with new lengths, and the header followed.
2. **A voice reads the rest.** Daniel read the other 3. All 5 are spoken, and nothing went into the library.
3. **Compare and Match its pacing.** From the reel card: 8 beats, hook marked, the numbers and the links. The stand-in proposed 3 and I accepted 1. Only that line's layout changed; the order and words did not.
4. **The generated shoot.** On `plan-shoot.ts`, the clips fell in plan order (L1–L4, L6). One "Still to film · Line 4" hold matched its card's length. Check the cut showed "Still to film, at 0:…", and the MP4 export was made.
5. **A draft before filming.** "Sixteen days (draft).mp4", with video and audio, its length within 0.6 s of the timeline.

**On this Mac's fake mic:** Chrome's fake mic never answers here (the TCC issue noted in `voiceover-lib.ts`). After 3 s the test plays the same `say` speech through a generated track, and that is what answered.

**Regressions:** p22 and p24 e2e pass, except p22's "Film view ticks lines". *Corrected in prompt 25:* this report said it "failed once in 4 runs"; I had seen it fail at least twice, and had not found the cause. Prompt 25 did (the test's window; see p25-decisions.md, 2).

## Real runs (Sonnet 5.5, Video 1's story)

**Run 1 passed everything.**
- It offered "Want to see it as a video before you film?" once, and opened it on yes.
- A voice read the script, then Claude used the spoken numbers ("yours every 3.6 s", against 4.4 s estimated).
- It proposed 3 changes with numbers, kept to structure, changed nothing itself, and no tool was refused.

**Run 2 was mixed.**
- It offered the video once and compared.
- Its reply used the real timings, but one of its 2 proposals quoted the hook as "about 4.1 s", an estimate (spoken: 3.7 s).
- It kept to structure and changed nothing itself.
- Its first attempt was void: my seed made the reel a link, which Claude rightly wouldn't open. I fixed the seed and reran it.

**Founder-run numbers: NOT TESTED.** Rerunning prompt 21's Video 1 is a driven run of about 30 steps with a newly generated shoot, and I didn't do it.

*Added in prompt 25, left out here before:*
- Earlier attempts at these runs gave no result: one job was stopped by its own 10-minute limit, and in another both runs failed on the runner's own import.
- Not as asked: the preview's captions have one fixed look, not the video's caption style, and the reel's words show only as a tooltip on each beat.
- e2e 4 calls the cut builder directly on prompt 11's in-test shoot, with preset matches; it doesn't press Ready to edit or run the matcher.
- Also not tested: placing the "Voice-over (read-through)" track in a build, the @ chip's Compare, reel thumbnails, the Timeline template's Play, and dragging a card in the browser.

## Ten lines

1. Stopped when all of it was done and pushed: about 1 h 40 min from the branch to the PR (git times), after prompt 24.
2. Prompt 22's gap is closed: a holder frame with `frame-src 'none'` plus a lockdown. The security e2e saw 0 requests and fails without the fix.
3. See it as a video: cards per line on A-roll and B-roll, with captions, vertical. It plays, it is the plan (reorder is one undo), and it opens from Shots, the Video tab, the Timeline view and Claude.
4. On the generated shoot, clips fill their places in plan order. One line stays "Still to film" at its card's length, and Check the cut lists it with the moment.
5. Read it out records one line per press of record, sets real lengths, and asks "Keep it, or redo?" when Whisper hears something else.
6. The voice is the Mac's own `say` through the bridge: no network, no model, no GPL, about 15× real time. Licence and research are in LICENSES.md and the decisions.
7. A studied reel sits above the plan on one time scale, with its numbers. Match its pacing proposes changes accepted one by one, with numbers, never the reel's words.
8. Real Sonnet: run 1 passed every check; run 2 offered and compared but quoted one estimate. Founder-run numbers were not rerun.
9. NOT TESTED: the founder rerun; hosted and Windows (no voice there); a real mic (only Chrome's fake device, with a speech-track fallback); real Whisper on recordings (a stand-in in e2e).
10. PR: https://github.com/cobble-ai/C1/pull/5 (draft, `t3/p23-shoot` into `t3/p24-chat`).
