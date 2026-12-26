import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/**
 * Tools for the video plan and for scripting before filming. The plan is the person's script, line by line, with a
 * shot for each line. Everything here goes through the editor's plan actions, so each call is one undo step, shared
 * with the person's own undo. A test in the web app keeps LAYOUTS in step with the editor's list.
 */

export const PLAN_LAYOUTS = ["face-close", "face-full", "face-top-screen-bottom", "screen-only", "broll-over-voice", "custom"] as const;

const layout = z.enum(PLAN_LAYOUTS).describe(
  "face-close: the speaker, close-up. face-full: the speaker, full frame. face-top-screen-bottom: the speaker on top, a screen recording or B-roll below. screen-only: a screen recording full frame, the speaker's voice under it. broll-over-voice: B-roll full frame, the voice under it. custom: described in shotNote, not built automatically.",
);
const role = z.enum(["hook", "line", "end"]).describe("hook: the first line. end: the last line. line: any line between.");

const confirmOverwrite = z.boolean().optional().describe(
  "Pass true only after the person said yes, in the chat, to replacing or removing a line they wrote. Without it, a line the person wrote (editedByPerson true in plan_read) is never changed: ask them first, naming the line and the words you would put there (for example: Line 2 is yours. Replace it with ...?).",
);

const gaps = z.array(z.object({
  label: z.string().min(1).max(60).describe("The words inside the brackets in text, exactly: for [how many?] pass how many?."),
  question: z.string().min(1).max(80).optional().describe("The tiny question to ask for it, a few words: How many people got lost there?"),
  options: z.array(z.string().min(1).max(40)).min(2).max(3).optional().describe("2 or 3 very short answers: A few, About half, Most."),
})).max(6).optional().describe(
  "Facts about the person you do not know (a number, a time, a feeling, what happened). Never make them up: write a gap in text, a few words in square brackets such as [how many?], and list it here. The person sees a highlighted chip and answers one tiny question; their answer fills it. Gaps are never spoken or built into the cut.",
);

const lineFields = {
  role: role.optional().describe("Default line."),
  text: z.string().describe("What is said, in the person's own words wherever they gave any: keep their phrasing and only tighten it. May be empty for a silent shot."),
  layout: layout.optional().describe("Default face-close."),
  shotNote: z.string().optional().describe("What the shot shows, such as laptop, typing or the Stripe dashboard."),
  gaps,
};

const checkNote = "The reply starts with Done or Not done after the editor compares the plan with what was asked. Treat only Done as success. One call is one undo step.";

/**
 * Views of the plan (prompt 22, canvases): a storyboard, Film view, a shot list, or a page Claude writes. A canvas
 * shows the plan and changes it only through cobble.updateLine, setShot, reorder and ask, each checked and undoable.
 */
export const CANVAS_TEMPLATE_IDS = ["shot-list", "storyboard", "film-view", "timeline", "phone-preview", "compare", "review", "knows"] as const;

const CANVAS_API =
  "A canvas is one self-contained HTML page (inline <style> and <script> only) run in a sandbox with no network at all: no fetch, no WebSocket, no external images, fonts or scripts, no storage, no window.open, no alert. " +
  "Its data comes from window.cobble: cobble.onData(fn) calls fn(data) now and after every plan change (re-render from data each time; never keep your own copy of the lines). " +
  "data: { video:{name}, brief:{story,angle,format,hook}, lines:[{id,label (Hook, 1, 2, End),role,text,layout,layoutName,shotNote,seconds,start,roll ('a' speaker or 'b' other picture),done,yours,thumb?}], totalSeconds, wordsPerSecond, layouts:[{id,name}], style?:{name,captions,notes}, reels:[{id,name,breakdown?,seconds?,shots:[{start,end,text}],frames:[image URLs]}], lastVideo?:{name,lines:[{label,text,seconds,start}]}, review?:{meant?,about?,lenses:[{id,name,ran,findings:[{at,atText,text,detail?,state}]}]} (the last Check the cut), username?, theme ('light'|'dark') }. " +
  "Changes go back only through cobble.updateLine(id, {text?, shotNote?, role?}), cobble.setShot(lineId, {layout?, shotNote?, done?}), cobble.reorder(ids) (every line id once) and cobble.ask(text) (puts words in the chat box for the person to send). Each returns a Promise of {ok, error?}, works only from the person's own click or key, and is one undo step. " +
  "Style with the CSS variables already on the page (--bg, --surface-1, --surface-2, --line, --text, --text-muted, --accent, --on-accent, --space-1…6, --radius-s/m, --font-ui, --font-mono): at most one solid orange (--accent) main button, every button at least 44 px tall, real <button> and <input> elements, light and dark both work, times in --font-mono.";

function viewTools(): BridgeTool[] {
  const canvasId = z.string().describe("The view's id, from canvas_create or canvas_read.");
  return [
    {
      name: "canvas_templates",
      title: "List the views you can make",
      description: `The eight built-in views (canvases) and the person's own saved ones, with ids and what each shows. Pass source with an id to get that template's HTML, to start your own canvas from it. ${CANVAS_API}`,
      readOnly: true,
      destructive: false,
      inputSchema: z.object({ source: z.string().optional().describe("A template id: returns its HTML.") }),
    },
    {
      name: "canvas_create",
      title: "Make a view of the plan",
      description: `Make a new view of this video's plan and open it beside the chat, from a template id (${CANVAS_TEMPLATE_IDS.join(", ")}, or one of theirs from canvas_templates) or from your own HTML. Use a template when it fits; write your own when none does or when asked. Look at it with canvas_look before you say it is done. ${CANVAS_API}`,
      readOnly: false,
      destructive: false,
      inputSchema: z.object({
        title: z.string().min(1).max(60).describe("A short name for the tab, such as Storyboard or Shoot-day checklist."),
        template: z.string().optional().describe("A template id. Give this or html."),
        html: z.string().max(300_000).optional().describe("Your own canvas page. Give this or template."),
      }),
    },
    {
      name: "canvas_update",
      title: "Change a view",
      description: `Rename a view and/or replace its page with new HTML (a template view becomes your own page). One step on that view's own undo. Look at it again with canvas_look afterwards. ${CANVAS_API}`,
      readOnly: false,
      destructive: false,
      inputSchema: z.object({ canvasId, title: z.string().min(1).max(60).optional(), html: z.string().max(300_000).optional() }),
    },
    {
      name: "canvas_read",
      title: "Read a view",
      description: "This video's views: ids, titles, which template each uses, and, for one view (canvasId), its HTML and any script errors it reported. It does not change anything.",
      readOnly: true,
      destructive: false,
      inputSchema: z.object({ canvasId: canvasId.optional(), withHtml: z.boolean().optional().describe("Include the page's HTML. Default true when canvasId is given.") }),
    },
    {
      name: "canvas_look",
      title: "Look at a view",
      description: "A picture of the view as the person sees it, drawn by the view itself inside its sandbox (PNG), plus any script errors. Look before you say a view is done, and fix what looks wrong. width: 390 for a phone, 720 (default) beside the chat.",
      readOnly: true,
      destructive: false,
      inputSchema: z.object({ canvasId, width: z.number().int().min(320).max(1400).optional() }),
    },
  ];
}

/**
 * Prompt 23: the plan as a video before filming (the placeholder timeline), the radio edit that times it, and a
 * studied reel's pacing beside it. Plain labels; never the creator's words.
 */
function previewTools(): BridgeTool[] {
  const lineIds = z.array(z.string()).max(60).optional();
  return [
    {
      name: "timeline_preview",
      title: "See the plan as a video",
      description: "Open “See it as a video” beside the chat: the plan played as an animatic before filming, one card per line on the A-roll (the speaker) or B-roll (screen or picture over the voice), with captions, in the video's shape. Returns every card's start and length and whether the length is spoken (the radio edit) or estimated. Use the radio edit's real timings over estimates. After the shots are planned, offer this once: “Want to see it as a video first?”.",
      readOnly: false,
      destructive: false,
      inputSchema: z.object({ open: z.boolean().optional().describe("Default true: show it to the person. false only reads the timings.") }),
    },
    {
      name: "radio_edit",
      title: "Read the script out",
      description: "The radio edit: the script read out before filming, which sets each card's real length. action voices lists the voices this computer offers (none on hosted or Windows). action read has a voice read lineIds (default: every line not read yet) and saves the timings; it never becomes the video's sound unless the person chooses “Use this as voice-over”. action record opens Read it out for the person to record their own voice (only they can press record). action status gives each line's spoken length.",
      readOnly: false,
      destructive: false,
      inputSchema: z.object({
        action: z.enum(["status", "voices", "read", "record"]),
        voice: z.string().optional().describe("A voice id from action voices. Default the first offered."),
        lineIds,
      }),
    },
    {
      name: "compare_pacing",
      title: "Compare with a studied reel",
      description: "Put a studied reel's timeline above the plan's, on the same time scale, and get the numbers (how often each cuts, when each hook ends, when each payoff lands). Pass proposals to offer “Match its pacing” changes: the person accepts or declines each one; nothing changes until they do. Every proposal says the numbers it is based on (why). Take the reel's structure, never its words: a proposal whose text repeats the reel's transcript is refused.",
      readOnly: false,
      destructive: false,
      inputSchema: z.object({
        reelId: z.string().optional().describe("An inspiration item id or exact name (list_inspiration). Default the newest studied reel."),
        proposals: z.array(z.object({
          title: z.string().min(1).max(120).describe("The change in plain words: Put the payoff before Line 3."),
          why: z.string().min(1).max(240).describe("The numbers it is based on: theirs lands at 0:26, yours at 0:34."),
          change: z.object({
            kind: z.enum(["reorder", "layout", "text"]),
            lineIds: z.array(z.string()).optional().describe("reorder: every line id once, in the new order."),
            lineId: z.string().optional().describe("layout or text: the line."),
            layout: layout.optional(),
            shotNote: z.string().optional(),
            text: z.string().optional().describe("text: the line's new words, in the person's own words (shorter, or split), never the reel's."),
          }),
        })).max(5).optional(),
      }),
    },
    {
      name: "timeline_look",
      title: "Look at the video preview",
      description: "A picture of “See it as a video”: every card as it plays (the shot drawn, the shot note, the caption) in order with its length, and the reel above it when one is being compared. Look before you talk about how it plays.",
      readOnly: true,
      destructive: false,
      inputSchema: z.object({}),
    },
  ];
}

export const planTools: BridgeTool[] = [
  {
    name: "plan_read",
    title: "Read the video plan",
    description:
      "The open project's video plan: every line in order (id, label Hook, 1, 2 … End, role, words, layout, shot note, and editedByPerson), which clips were matched to each line, and the open decisions. Lines with editedByPerson true were written or changed by the person: never overwrite them without asking. Call this before any plan edit, and again after, to see the plan as the person sees it. Says so when there is no plan yet. It does not change anything.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "plan_set",
    title: "Replace the whole plan",
    description:
      "Replace the whole plan with these lines, in this order. Use it for a first draft, or after the person pasted or described a whole script. The lines are checked first (a role, words and a layout for each); a plan that does not check is refused with what is wrong. " +
      "To keep a line that is already there, pass its id from plan_read with its words unchanged; a line without an id is new. If the new plan would remove or reword a line the person wrote (editedByPerson true), nothing is changed and the reply names those lines: ask the person, then call again with confirmOverwrite true. " +
      `Matches to clips are kept for lines that stay. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      lines: z.array(z.object({ id: z.string().optional().describe("The id of a line already in the plan, to keep it."), ...lineFields })).min(1).max(60),
      source: z.enum(["written", "agent"]).optional().describe("Default agent."),
      confirmOverwrite,
    }),
  },
  {
    name: "plan_edit_line",
    title: "Change one line",
    description:
      "Change one line's words, role, layout or shot note. Pass only what changes. A line the person wrote (editedByPerson true) is not changed unless confirmOverwrite is true, after the person agreed in the chat. Keep the person's phrasing; tighten, do not reinvent. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      lineId: z.string().describe("The line's id from plan_read."),
      text: z.string().optional(),
      role: role.optional(),
      layout: layout.optional(),
      shotNote: z.string().optional().describe("An empty string removes the note."),
      gaps,
      confirmOverwrite,
    }),
  },
  {
    name: "plan_insert_line",
    title: "Add a line",
    description:
      "Add one line to the plan: after the line afterLineId, or at the start with atStart true, or at the end when neither is given. Lines appear in the person's script as soon as this returns. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      afterLineId: z.string().optional().describe("Put the new line right after this line (id from plan_read)."),
      atStart: z.boolean().optional().describe("Put the new line first."),
      ...lineFields,
    }),
  },
  {
    name: "plan_remove_line",
    title: "Remove a line",
    description:
      "Remove one line from the plan; its clip match goes with it. A line the person wrote (editedByPerson true) is not removed unless confirmOverwrite is true, after the person agreed. " + checkNote,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({ lineId: z.string(), confirmOverwrite }),
  },
  {
    name: "plan_reorder",
    title: "Reorder the lines",
    description:
      "Put the lines in a new order. lineIds must name every line once, in the new order. The video follows this order, so only reorder when the person asked or the story needs it, and say so. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ lineIds: z.array(z.string()).min(1) }),
  },
  {
    name: "plan_set_layout",
    title: "Set a line's shot",
    description:
      "Set the layout of one line's shot, and optionally its shot note. This never changes the words, so it is allowed on a line the person wrote. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ lineId: z.string(), layout, shotNote: z.string().optional().describe("An empty string removes the note.") }),
  },
  {
    name: "ask_tiny_question",
    title: "Ask the person one tiny question",
    description:
      "Ask the person for one fact about them that a line needs and you do not have: a number, a time, a feeling, what happened. Never invent it. One short line, a few words (How many people got lost there? Did leaving your job feel good?), with 2 or 3 very short answers (A few, About half, Most); they can also type or skip. " +
      "The answers are ones anybody could give: an amount, a length, yes or no, a common feeling. Never a name, a feature or an event you thought up (The login one): when only they can know the answer, offer two broad ones (Something small, Something big) and let them type it. " +
      "Ask only when you need the fact (to offer angles, or for a line you are writing), never as a questionnaire up front, and only one at a time: a second call while one is waiting is refused. One or two before the angles are plenty. " +
      "Pass lineId and gapId when the fact fills a gap you wrote ([how many?] in a line, listed in its gaps): their answer fills the gap, and you may then tighten the line around it with plan_edit_line. The answer comes back as their next message, so stop after calling this and end your turn with at most one short sentence.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      question: z.string().min(1).max(80).describe("A few words, at most 10."),
      options: z.array(z.string().min(1).max(40)).min(2).max(3).describe("2 or 3 very short answers, each a few words."),
      lineId: z.string().optional().describe("The line the fact is for (id from plan_read)."),
      gapId: z.string().optional().describe("The gap it fills: its label (the words in the brackets) or its id from plan_read."),
    }),
  },
  {
    name: "script_offer_choices",
    title: "Offer a craft choice with buttons",
    description:
      "Show the person one short choice in the script chat with 2 to 4 buttons, plus a box for their own words. The tap comes back as their next message, so after calling this, stop and wait: end your turn with at most one short sentence. " +
      "For craft only: wording and length, such as 3 hooks to pick from, built from the person's own words and editable. Never offer a choice about what the person thinks, feels or did; for a fact about them use ask_tiny_question. For the angle use offer_angles and for the format and hook offer_formats, not this. The question is at most 14 words; each option is a few words, or a whole hook line.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      question: z.string().min(1).max(160).describe("At most 14 words."),
      options: z.array(z.string().min(1).max(160)).min(2).max(4).describe("2 to 4 answers, each shown as a button."),
    }),
  },
  {
    name: "standing_asks",
    title: "Keep what the person asked for earlier",
    description:
      "The chat's standing asks: things the person asked for that can only be done later, such as storyboards before there is a script, or checking the cut before there is one. " +
      "Add one when a message asks for something that has to wait (add, when: the stage it needs). When the chat's context says an ask is due, do it without asking again, say so in one line, then mark it done. " +
      "With nothing passed, lists them. Never ask the person whether they still want a standing ask.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      add: z.string().min(1).max(80).optional().describe("The ask in a few words, in their terms: “storyboards in a view”."),
      when: z.enum(["angle", "format", "script", "shots", "cut"]).optional().describe("The stage at which it can be done; cut means once there is a cut on the timeline (a review of the cut). Default shots."),
      done: z.string().optional().describe("The id of an ask you just did."),
    }),
  },
  {
    name: "script_suggest_line",
    title: "Suggest a rewrite of one line",
    description:
      "Show one inline suggestion under a line in the person's script: Tab accepts it, Esc skips it. Only one suggestion is on screen at a time; a new one replaces the old. " +
      "It tightens the line or fixes a script rule (see script_check); it never changes what the line means. Does not change the plan until the person accepts.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      lineId: z.string().describe("The line's id from plan_read."),
      text: z.string().min(1).describe("The whole line as it would read."),
      reason: z.string().max(120).optional().describe("A few words on what it fixes."),
    }),
  },
  {
    name: "script_check",
    title: "Check the script against the rules",
    description:
      "Run the person's script rules on the plan and return the warnings, with the line each is on: a line that starts with and then, and, also or plus; a hook over 12 words; more than 2 spoken numbers; an estimated length over 60 seconds; a line over 25 words. The person may have changed the limits; the reply says which apply. Also says the estimated length and where the speaking rate came from. It does not change anything.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "read_past_videos",
    title: "Read the person's past videos",
    description:
      "The person's earlier projects: each one's name, its hook line, its format and angle when its brief has them, its length, whether it has a plan, and the trial results for it if any (which hook or length won). offer_formats names a past video as a format's source only by a name listed here. Use it when scripting, to open the way their videos open when that worked, and say why in one line. The open project is marked. It does not change anything.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ limit: z.number().int().min(1).max(30).optional().describe("Most projects to list. Default 10.") }),
  },
  {
    name: "set_brief",
    title: "Set the brief",
    description:
      "Set lines of the brief that sits above the script: story (what happened, in the person's words), angle (the way into the story), format and hook. Each is one short line. The brief moves the stage strip (Angle, Format & hook, Script, Shots): with angle, format and hook chosen the script may be written. " +
      "Set a line when the person chose it: they picked or mixed cards, or told you (\"2 but funny\" is their choice, in your words). claudesPick lists the lines YOU chose without them, only after they said just write it; those show as Claude's pick. stage: \"shots\" after you have planned the shots. Does not change any script line.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      story: z.string().min(1).max(400).optional().describe("What happened, in their words, one or two sentences."),
      angle: z.string().min(1).max(200).optional().describe("The way in, one line, such as Call Carl out, then demo the fix."),
      format: z.string().min(1).max(120).optional().describe("Such as Time-lapse build-along or Storytime."),
      hook: z.string().min(1).max(200).optional().describe("The first spoken line, in their words."),
      claudesPick: z.array(z.enum(["angle", "format", "hook"])).optional().describe("The lines you chose because they said just write it."),
      stage: z.enum(["angle", "format", "script", "shots"]).optional().describe("Set by hand: shots once the shots are planned."),
    }),
  },
  {
    name: "offer_angles",
    title: "Offer 3 angles on the story",
    description:
      "Show the person 2 or 3 angle cards in the chat: ways into what happened. Each card is one line (Call Carl out, then demo the fix) and a few words on why it could work. " +
      "Build every angle only from the person's own story (and their past videos and inspiration if you read them); never add events, numbers or feelings they did not give. Make them truly different ways in, not three wordings of one idea. Make them different kinds of video, not variations of one: for example one about the work itself, played straight; one about the conflict or the people in it; one about the funny or surprising side. If two cards would end up as the same video (both a call-out that ends in the builds, say), replace one. " +
      "Under the cards they can pick one, Mix them, say Something else, or type (\"2 but funny\"). Their choice comes back as their next message, so stop after calling this and end your turn with at most one short sentence. Write no script lines in this stage.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      cards: z.array(z.object({
        title: z.string().min(1).max(90).describe("The angle in one line, at most 12 words."),
        why: z.string().min(1).max(120).describe("A few words on why it could work."),
      })).min(2).max(3),
    }),
  },
  {
    name: "offer_formats",
    title: "Offer formats and hooks for the angle",
    description:
      "For the angle the person chose, show 2 or 3 format cards (time-lapse build-along, storytime, demo or call-out, rant to camera, before and after, …). Each card: the format, one example hook written in the person's own words, roughly how long it runs, a few words on why, and where the idea comes from. " +
      "source is honest: \"past-video\" with the name of one of their videos from read_past_videos that used it, \"inspiration\" with the name of an item from list_inspiration, or \"common\" (a common format). Never claim research you did not do: with no past video or inspiration behind it, it is common. A name that is not theirs is refused. " +
      "They can edit the hook in place, ask for 3 more hooks or write their own, then pick; the pick comes back as their next message, so stop after calling this. Write no script lines in this stage.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      cards: z.array(z.object({
        format: z.string().min(1).max(60).describe("The format's name, a few words."),
        hook: z.string().min(1).max(200).describe("One example hook in the person's words."),
        length: z.string().min(1).max(30).describe("Roughly how long, such as about 40 s."),
        why: z.string().max(120).optional().describe("A few words on why it fits the angle."),
        source: z.enum(["past-video", "inspiration", "common"]),
        sourceName: z.string().max(120).optional().describe("The past video's or inspiration item's name, exactly as listed."),
      })).min(2).max(3),
    }),
  },
  ...viewTools(),
  ...previewTools(),
];

