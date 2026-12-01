# Agent bridge gaps

The bridge can read the project, timeline, media library, transcript, and takes, look at preview frames, and edit by keep, cut, trim, split, reorder, delete, add clip, add text or shape, caption style, words per caption, text, volume, and speed. It can undo, redo, play a range, and open the export dialog.

These parts of the editor are on screen and have no tool yet:

- Importing a file, bins, smart bins, and labels.
- Recording a screen, camera, or voice-over take. Those recordings, and speech takes after a transcription, can be listed. Choosing a speech take from the bridge is not a tool yet; the Takes panel does that by hand, and that choice is locked.
- Color, looks, scopes, and OCIO.
- Effects, transitions, and effect presets.
- Keyframes, the graph editor, masks, and motion tracking.
- The audio mixer, fades, ducking, and hosted plugins.
- Markers and comments, beyond being listed in `read_timeline`.
- Multicam, nests, and the motion / 3D tools.
- Transform, crop, and blend, beyond placing an overlay.
- Text animation, stickers, and SVG, beyond setting the words of a text overlay.
- Export codecs and the save itself. `export_project` only opens the dialog.
- Source monitor, trim monitor, and clipboard edits.
- Settings, watch folders, and the older in-editor chat that asks for an API key. The bridge does not use that chat.
