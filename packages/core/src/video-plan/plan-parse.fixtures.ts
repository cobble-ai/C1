/**
 * Pasted texts and the plan each must give. Shared by the parser tests and the e2e paste tests.
 * `l` = [role, text, layout, shotNote?, suggested?]
 */
import type { LayoutId, PlanRole } from "./plan-types";

export type ExpectedLine = readonly [PlanRole, string, LayoutId, string?, boolean?];

export interface PlanFixture {
  readonly name: string;
  readonly text: string;
  readonly lines: readonly ExpectedLine[];
  /** Words that must appear in the unsure list (one regex per expected note). */
  readonly unsure?: readonly RegExp[];
  readonly format?: "cobble" | "table" | "list" | "lines" | "empty";
}

const S = true; // suggested

export const PLAN_FIXTURES: readonly PlanFixture[] = [
  {
    name: "Cobble format, as in the docs",
    format: "cobble",
    text: `COBBLE PLAN
HOOK | "I tried to edit this video with AI." | face-close
1 | "It got three things wrong." | face-top-screen-bottom | screen: the editor timeline
2 | "First, it cut my best line." | screen-only
3 | "Then it picked the wrong music." | broll-over-voice | laptop, typing
END | "Link in bio." | face-close`,
    lines: [
      ["hook", "I tried to edit this video with AI.", "face-close"],
      ["line", "It got three things wrong.", "face-top-screen-bottom", "screen: the editor timeline"],
      ["line", "First, it cut my best line.", "screen-only"],
      ["line", "Then it picked the wrong music.", "broll-over-voice", "laptop, typing"],
      ["end", "Link in bio.", "face-close"],
    ],
    unsure: [],
  },
  {
    name: "my style, written loosely",
    text: `Hook - "I tried to edit this video with AI" (close up)
1. "It got three things wrong" — me on top, screen below showing the editor timeline
2. "First, it cut my best line" — screen recording
3. "Then it picked the wrong music" [B-roll: laptop, typing]
End: "Link in bio" close-up`,
    lines: [
      ["hook", "I tried to edit this video with AI", "face-close"],
      ["line", "It got three things wrong", "face-top-screen-bottom", "the editor timeline"],
      ["line", "First, it cut my best line", "screen-only"],
      ["line", "Then it picked the wrong music", "broll-over-voice", "laptop, typing"],
      ["end", "Link in bio", "face-close"],
    ],
  },
  {
    name: "a numbered script with no shots",
    text: `1. I spent four months building my own video editor.
2. Every tool I tried got the cut wrong.
3. So I made one that follows my plan.
4. It matches every line to the clip where I say it.
5. Follow along, I launch tomorrow.`,
    lines: [
      ["hook", "I spent four months building my own video editor.", "face-close", undefined, S],
      ["line", "Every tool I tried got the cut wrong.", "face-close", undefined, S],
      ["line", "So I made one that follows my plan.", "face-close", undefined, S],
      ["line", "It matches every line to the clip where I say it.", "face-close", undefined, S],
      ["end", "Follow along, I launch tomorrow.", "face-close", undefined, S],
    ],
    unsure: [/first line is the hook/, /last line is the end/, /No shots were given/],
  },
  {
    name: "a Google Docs paste (smart quotes, non-breaking spaces, stray bullets)",
    text: `● Hook: “What if your editor already knew the script?” – talking head
● Line 1: “I wrote mine in Claude.” – screen recording of the chat
●
● Line 2: “Then I filmed it in one go.” – B-roll: phone on a tripod
● End: “It’s out tomorrow.” – to camera`,
    lines: [
      ["hook", "What if your editor already knew the script?", "face-close"],
      ["line", "I wrote mine in Claude.", "screen-only", "the chat"],
      ["line", "Then I filmed it in one go.", "broll-over-voice", "phone on a tripod"],
      ["end", "It's out tomorrow.", "face-close"],
    ],
  },
  {
    name: "a markdown table",
    format: "table",
    text: `| # | Line | Shot |
|---|------|------|
| Hook | I tried to edit this video with AI. | Close-up |
| 1 | It got three things wrong. | Split: face top, screen bottom |
| 2 | First, it cut my best line. | Screen recording |
| End | Link in bio. | Talking head |`,
    lines: [
      ["hook", "I tried to edit this video with AI.", "face-close"],
      ["line", "It got three things wrong.", "face-top-screen-bottom"],
      ["line", "First, it cut my best line.", "screen-only"],
      ["end", "Link in bio.", "face-close"],
    ],
  },
  {
    name: "a Claude-style answer with headings and a B-roll list",
    text: `Here's a tight script for your reel. I kept it under 40 seconds.

## Hook options
1. "What if your editor knew your script?"
2. "I fired my video editor."

## Script

**Hook:** "What if your editor knew your script?"

**Line 1:** "Every AI editor makes a decent first cut."

**Line 2:** "None of them know what you planned."

**Line 3:** "So I built one that does."

**End:** "Follow for the launch."

## B-roll
- Line 2: laptop, typing
- Line 3: screen recording of the plan view

Want me to tighten the hook?`,
    lines: [
      ["hook", "What if your editor knew your script?", "face-close", undefined, S],
      ["line", "Every AI editor makes a decent first cut.", "face-close", undefined, S],
      ["line", "None of them know what you planned.", "broll-over-voice", "laptop, typing"],
      ["line", "So I built one that does.", "screen-only", "the plan view"],
      ["end", "Follow for the launch.", "face-close", undefined, S],
    ],
    unsure: [/Hook options/],
  },
  {
    name: "a ChatGPT-style answer",
    text: `Sure! Here's a short-form video script:

**Title:** Why I Built My Own Editor

**Script:**

**[HOOK]** "I spent four months building a video editor nobody asked for."
*(Talking head, close-up)*

**[POINT 1]** "Every editor starts from zero."
*(B-roll: scrolling through a blank timeline)*

**[POINT 2]** "Mine starts from my script."
*(Screen recording: the plan view)*

**[CTA]** "Follow to see it launch."
*(Talking head)*

---

**Caption:** Building in public, day 120. #buildinpublic`,
    lines: [
      ["hook", "I spent four months building a video editor nobody asked for.", "face-close"],
      ["line", "Every editor starts from zero.", "broll-over-voice", "scrolling through a blank timeline"],
      ["line", "Mine starts from my script.", "screen-only", "the plan view"],
      ["end", "Follow to see it launch.", "face-close"],
    ],
  },
  {
    name: "an unknown shot phrase",
    text: `HOOK: "Nobody films like this." - drone over the harbour
1: "But it works." - close-up
END: "Try it." - to camera`,
    lines: [
      ["hook", "Nobody films like this.", "custom", "drone over the harbour"],
      ["line", "But it works.", "face-close"],
      ["end", "Try it.", "face-close"],
    ],
    unsure: [/drone over the harbour.*not a layout/],
  },
  {
    name: "an empty paste",
    format: "empty",
    text: "  \n \n",
    lines: [],
    unsure: [/nothing to read/i],
  },
  {
    name: "a Cobble block after a chat answer, in a code fence",
    format: "cobble",
    text: `Here's the script with the plan at the end.

Hook: I built my own editor.

\`\`\`
COBBLE PLAN
HOOK | "I built my own editor." | face-close
1 | "It reads my script." | screen-only | the script doc
END | "Out tomorrow." | face-full
\`\`\``,
    lines: [
      ["hook", "I built my own editor.", "face-close"],
      ["line", "It reads my script.", "screen-only", "the script doc"],
      ["end", "Out tomorrow.", "face-full"],
    ],
  },
  {
    name: "Cobble block with a quote and a pipe inside",
    format: "cobble",
    text: `COBBLE PLAN
HOOK | "She said \\"no\\" twice." | face-close
1 | "Then yes." | custom | slow push | handheld
END | "" | broll-over-voice | sunset`,
    lines: [
      ["hook", 'She said "no" twice.', "face-close"],
      ["line", "Then yes.", "custom", "slow push | handheld"],
      ["end", "", "broll-over-voice", "sunset"],
    ],
  },
  {
    name: "Cobble block with an unknown layout",
    format: "cobble",
    text: `COBBLE PLAN
HOOK | "Watch this." | picture-in-picture
END | "Done." | face-close`,
    lines: [
      ["hook", "Watch this.", "custom", "picture-in-picture"],
      ["end", "Done.", "face-close"],
    ],
    unsure: [/picture-in-picture.*not a layout/],
  },
  {
    name: "Cobble block with a layout written in words",
    format: "cobble",
    text: `COBBLE PLAN
HOOK | "Watch this." | close-up
1 | "It's fast." | screen recording | the export bar
END | "Done." | face-close`,
    lines: [
      ["hook", "Watch this.", "face-close"],
      ["line", "It's fast.", "screen-only", "the export bar"],
      ["end", "Done.", "face-close"],
    ],
    unsure: [/close-up.*face-close/],
  },
  {
    name: "Notes app: one sentence per line, no markers",
    format: "lines",
    text: `I almost didn't post this.
The editor I built cut my video wrong three times.
Then I gave it my script.
Now it gets it right.`,
    lines: [
      ["hook", "I almost didn't post this.", "face-close", undefined, S],
      ["line", "The editor I built cut my video wrong three times.", "face-close", undefined, S],
      ["line", "Then I gave it my script.", "face-close", undefined, S],
      ["end", "Now it gets it right.", "face-close", undefined, S],
    ],
  },
  {
    name: "labels with en dashes and an Outro",
    text: `Hook – "Three things broke today." – face top, screen bottom
Line 1 – "The export." – screen only
Line 2 – "The captions." – cutaway: captions on a phone
Outro – "Fixing them live tomorrow." – wide`,
    lines: [
      ["hook", "Three things broke today.", "face-top-screen-bottom"],
      ["line", "The export.", "screen-only"],
      ["line", "The captions.", "broll-over-voice", "captions on a phone"],
      ["end", "Fixing them live tomorrow.", "face-full"],
    ],
  },
  {
    name: "CTA label and a shot on the next line",
    text: `HOOK: "Stop editing from zero."
Shot: close-up
1. "Write the plan first."
Visual: screen recording of the script doc
2. "Film it."
B-roll: camera on a tripod
CTA: "Get it in the link."
Shot: talking head`,
    lines: [
      ["hook", "Stop editing from zero.", "face-close"],
      ["line", "Write the plan first.", "screen-only", "the script doc"],
      ["line", "Film it.", "broll-over-voice", "camera on a tripod"],
      ["end", "Get it in the link.", "face-close"],
    ],
  },
  {
    name: "unquoted words with a dash shot",
    text: `Hook: I tried every AI editor - talking head
1: None of them knew my plan - split screen with the timeline
End: So I built my own - close up`,
    lines: [
      ["hook", "I tried every AI editor", "face-close"],
      ["line", "None of them knew my plan", "face-top-screen-bottom", "the timeline"],
      ["end", "So I built my own", "face-close"],
    ],
  },
  {
    name: "a last sentence that is only the shot",
    text: `Hook: I built an editor. Talking head.
1. It reads your plan. Screen recording.
End: Out tomorrow. Close-up.`,
    lines: [
      ["hook", "I built an editor.", "face-close"],
      ["line", "It reads your plan.", "screen-only"],
      ["end", "Out tomorrow.", "face-close"],
    ],
  },
  {
    name: "headings as labels",
    text: `### Hook
"Your editor forgot your script."
(face close-up)

### Line 1
"Mine doesn't."
(screen recording: the plan view)

### Ending
"See you tomorrow."`,
    lines: [
      ["hook", "Your editor forgot your script.", "face-close"],
      ["line", "Mine doesn't.", "screen-only", "the plan view"],
      ["end", "See you tomorrow.", "face-close", undefined, S],
    ],
  },
  {
    name: "a silent shot and a voiceover",
    text: `HOOK: "Launch day." - close-up
1: [B-roll: the office at night]
2: "Four months of work." - voiceover over the commit log
END: "Let's go." - full frame`,
    lines: [
      ["hook", "Launch day.", "face-close"],
      ["line", "", "broll-over-voice", "the office at night"],
      ["line", "Four months of work.", "broll-over-voice", "the commit log"],
      ["end", "Let's go.", "face-full"],
    ],
    unsure: [/silent shot/],
  },
  {
    name: "a Script: section with a preamble and notes after",
    text: `Great idea! Here is a draft.

Script:
- "Every first cut looks the same now." (talking head)
- "What matters is the plan." (screen recording of the plan)
- "Cobble carries it into the edit." (split screen)
- "Link in bio." (to camera)

Notes:
- Keep it under 30 seconds.
- Film the hook twice.`,
    lines: [
      ["hook", "Every first cut looks the same now.", "face-close"],
      ["line", "What matters is the plan.", "screen-only", "the plan"],
      ["line", "Cobble carries it into the edit.", "face-top-screen-bottom"],
      ["end", "Link in bio.", "face-close"],
    ],
    unsure: [/Notes/],
  },
  {
    name: "a table with a VO column and a Visual column",
    format: "table",
    text: `| Beat | VO | Visual |
| :-- | :-- | :-- |
| Hook | **"This is day one."** | Close-up |
| 1 | "I have no users." | B-roll: empty dashboard |
| CTA | "Follow along." | Wide shot |`,
    lines: [
      ["hook", "This is day one.", "face-close"],
      ["line", "I have no users.", "broll-over-voice", "empty dashboard"],
      ["end", "Follow along.", "face-full"],
    ],
  },
];

/** A 60-line script, numbered, with a shot every third line. */
export function sixtyLineScript(): { text: string; lines: ExpectedLine[] } {
  const rows: string[] = [];
  const lines: ExpectedLine[] = [];
  for (let i = 1; i <= 60; i++) {
    const words = `This is spoken line number ${i} of the long script.`;
    const shot = i % 3 === 0 ? " — screen recording" : "";
    rows.push(`${i}. "${words}"${shot}`);
    const role: PlanRole = i === 1 ? "hook" : i === 60 ? "end" : "line";
    lines.push(shot ? [role, words, "screen-only"] : [role, words, "face-close", undefined, true]);
  }
  return { text: rows.join("\n"), lines };
}
