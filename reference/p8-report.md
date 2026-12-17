# Prompt 8 report

## State on arrival

Started 00:45 on 18 December, on `main` at 04e7e42f, with a clean tree.

- Unit suite PASS: web 3,645, core 7,190, desktop 873, bridge 44, and the smaller packages.
- Production build PASS.
- MCP browser tests PASS, 13 of 13 (`agent-bridge*`, `cobble-*` specs).
- `docs/reference/` has six screenshots. The ones I opened show an agent tool's demo and its setup docs, not a video editor, so the UI bar in Part 3 is the public pages of CapCut, Descript and Screen Studio.
- `eval/real/` does not exist.
- The speech model was cached only in the eval browser profile, under `127.0.0.1:5392`.

## Part 1: transcription

### What was failing, before any change

Eleven clips, all made from one known script by `eval/make-transcribe-set.mjs`, with every sentence's real start known. `eval/transcribe-run.mjs` drops each clip into the editor in real Chrome, one fresh browser per clip, and scores the words with `eval/transcribe-score.mjs`. The browser model was already cached, so download time is not counted.

| Clip | Length | Browser path (before) | Word errors | Start error, median / worst |
| --- | --- | --- | --- | --- |
| iPhone HEVC `.mov`, portrait | 36 s | 20.2 s | 0% | 0.01 / 0.02 s |
| iPhone H.264 `.mov` | 36 s | 19.3 s | 0% | 0.01 / 0.02 s |
| Screen recording, 2880×1800, 60 fps, British voice | 38 s | 19.6 s | 0% | 0.01 / 0.02 s |
| Portrait H.264 `.mp4` | 36 s | 22.3 s | 0% | 0.01 / 0.02 s |
| Variable frame rate | 36 s | 20.4 s | 0% | 0.01 / 0.02 s |
| Music under the voice | 36 s | 8.2 s | 1% | 0.36 / 0.43 s |
| 42 s of silence first | 77 s | 21.3 s | 0% | 0.01 / 0.02 s |
| Voice memo `.m4a` | 36 s | 24.3 s | 0% | 0.01 / 0.02 s |
| Five minutes | 296 s | 138.9 s | 0% | 0.01 / 0.02 s |
| No audio track | 12 s | **wrong message**: "The audio of this clip could not be decoded." | – | – |
| Thirty minutes | 29.5 min | **tab crashed, 3 of 3 runs**, and took every later clip in that tab down with it | – | – |

Causes, found before fixing:
1. **30 minutes crashes the tab.** The whole file goes into ffmpeg.wasm's memory and comes out as 48 kHz stereo float WAV (about 680 MB for 30 minutes). That is decoded again into an AudioBuffer, then copied to 16 kHz. The tab runs out of memory.
2. **No audio track** is reported as a decoding failure, with no next step.
3. **Every clip reloads the 1.6 GB model.** A new worker is made for each clip and closed after it, so a 36 s clip takes about 20 s, mostly loading.
4. **Each pause costs a full model run.** Speech is split by loudness, and each span is run on its own. That is why music under the voice (one long span) was faster but looser.
5. **Speed, settled:** 138.9 s for 296 s of footage is 0.47 s per second of footage, 2.1× faster than real time. Prompt 7's 156.6 s for five minutes was right; "about 2 s per 1 s" was wrong (it was the inverse).
6. **The model downloaded again on each new address.** `pnpm cobble` already keeps one port in `.cobble/config.json`, but every eval run used a new port. The companion engine below keeps its model in one place on disk, so the address no longer matters.

### The companion engine

whisper.cpp 1.9.6 (MIT), built on this Mac with Metal in 23 s, and Whisper Large V3 Turbo quantised to 5 bits (547 MB, MIT weights) in `.cobble/models/`. On the five-minute clip, run directly:

| Settings | Time | Word errors | Start error, median / worst | Notes |
| --- | --- | --- | --- | --- |
| defaults | 27.8 s (while tests ran) | – | – | invented repeated lines ("the sound was the noise") |
| `--vad` | 10.5 s | 1.9% | 38.9 s | voice detection leaves word times in the shortened audio's clock: unusable |
| `-mc 0` | 11.1 s | 0% | 0.45 / 1.56 s | no invented lines; segment times only |
| `-mc 0 -nfa -dtw large.v3.turbo` | **12.7 s** | **0%** | 0.14 / 0.31 s | DTW needs flash attention off, or it is silently skipped |

DTW starts are always late, by 0.07 to 0.31 s, which would clip a first syllable at a cut. That is fixed below.
