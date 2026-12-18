# Prompt 10, part 3: tools against the brief, Palmier, and the UI

## 3a. Limit test: the brief's actions on the real footage

`apps/web/e2e/real-limit.spec.ts` tries each action through the agent's tools, on the 23 real files, in a test browser. It needs `COBBLE_REAL_FILES` and `COBBLE_REAL_OUT`; results stay outside the repo. "Before" was run after the part 1 fixes, and "after" at a86766c6. Strict counts: before, **11 of 40** worked; #36 ignored the region, #38 was not a real cut, and #39 opened the dialog. After, **40 of 40** reported working. Four of those are only approximate (marked ≈ below).

| # | Action | Tool | Before | After | UI can do it | Gap left |
|---|---|---|---|---|---|---|
| 1 | New project 1440×1080, 25 fps | create_project | no tool | works | yes | |
| 1b | Project size and rate | set_project | no tool | works | yes | |
| 2 | Import by path, referenced in place | import_media | no tool | ≈ 16 of 23 | yes (drop, chat) | The browser cannot reference a file in place, so each file is copied into its storage, twice (once for the import, once in the project's database). The test browser ran out of quota after 16 files. |
| 3 | Rename a file | rename_media | no tool | works | yes | |
| 4 | Reference only | rename_media | no tool | works | bins only | |
| 5 | Every clip's words | read_transcript (wait) | works | works | yes | |
| 6 | Clip from a source range | edit_add_clip sourceIn/Out | fails | works | yes | |
| 7–8 | Separate WAV; picture-only clip | edit_add_clip | works | works | yes | |
| 9 | Unlink a clip's audio | edit_detach_audio | works | works | yes | |
| 10–12 | Mute, speed 0.9186, one-frame nudge | edit_volume, edit_speed, edit_reorder | works | works | yes | |
| 13 | Music from a video file's sound | edit_add_clip on Music | works | works | yes (new menu item) | |
| 14 | Drum hits in the music | detect_beats | no tool | ≈ | no | It gave 120 BPM at confidence 0 on the real track: the energy detector is weak on dense music. |
| 15 | Volume keyframes with easing | set_keyframes | no tool | works | yes | |
| 16 | Light denoise | denoise_audio | no tool | works | yes | |
| 17 | Match voice loudness | match_loudness | no tool | works | no | |
| 18–19 | Crop and fill; zoom and centre | edit_transform | no tool | works | yes | |
| 20 | Keyframed zoom | set_keyframes | no tool | works | yes | Built from scale and position keyframes. |
| 21 | 4-frame freeze | edit_freeze_frame | no tool | works | yes | Not checked by pixels. |
| 22–23 | A still on top: size, position, rotation | edit_add_clip, edit_transform | works / no tool | works | yes | |
| 24 | Drop shadow | apply_effect | no tool | works | yes | |
| 25 | Duplicate a clip | edit_duplicate_clip | no tool | works | yes | |
| 26 | Blur a region over a still | apply_effect (+ manage_masks) | no tool | ≈ | yes | The GPU blur stops at 10 source pixels. |
| 27–28 | Text: font, colour, shadow, exact frames; then change it | add_texts, update_text | no tool | works | yes | |
| 29 | Captions: system font, white, shadow, 2–3 words | edit_captions | works | ≈ | yes | The reply named Roboto, not the system font. |
| 30 | Captions hide under other text | edit_captions hideUnderText | fails | works | no | A snapshot: run it again after moving text. |
| 31–32 | Grade; hue-range saturation | apply_color | no tool | works | yes | Temperature is mapped to the editor's scale. |
| 33–34 | Copy a grade; colour stats | copy_clip_settings, inspect_color | no tool | works | yes / no | |
| 35–36 | Frames; a zoomed region | read_frames | works / ignored region | works | yes | |
| 37 | Frames of a file not on the timeline | inspect_media | no tool | works | yes (source monitor) | |
| 38 | Cut to black where the music ends | edit_trim | not a real cut | works | yes | |
| 39 | Export 1440×1080, 25 fps, 20 Mbps, AAC 320, −14 LUFS, −1 dB peaks | export_project | opened the dialog | works (dry run here; a real export in 3d) | yes | MP4 with H.264 only. |

## 3b. Palmier Pro's tool list against ours

Palmier's tool names were read from the installed app (`strings` on `/Applications/PalmierPro.app/Contents/MacOS/*`). Reading them this way needs no sign-in and changes nothing. The list in prompt 10 is a subset of what the app holds. Generative tools (`generate_video`, `generate_image`, `generate_audio`, `upscale_media`, `add_generation_prompt`, `list_models`, `search_voices`) and account tools (`get_account`, `get_usage`, `manage_account`) are left out.

| Palmier | Cobble before prompt 10 | Cobble now |
|---|---|---|
| get_timeline, inspect_timeline | read_timeline, read_project | same |
| get_media, get_assets | read_media | same |
| inspect_media | none | **inspect_media** (frames from a library file, by its own seconds) |
| capture_frame | read_frames | read_frames, now with **region** (zoom) |
| get_transcript | read_transcript (timeline clips only) | read_transcript for every clip, with **wait** and status |
| search_media | none | **search_media** (words across every transcript, and file names) |
| import_media, manage_assets | none (attach in chat only) | **import_media** by path, **rename_media** (rename, reference only) |
| create_timeline, manage_project, set_project_settings | create_version | **create_project**, **set_project** |
| remove_words, ripple_delete_ranges | edit_cut (words, ranges) | same |
| remove_silence | apply_style (pauses only, with a style) | **remove_silence** (pauses and the ends) |
| add_clips, remove_clips, split_clips, move_clips | edit_add_clip, edit_delete, edit_split, edit_reorder | edit_add_clip now takes **sourceIn/sourceOut**, and puts a video's sound on an audio track |
| insert_clips | none | **insert_clips** (ripple insert on every track) |
| swap_clip_media | none | **swap_clip_media** |
| edit_speed | edit_speed | same |
| set_keyframes, set_clip_properties | edit_volume, edit_fades | **set_keyframes**, **edit_transform**, **edit_freeze_frame**, **edit_duplicate_clip** |
| manage_tracks | none (made by name only) | **manage_tracks** |
| manage_clip_links | none | **edit_detach_audio** (unlink); relink is still open |
| apply_color, inspect_color, copy_clip_settings | none | **apply_color**, **inspect_color**, **copy_clip_settings** |
| apply_effect | none | **apply_effect** (any editor effect) |
| detect_beats, detect_scenes, denoise_audio | none | **detect_beats**, **detect_scenes**, **denoise_audio**, plus **match_loudness**, **apply_audio_effect** and **edit_ducking** |
| add_captions | edit_captions | edit_captions with font, colour, shadow, position and **hideUnderText** |
| add_texts, update_text | edit_add_overlay, edit_text | **add_texts**, **update_text** (exact frames, named fonts) |
| manage_exports, export_project | export_project (opens the dialog), export_versions | export_project with **size, rate, bitrates, loudness and peak**; listing past exports is still open |
| manage_snapshots | create_version, switch_version, list_versions | same (versions are named snapshots) |
| manage_comments | none | **edit_markers** (markers with labels); threaded comments are still open |
| sync_clips | none | open |
| manage_masks | none | **manage_masks** (rectangle or ellipse, with feather; it can also limit effects to the shape) |
| apply_layout | none | open (a split screen or picture-in-picture is two edit_transform calls) |
| get_multicam, manage_multicam | none | open |
| get_skills | what_can_you_do | same |

Still open against Palmier: **sync_clips** (lining up clips by their sound), **apply_layout** (split screen), **multicam**, threaded **comments**, relinking clips (**manage_clip_links**), and a list of past exports (**manage_exports**).

## 3c. What was built, and the UI abilities added

The brief's failures were built first, then the Palmier gaps, then abilities a person had in the UI with no tool. Each tool goes through the action layer as one undo step, and checks the project in code before it says Done.

- **The brief:** import_media, create_project, set_project, rename_media, edit_add_clip sourceIn/sourceOut, edit_detach_audio.
- **Picture and text** (helper): edit_transform, set_keyframes, edit_freeze_frame, edit_duplicate_clip, apply_effect, add_texts, update_text, manage_tracks, manage_masks; edit_captions extras.
- **Colour and audio** (helper): apply_color, copy_clip_settings, inspect_color, inspect_media, detect_beats, detect_scenes, denoise_audio, match_loudness, apply_audio_effect; read_frames region; export_project settings.
- **Palmier gaps:** search_media, remove_silence, insert_clips, swap_clip_media.
- **UI-only:** edit_transition, edit_markers, edit_ducking; edit_canvas (part 4).

That makes 91 tools in all, up from 61. `scripts/tool-coverage.mjs` checks that each one is offered and handled.
