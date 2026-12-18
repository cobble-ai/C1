# How editors decide a project's size and ratio (prompt 10, part 4)

Read December 2026 from vendor help pages where one exists. Where only third-party guides or forum posts were found, that is said.

| Editor | Who decides the size at the start | Where it is changed later |
| --- | --- | --- |
| **CapCut desktop** | Nothing is asked up front. The ratio menu starts at "Original" (third-party guide; CapCut has no official page that says what Original sets). | Select an empty part of the timeline, then Details → Modify → Aspect ratio. Resolution is a separate field there. ([guide](https://www.alphr.com/capcut-how-to-change-aspect-ratio/), [CapCut: change the canvas, not the clip crop](https://www.capcut.com/resource/how-to-change-canvas-size)) |
| **Final Cut Pro** | The first video clip added sets format, frame size and frame rate. If the first clip is audio or a still, it asks. Control-click a clip → New Project makes one that matches it. ([Apple: conform frame sizes and rates](https://support.apple.com/guide/final-cut-pro/ver3363b44e/mac)) | Select the project, then Modify Project Settings. Almost every setting can change. ([Apple: modify a project's settings](https://support.apple.com/guide/final-cut-pro/ver4353c0d3/mac)) |
| **Premiere Pro** | A sequence is made from a clip (New Sequence From Clip, or drag clips onto the New Item button) and takes the first clip's settings. ([Adobe: sequence settings](https://helpx.adobe.com/premiere-pro/using/change-sequence-settings.html)) | Sequence → Sequence Settings. Oversized clips are cropped until you use Set to Frame Size, or Default Media Scaling in Preferences. |
| **DaVinci Resolve** | Project Settings → Master Settings → Timeline Resolution, set by hand. The "match first clip" prompt only offers frame rate, and frame rate locks once clips exist. ([Blackmagic forum](https://forum.blackmagicdesign.com/viewtopic.php?p=773544)) | The same Project Settings panel. Clips that do not match are scaled by "Mismatched Resolution Files" (default: scale to fit). |
| **Descript** | A composition has a ratio from the template or start; nothing asks first. | The rectangle icon at the top left of the scene editor: Landscape, Portrait, Square, Other, with Fit or Fill chosen first. ([Descript help](https://help.descript.com/working-in-projects/aspect-ratio)) |

## Verdict on the hypothesis

- **Most set it from the first clip: partly right.** Final Cut and Premiere do, Final Cut automatically on the first video clip. Resolve does not (it only offers the frame rate). CapCut and Descript start from a default and let you change it. Resolve's resolution stays a manual project setting.
- **Changed later from a control near the viewer or in project settings: right.** Descript and CapCut put it in the editing view (top left of the scene, Details panel). Final Cut, Premiere and Resolve put it in a project or sequence settings dialog.
- **None asks up front: right.** Final Cut asks only when the first clip has no picture size (audio, a still).
- A thing every editor shares: changing the size later does not rescale the clips for you. Premiere crops, Resolve scales to fit by setting, Descript has Fit or Fill. Cobble keeps its existing rule (graphics keep their proportion to the frame; the frame change is one undo step).

## What Cobble does with this

The canvas follows the first clip added to an empty project (its orientation and size, long side capped at 4K). A ratio menu next to the viewer (Original, 9:16, 16:9, 1:1, 4:5, 4:3, Custom) and project settings change it later, as one undo step. No format question at the start.
