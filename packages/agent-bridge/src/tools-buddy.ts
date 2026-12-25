import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/**
 * The ideas buddy (prompt 26): what Cobble knows about the person, the creators they saved, its research and its ideas.
 * None of these change the edit, so they work in every mode; the editor checks each one against its sources.
 */
export const buddyTools: BridgeTool[] = [
  {
    name: "memory_read",
    title: "Read what Cobble knows about them",
    description:
      "What Cobble knows about the person, kept on their computer: things they said about their life, their standing preferences, the videos they made and the creators they saved. Each line has an id, its date and where it came from, in their own words. " +
      "This is all that is known. Anything not in it (or in this chat) is not a fact about them: ask a tiny question, never guess. Don't read it back to them.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ kind: z.enum(["all", "life", "preference", "video", "creator"]).optional().describe("Default all.") }),
  },
  {
    name: "remember",
    title: "Save something they said",
    description:
      "Save one thing the person just said about themselves or their life, or a standing preference, so later videos can use it: “I left my job in March”, “never use the word hustle”. " +
      "Pass their exact words as said (a stretch of one of their own messages in this chat; the editor checks) and a short line in the second person made only of what those words say (“you left your job in March”). Never a guess, a summary of a mood, or something from an idea, a plan or a creator. " +
      "Sensitive things (health, money, relationships, or anything about another person beyond a first name): only when the person says “remember that”; otherwise don't save it and don't ask. " +
      "The person sees one quiet “Saved” line with Undo, so don't mention it. One fact at a time. Not for facts that only matter to this video.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      said: z.string().min(3).max(300).describe("Their exact words, copied from their message."),
      line: z.string().min(3).max(160).describe("The same in the second person, with nothing added: “you left your job in March”."),
      kind: z.enum(["life", "preference"]).optional().describe("Default life."),
      sensitive: z.boolean().optional().describe("True for health, money, relationships, or another person beyond a first name."),
    }),
  },
  {
    name: "forget",
    title: "Forget something about them",
    description: "Delete one line Cobble keeps about the person, by its id from memory_read, when they ask. It never comes back by itself. Only when they ask, never to tidy up. To forget everything, they press the button in Settings, What Cobble knows about you.",
    readOnly: true,
    destructive: true,
    inputSchema: z.object({ id: z.string().min(1) }),
  },
  {
    name: "saved_creators",
    title: "The creators they saved",
    description: "The Instagram creators the person saved, which Cobble checks for new reels, politely and logged out. With nothing passed, lists them with when each was last checked. add or remove only when the person asks for that creator by name or link; never add one yourself.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      add: z.string().max(300).optional().describe("A profile link or @handle the person gave."),
      remove: z.string().max(60).optional().describe("The @handle to remove."),
    }),
  },
  {
    name: "buddy_research",
    title: "Check the saved creators now",
    description:
      "One check of the saved creators now, when the person asks for it: at most 10 profiles and 5 reels a day in total, logged out. Returns what it checked, what is new, the real numbers with how they compare with that creator's usual, and why it stopped if it did. When Instagram blocked it, say so plainly; don't try again that day and never offer to log in. With run false, only what is known already.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ run: z.boolean().optional().describe("Default true. False reads the last results without asking Instagram.") }),
  },
  {
    name: "ideas",
    title: "Ideas for their next video",
    description:
      "The ideas waiting on Home, with their sources. list (the default) gives them; use the same ones when the person asks “any ideas?”. " +
      "add: 1 to 3 ideas (fewer is better), each a starting point with its source, never a script or an opinion for them. Every idea names its sources by id: a memory line or a past video (something real from their life), and what it borrows (a reel's structure, viewers' questions, a web page). No source, no idea. " +
      "An idea with nothing from their life must carry ask: one tiny question about them instead of a made-up fact. Nothing about the person that their sources don't say, no numbers the sources don't have, never a creator's words. The editor checks all of this and says what to change. dismiss: only when the person says an idea isn't for them.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      action: z.enum(["list", "add", "dismiss"]).optional(),
      ideas: z.array(z.object({
        idea: z.string().min(8).max(140).describe("One line, at most 12 words: the video, in plain words. No invented fact about them."),
        why: z.string().min(4).max(120).describe("One line to them (“you”, not “they”): why it might suit them, from the sources only. Not about their past videos: the card shows those, and only the titles are known. No he or she unless they said it."),
        sources: z.array(z.object({
          kind: z.enum(["memory", "video", "reel", "questions", "web"]),
          id: z.string().min(1).max(300).describe("memory: the line's id. video: the past video's id or exact name. reel and questions: the reel's code. web: the page's address from your search."),
          take: z.string().max(80).optional().describe("reel: the structure to take, in a few words (“a list, one item every 3 seconds”), only what you really saw in it, never its words, and no lengths, timestamps or likes. questions: what viewers asked about, in your words (“how he got his first users”). web: what the page says, in a few words."),
          questionIds: z.array(z.string()).max(12).optional().describe("questions: the ids of the comments that ask it."),
        })).min(1).max(4),
        ask: z.object({ question: z.string().min(4).max(120), answers: z.array(z.string().min(1).max(40)).min(2).max(3) }).optional().describe("One tiny question about them, with 2 or 3 short answers to tap. Needed when no source is from their own life."),
      })).min(1).max(3).optional(),
      id: z.string().optional().describe("dismiss: the idea's id."),
    }),
  },
];

/** What a buddy run may use, besides one or two web searches. Nothing that touches a video's plan or cut. */
export const BUDDY_RUN_TOOLS = ["memory_read", "ideas", "study_reel", "read_past_videos", "read_profile"] as const;
