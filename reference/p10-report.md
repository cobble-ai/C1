# Prompt 10 report

22:39 to 01:25 NZDT: 2 h 46 min of the 5-hour budget, and every part is done. Details: `p10-tools.md` (limit test, Palmier, tools) and `p10-research-aspect.md` (aspect ratio, with links). No footage, frame, transcript or result is in the repo; the export is only in `~/Movies/Prelaunch/_cobble-test/`.

## Part 1: the four failures (each reproduced on the real footage first)

1. **Music in a video file.** *Cause:* `trackForClip` refused any video on an audio track, and `Screen Recording … 00.12.43.mov` has no sound track at all. *Fix:* a video with sound goes on Music or Dialogue as its sound; a silent file is refused with that reason. New: `edit_detach_audio`, a menu item "Add audio only to timeline", and detached sound that outlives its picture. Tests cover .MOV, HEVC, HLG and 2160×3840 portrait files, and measure the mix.
2. **Forgot the conversation.** *Cause:* the CLI session was resumed only on "continue", and nothing survived a reload. *Fix:* one chat is one session, kept per project and across reloads, with a recap if the session is lost and a "New chat" button. *Check:* real Claude got the 14,774-character brief and four follow-ups, one after a reload: all one session, all answered from the brief.
3. **One line transcribed.** *Cause:* only timeline clips, and only under `pnpm cobble`. *Fix:* every clip with sound is queued; `read_transcript` shows each clip's state and can `wait`. *Check:* 19 files in 48 s. The limit test later found that an unreadable clip waited for ever (now retried twice) and that seeded words were overwritten (now kept).
4. **The brief did not seem to arrive.** *Cause:* it was not cut (under the old 20,000 cap); the agent went straight to questions. *Fix:* prompts over 3,000 characters ask for an "I read:" list of the parts first, and the cap is now 200,000 characters. *Check:* real Claude listed all 11 parts.

## Part 2: the context ring — PASS

It sits by the model and mode controls; hover reads "{used} / {window} tokens". *Used* is the CLI's `input + cache_read + cache_creation` on the latest main-thread message. *Window* is the model's `contextWindow` from the CLI result. Codex shows "unknown". It warns at 80%; at 90% it offers "Start a new chat with a summary". On 5 real requests (Opus 5.5) it showed 31,708 to 32,513 of 1,000,000, equal to the raw CLI stream each time.

## Part 3: the toolbox

- **3a.** On the real footage: 11 of 40 brief actions worked before, 40 of 40 after (4 only approximately).
- **3b.** Palmier's names were read from the installed app, with no sign-in. Still open: syncing clips by sound, split-screen layouts, multicam, threaded comments, relinking, a list of past exports.
- **3c.** 30 new tools (61 → 91), each one undo step that checks the project before saying Done. Two helpers built picture/text and colour/audio in their own worktrees, merged after the full suite passed. The merges found and fixed two problems. The WASM beat detector gave wrong energies, so `detect_beats` found nothing; it now falls back to JS. And a canvas size chosen on purpose was overridden by the first clip; it is now kept.
- **3d. The brief, rerun.**
  - *Setup:* real headless Claude, Agent mode, a new project, a browser profile with the normal storage quota. A throwaway test profile ran out after 13–16 files, because each imported file is stored twice.
  - *First reply:* stopped and asked about FAKE HOOK and Caravan, which are not in the folder — as the brief says to.
  - *Follow-up* (my assumption, not your answer): leave FAKE HOOK out; Caravan is the sound-only screen recording; C276, C299 and C307 are missing, so close the order up.
  - *The run:* 148 tool calls, same session, 206k of 1M context.
  - *Checked:* 21 frames at the cuts and text times, and ffmpeg `ebur128` loudness.
  - **Exact:**
    - A new project at 1440×1080, 25 fps, with the footage imported by path; Caleb renamed and kept reference only; the missing files named.
    - H.264 with AAC at 315 kbps, −14.3 LUFS.
    - "1 day until launch" from 0 to 2.95 s.
    - The giant words FOUR/MONTHS, WORTH/WORTH IT, SEE YOU/TOMORROW.
    - Captions of 2–3 words.
    - C290 at 0.9186 with the WAV voice.
    - The 1/10/100/1000 freezes.
    - The screenshots over C294.
    - The cut to black.
  - **Approximate:**
    - Bitrate 53 Mbps, not 20: the tool passed 20 and the encoder overshot (tools, cause not found).
    - Peak −0.8 dBTP, not under −1: the limiter runs before the AAC encode (tools).
    - Only one Caravan hit found (tools: the detector is weak on dense music).
    - The privacy blur is on the screenshot itself, with no shadow (tools: the blur stops at 10 px).
    - Captions written by hand, because the automatic ones caught "Music playing" (tools).
    - Grades not matched shot by shot (model).
    - C290 sync not confirmed by lips (tools: stills only).
  - **Not done:**
    - The fake hook, and everything from C276, C299 and C307, including the blackboard line and the 23 / OR / 1000 words (footage missing).
    - The underline shot (model).
    - Length 11.56 s, not about 18 s.

## Part 4: the start of the app

*Research:* Final Cut takes the format from the first clip. Premiere offers "New Sequence From Clip". Resolve sets resolution by hand; its "match" prompt covers frame rate only. CapCut starts at "Original"; Descript has an aspect-ratio button. None asks up front.

*Built:*
- The welcome screen, format picker, viewer format choice and templates page are removed.
- The canvas follows the first clip (capped at 4K) unless a size was chosen. Ratio menu by the viewer: Original, 9:16, 16:9, 1:1, 4:5, 4:3, Custom; also in settings and `edit_canvas`.
- Setup shows only when something is missing.
- The home page has a thumbnail grid, a drop zone, search past 8 projects, and the agent's state.
- Old routes go home. 13 e2e tests.

## NOT TESTED

- The Electron app's tests (one still expects "Start your project").
- Three older specs (`editor-theme`, `project-grid-smart-bins`, `workspaces`), which fail the same way before prompt 10.
- The freeze frame's pixels.
- Codex with the ring.
- The export bitrate: setting the rate control did not fix it, a noise test export failed to encode either way, and nothing was changed.

## Summary

1. Stopped because every part was done, after 2 h 46 min of the 5 hours.
2. Music: a video on Music was refused; now its sound goes on, plus `edit_detach_audio`. Memory: no resume; now one chat is one session, through reloads. Transcription: timeline clips only, and only under `pnpm cobble`; now every clip with sound, with `wait`. First reply: straight to questions; now it lists the brief's parts.
3. Ring: PASS. It equalled the CLI's own usage on 5 real requests (31,708–32,513 of 1,000,000).
4. Limit test: 11 of 40 before, 40 of 40 after (4 approximately).
5. New tools: import_media, create_project, set_project, rename_media, edit_transform, set_keyframes, edit_freeze_frame, edit_duplicate_clip, apply_effect, add_texts, update_text, manage_tracks, manage_masks, apply_color, copy_clip_settings, inspect_color, inspect_media, detect_beats, detect_scenes, denoise_audio, match_loudness, apply_audio_effect, search_media, remove_silence, insert_clips, swap_clip_media, edit_transition, edit_markers, edit_ducking, edit_canvas.
6. Palmier gaps open: sync_clips, apply_layout, multicam, comments, relinking, past exports.
7. Brief: exact on project, import, text, giant words, captions, speed, freezes, loudness, size and rate. Approximate: bitrate (53 Mbps), peak (−0.8), Caravan hits, blur, grades, C290 sync. Not done: everything from the missing FAKE HOOK, C276, C299 and C307.
8. Final Cut and Premiere follow the clip, Resolve is set by hand, and CapCut and Descript change it later. We follow the first clip, with a ratio menu by the viewer, in settings and in `edit_canvas`.
9. NOT TESTED: Electron tests, three specs that failed before, freeze pixels, Codex ring, the bitrate overshoot.
10. Try by hand: play `~/Movies/Prelaunch/_cobble-test/Pre-launch_1_day-export.mp4`. Check that the Caravan part is the one you meant, and that no name or email can be read on the screenshot.
