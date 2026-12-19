# The journey on arrival ("before"), prompt 13 step 0

Made by `apps/web/e2e/cobble-journey-before.spec.ts` on the current code, with no app changes. It ran on the Vite dev server (gpu project, port 5417) and all 3 tests passed.

- **Fresh profile.** Each run uses a new browser context at 1280x800 with no localStorage and no saved projects. Nothing is written to localStorage, so the upstream tours show, as they would for a new person.
- **Opened as `pnpm cobble` opens it.** The address is `/?firstRun=1&bridgePort=<free port>`. `firstRun` is what `VITE_COBBLE=1` turns on, and the free port means the page never looks at 47321.
- **Footage.** Only the generated plan shoot (`eval/runs/plan-shoot`, from `eval/make-plan-shoot.mjs`): 5 talking clips, a screen recording and a coffee B-roll, plus its `plan.txt`. No real footage was used.
- **Words.** The clips' words come from the shoot's manifest through the transcript store's own path, as the plan specs do. Hugging Face is blocked, so no speech model downloads.
- **`noagent`.** Nothing listens on the bridge port.
- **`agent`.** This is a **fake agent**: the bridge's real HTTP server and relay (packages/agent-bridge), started with the page's token. "Claude Code" is checked in, the skill is marked installed, and `AgentRuns` uses the agent-panel spec's fake CLI (`packages/agent-bridge/src/fixtures/fake-agent.mjs`). The editor line reads "Connected · Claude Code". No chat message was sent.
- **Pick one.** Line 1 is a "Pick one" line. The spec picks talk-01.mp4 for it, as a person would.
- **No build question.** The build asked nothing on this shoot (0 questions), so there is no `08b` shot. Only the plan-flow spec widens the B-roll by code to force a question.

Shots are `<nn>-<name>-<agent|noagent>.png`. The extra shots are 03b (editor tour), 05a (Home after New project), 05b (New project and New video side by side), 07b (after Pick one), 08c (cut done), 11b (exporting), 13 (Home at the end) and 20–25 (routes typed directly).

## Screens

### 01 First open (`01-first-open-*`)
- **Reached by:** a fresh profile at `/?firstRun=1`.
- **No agent:** the **"Set up Cobble"** screen.
  - It has two cards: "Connect your agent" (Claude Code / Codex / Cursor tabs, with a `claude mcp add … "<your cobble folder>/packages/agent-bridge/bin/cobble-mcp.mjs"` command) and "Add the editing skill" (an `ln -sfn <your cobble folder>/skill …` command). Below them it says "Speech model: it downloads when you transcribe your first clip.", then **Skip for now**.
  - It leads to Home.
- **Fake agent:** no setup screen at all. The page goes straight to Home.
- **What is confusing:**
  - The commands have `<your cobble folder>` placeholders the person must fill in themselves.
  - "Looking for pnpm cobble…" names a command the person may never have run.
  - "Each one turns green by itself" gives no sense of how long to wait.
  - Skip is the only way forward when nothing is set up, and once skipped the screen does not come back. Getting it back takes Help > Set up Cobble.

### 02 Home (`02-home-*`)
- **Reached by:** Skip for now, or directly with the agent.
- **What it shows:**
  - "Drop footage here to start a new video", with **Choose files** and **Open the sample shoot**.
  - "No projects yet. Start a new one."
  - Two buttons at the top: **New project** and **New video**, the second as the primary button.
- **Where it leads:** Choose files, a drop and New video go to New video. New project goes to the editor. Open the sample shoot was not tried.
- **What is confusing:**
  - **New project and New video sit side by side with no hint of how they differ** (see 05b).
  - "Start a new one" does not say which one.
- **Status line on Home:**
  - noagent, first visit: "No agent connected", grey with no dot.
  - noagent, later visits: "● No agent connected" with a red dot (05a). At the very end it read "● Connecting" (13-noagent), because the page was still retrying the empty port.
  - agent: "Paired · no agent found yet" on 01 and 02, even though the fake CLI was found and ready. The editor's chat line said "Connected · Claude Code" at the same moment. Home only read "Connected · Claude Code" after the editor had been opened once (05a-agent, 13-agent).
  - **The same agent reads "no agent found yet" on Home and "Connected" in the editor.** Home cannot know the agent can run until the editor's panel has asked for the CLI check.

### 03 New project: what it opens (`03-new-project-opens-*`, `03b-editor-tour-*`)
- **Reached by:** New project on Home.
- **What it opens:** the full editor straight away (`#/editor`): an empty "New Project" at 1920×1080, with Chat, Media, Viewer, Inspector and Timeline.
- **Leftover upstream screen:** the **"Welcome to OpenReel"** tour opens over it ("tools on the left, playback in the center…", 6 steps, Skip Tour / Next).
  - It uses the old product name and describes a layout that is not Cobble's (the chat is on the left).
  - Every editor click is blocked until it is closed. It shows on every fresh profile, in both agent states.
- **Chat in noagent:** "Your agent is not ready yet." with "● No agent connected · Connect".
- **Dead end:**
  - The empty project offers no plan, script or "add clips" step, only the editor's own import.
  - From here a person cannot reach Script. Script has no button on Home, on the project card or in the editor menus. The editor's Plan tab says "This project has no plan yet. · Make a plan", which goes to the Plan view, not Script. "Edit script" only appears once a plan exists.

### 04 Script (`04-script-*`)
- **Reached by:** typing `#/project/<id>/script` for the New project's id. No button gets there for a new project (see 03).
- **What it shows:**
  - The header reads "Home · Script · 2.7 words a second, the usual rate" — a reading-speed note with no context.
  - A doc with one "Hook" row whose placeholder reads "The first thing you say".
  - Script check on the right: "Nothing to check yet." and "Rules".
  - A Shot checklist button.
- **Left panel, noagent:** "Write with your agent · Connect your agent to write with Cobble · ● No agent connected · Connect · You can write the script by hand without it."
- **Left panel, agent:** an agent chat that asks "What's this video about? One sentence is enough."
- **Where it leads:** only Home (link). No button goes on to New video or "Add clips". On Home the project card offers **Add clips** only once the script has lines.
- **What is confusing:**
  - The chat with the agent is in two places: the editor's left panel and Script's left panel.
  - Script is a project screen no one can find.

### 05 New video: what it opens (`05-new-video-opens-*`, `05b-new-project-vs-new-video-*`)
- **Reached by:** New video on Home (`#/new-video`). This is a different project from the one New project made.
- **What it shows:**
  - "Your clips · Required" with "Drop your clips here" and "Choose from your computer".
  - "Your plan · Optional" with two tabs, **Paste it** and **No plan**. The paste box says "Paste your script or plan here. A chat answer, a Google Doc or a note all work."
  - **Use with Claude or ChatGPT.**
  - A footer: "Add at least one clip to continue.", **Skip to editor**, and **Continue** (disabled).
- **05b** shows the difference: New project opens the editor under a tour; New video opens a guided two-panel page.
- **What is confusing:**
  - "Skip to editor" duplicates New project, but here it also imports the clips and places the main footage.
  - There is no "My script" tab unless the project already has a script, and New video always makes a new project.

### 06 New video with clips and a pasted plan (`06-new-video-clips-plan-*`)
- **Reached by:** the 7 clips added through the file input, words adopted, `plan.txt` pasted.
- **What it shows:**
  - Each clip has a thumbnail, a length, "Transcribed" and a kind menu (Talking, …). The screen recording and the B-roll are below the fold.
  - "Found 6 lines, 6 shots, 4 layouts".
  - Agent only: a **Tidy with my agent** button next to Use with Claude or ChatGPT.
- **What is confusing:**
  - The pasted plan scrolls inside a small box, and its first line (COBBLE PLAN / HOOK) is out of view.
  - "6 shots" and "4 layouts" are two counts of nearly the same thing.
- **Where it leads:** Continue goes to the Plan view.

### 07 Plan (`07-plan-*`, `07b-plan-after-pick-one-*`)
- **Reached by:** Continue (`#/project/<id>/plan`).
- **Header:** the project name, which is the first clip's file name ("talk-01"). Then step chips **1 Clips and plan · 2 Check the plan · 3 The cut**, a chip "From your paste", and "Style: none · Change".
- **Rows:** Line, Words, a Layout menu and the Clip status for each line.
  - Hook: Matched.
  - 1: **Pick one** (talk-01 "Cobble's pick" or talk-02, plus "Another clip").
  - 2: **Missing**, "No clip says this line", with Add a clip / Drop the line.
  - 3: Matched, with the screen recording.
  - 4: Matched, with the B-roll.
  - End: Matched.
- **Right side:** "Unused clips" (talk-05.mp4) and "Missing lines" (line 2, with the same two buttons again).
- **Footer:** "4 matched · 1 needs you · 1 missing" and **Make the cut**.
- **07b:** after picking talk-01, line 1 reads "Matched · your choice" and the footer reads "5 matched · 0 needs you · 1 missing".
- **What is confusing:**
  - The step chips look like buttons, but it is unclear whether they can be clicked.
  - Missing lines appear twice: in the row and on the right.
  - Make the cut is enabled while a line still "needs you".
  - The project is named after a file.

### 08 Making the cut (`08-making-the-cut-*`, `08c-cut-done-*`)
- **Reached by:** Make the cut (`#/project/<id>/cut`).
- **What it shows:** five ticks: Matched clips to your 6 lines · Kept the best clip for each line, cut the pauses · Building layouts · Captions in your style · Checking the cut against your plan.
- **Then:** "5 of 6 lines are in the cut. Not in it, no clip matches: line 2." and **Open the cut**. No question was asked on this shoot.
- **What is confusing:**
  - The build finished before the first screenshot, so 08 and 08c look the same.
  - "Captions in your style" was ticked when no style was set ("Style: none").
  - There is no way back to the plan from here except the browser's back button.

### 09 Editor (`09-editor-*`)
- **Reached by:** Open the cut (`#/editor`).
- **What it shows:**
  - The timeline has Plan (Hook / 1 / 3 / 4 / End), Captions (21), B-roll and Main tracks.
  - The top bar has Main version, **Check against plan ⑤**, Style and Export.
  - The Inspector shows Project 1920×1080 · 30 fps · 16:9 and Captions 3 words, Look Custom.
  - The chat: noagent "Your agent is not ready yet." with "● No agent connected · Connect"; agent "Ask, or type what to change" with "● Connected · Claude Code".
- **The tour did not come back** here, because it was skipped on 03.
- **What is confusing:**
  - The canvas is 1920×1080 while the footage is 640×360 (Export's "Match source" says so). The canvas did not follow the first clip on this path.
  - The caption blocks are too short to read ("h…", "1…", "w…").
  - The ⑤ badge counts 1 missing line plus 4 "changed without asking", so it reads like 5 problems.
  - The chat shortcuts ("Keep the best clips", "Cut the pauses", …) show in noagent too, where they cannot work.

### 10 Check (`10-check-*`)
- **Reached by:** Check against plan. A side panel, **"Cut vs your plan"**, opens.
- **What it says:** "5 of 6 lines match. 1 needs a look, and Cobble made 4 changes you didn't ask for."
- **Cards:**
  - "Line 2: Missing", with Remove from plan / **Add a clip**.
  - "The hook: Changed without asking — the face was taken to be in the upper third of the frame", with Undo it / **Fine**.
  - The same card again for Line 1, Line 3 and the others.
- **What is confusing:**
  - "Changed without asking" sounds alarming for a framing guess the person cannot see in the viewer, which shows flat colour on this shoot.
  - Each card's arrow (›) has no label.
  - The panel covers the viewer and the Inspector.

### 11 Export (`11-export-*`, `11b-exporting-*`)
- **Reached by:** Export (top right).
- **What it shows — the upstream "Export Video" dialog, unchanged:**
  - "Choose a ready-made preset or fine-tune every setting".
  - Export section (Entire timeline / Marked In/Out) and Burn in timecode.
  - Presets / Smaller File / Custom Settings / Images & GIF tabs.
  - "Match source 640×360 · Quick Export".
  - A preset browser (Recommended, YouTube, TikTok, Instagram), Preset name, Save current settings, Import presets, Export presets.
  - "Apple · 10 cores", "Estimate ~11 seconds", Get accurate estimate.
  - **"5 plan items still open · Review"**.
  - Save video: Download to this device; Smart render; Use previews; Cancel / Add to queue / **Export Video**.
- **11b:** the dialog closes, an "Exporting video · Rendering · a few seconds left · 61%" card sits over the viewer, and the Export button becomes "61% ×".
- **What is confusing:**
  - There are two export buttons (Quick Export and Export Video) that differ in size (640×360 vs 1920×1080).
  - The dialog asks a dozen professional questions for a short reel.
  - "5 plan items still open" counts the 4 "Fine?" cards as open.

### 12 After export (`12-after-export-*`)
- **What is on screen:**
  - The editor as before.
  - A toast, **"Export finished · Smart render: 0% copied"**, with a progress bar under it.
  - The file was downloaded as `talk-01.mp4`.
- **What is confusing:**
  - "Smart render: 0% copied" next to "finished" reads like a failure.
  - Nothing says where the file went or offers to show it.
  - Nothing suggests a next step (post it, make a version, back to Home).
- **Dead end:** after export there is no hand-off. The person is back in a full editor.

### 13 Home at the end (`13-home-at-the-end-*`)
- **What it shows:**
  - Two cards: "talk-01 · 0:17 · Edited just now · Cut ready", and the empty "New Project" from step 03.
  - **Both show "No picture yet"**, even the one with a finished cut.
  - The open project has no Delete; the other one does.
- **What is confusing:** New project left an empty project behind, so one video gave two projects.

## Routes typed directly (`20`–`25`, noagent, fresh profile)
| Route | What it shows |
|---|---|
| `#/editor` with nothing open | The editor with an empty 1920×1080 project, under the "Welcome to OpenReel" tour. It does **not** go home; the address stays `#/editor` and an empty project is open. |
| `#/motion` | Goes to Home (`#/home`). `MOTION_CREATOR_ENABLED` is false, so this is a dead route left in the router. |
| `#/welcome` | Goes to Home (`#/home`). |
| `#/templates` | Goes to Home (`#/home`). |
| `#/recent` | Goes to Home (`#/home`). |
| `#/new` | "Opening project…" spinner, still spinning after 5 s. It is the upstream "new project with dimensions" route (`?dimensions=…&fps=…`), and its unit tests say it goes on to `#/editor`. |

Leftover upstream seen on the way:
- **Seen:** the "Welcome to OpenReel" editor tour; the full Export Video dialog (presets, queue, timecode, smart render); `#/new` and `#/motion` in the router.
- **Not seen:** the welcome, templates and lessons screens — those routes go home. No persona screen.

## The three most confusing things
1. **Two ways to start (New project and New video) with no hint of the difference, and Script hidden from both.** New project drops a new person into the full editor under a "Welcome to OpenReel" tour, with no plan and no way to reach Script. New video is the real guided path. "Skip to editor" and typing `#/editor` each make yet another project.
2. **The agent status tells three different stories.**
   - With the agent ready, Home says "Paired · no agent found yet" while the editor says "Connected · Claude Code".
   - With no agent, Home shows "No agent connected", then "● No agent connected", then "● Connecting".
   - The first-run setup screen asks for `<your cobble folder>` paths and "pnpm cobble", which a person who just opened a link does not have.
3. **The end is not an end.**
   - The plan check counts 4 framing guesses as "changed without asking", so ⑤ and "5 plan items still open" read as problems.
   - Export is the full upstream dialog with two export buttons of different sizes.
   - It finishes with "Export finished · Smart render: 0% copied", no file location and no next step.
   - The finished project's card on Home still says "No picture yet".
