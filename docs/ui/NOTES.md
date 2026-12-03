# UI touch-up

Branch `ui-touchup`. Not merged. Screenshots in this folder are before and after, at 1440×900 and 1920×1080, for an empty project, a project with a clip, and the agent mid-request.

## What moved where

- The top bar keeps the wordmark, the project name and save state, undo and redo, and Export. A version switcher sits next to undo. Manual / AI assist, Collaborate, the export queue, and Backup are no longer on that bar.
- The left rail is Media, Takes, and Versions. The other panels (audio, text, effects, transitions, graphics, generate, recipes, markers, browser, metadata, comments, settings) stay in the Effects and View menus.
- Versions compare and export sit at the top of the Versions section, not in a strip under the timeline.
- The right side is the inspector. When nothing is selected it says to select a clip. Under it is the Agent section: connection status, Show token, Copy connect command, and the line for what the agent is doing, with undo.
- The timeline toolbar keeps select, blade, snap, zoom, and add track. Ripple, slip, roll, slide, speed, hand, scrub, marker, split, and delete are under the ⋯ menu. The keyboard shortcuts for them still work.
- File → Import from phone (experimental) opens the phone transfer. File → Project backup… opens the backup dialog. Help → Keyboard shortcuts was already there.
- The pairing token is not printed on the bar. Show token reveals it. The tests read it from the DOM.

## Hidden behind a flag

Set `localStorage["cobble-show-openreel-extras"]` to `"1"` and reload. That brings back:

- Manual / AI assist
- Collaborate, on the bar and in the File menu
- Record, in the media bin and the File menu
- Stock and Recordings tabs, and the empty-bin links for stock and recording
- The export-queue button and the full left rail, including the built-in AI chat

The code for those features is still in the tree.

## What AI assist was

It is OpenReel's own chat. The button opens a connection dialog that asks for an API key or a local model, then shows that chat in place of the media panel. Cobble's agent is the person's own Claude, Codex, or Cursor over the bridge, so that toggle is hidden.

## Tool-coverage gaps

The bridge can still switch versions, edit the timeline, place captions and overlays, undo, and open export. These UI actions have no agent tool:

- Import from phone
- Project backup
- Open the shortcuts sheet
- Show or copy the pairing token
- Stock, recording, and collaborate (they were not agent tools before, and they are now behind the flag)

Ripple, slip, and the other timeline tools are in the ⋯ menu and on the keyboard. The agent still trims, splits, and changes speed by name. It does not have a tool named ripple.

## Merge conflicts

`main` is moving under the scored loop. The files most likely to conflict are the ones both sides edit, or the ones this branch edits in the editor shell:

- `apps/web/src/components/editor/EditorInterface.tsx`
- `apps/web/src/components/editor/Toolbar.tsx`
- `apps/web/src/components/editor/EditorMenuBar.tsx`
- `apps/web/src/components/editor/AssetsPanel.tsx`
- `apps/web/src/components/editor/Timeline.tsx`
- `apps/web/src/components/editor/reference-workspace.css`
- `apps/web/src/index.css`
- `apps/web/src/agent-bridge/AgentBridgeChip.tsx`
- `apps/web/e2e/agent-bridge.spec.ts`
- `apps/web/e2e/helpers.ts`

This branch does not edit `FINDINGS.md`, `eval/`, or `packages/agent-bridge`.
