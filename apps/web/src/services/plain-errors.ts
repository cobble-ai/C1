/**
 * Failures in plain words: what happened, and what to do. Raw text (Claude Code's messages, API JSON, browser errors)
 * is matched to a known kind here and never shown; anything unknown gets one plain line of its own.
 */
import { translateNow } from "@openreel/i18n/translate";
import { hostedEditor } from "./hosted";

export type ClaudeProblem =
  | "limit" | "credit" | "busy" | "signed-out" | "offline" | "model" | "too-long" | "connection-lost" | "reloaded"
  | "missing" | "other-request" | "request-too-long" | "unknown";

export interface PlainProblem {
  kind: ClaudeProblem;
  /** When the plan's limit resets, as Claude Code said it ("3pm", "Oct 6, 1pm"). */
  resets?: string;
}

/** What the editor itself writes on a card whose request the connection took down with it. */
export const CONNECTION_LOST = "The connection to Claude stopped, so this request stopped too.";

const LIMIT = /usage limit|(?:hit|reached) your .{0,24}limit|\b(?:\d+-hour|weekly|session|opus|sonnet) limit (?:reached|hit)|limit reached|rate_limit|rate limit|too many requests|\b429\b/i;
const CREDIT = /credit balance|out of (?:extra )?(?:credit|usage)|billing_error|payment required|\b402\b/i;
const BUSY = /overloaded|\b(?:500|502|503|504|529)\b|internal server error|service unavailable|api_error|bad gateway/i;
const SIGNED_OUT = /not logged in|\/login|log ?in again|invalid api key|authentication_error|oauth token|no credentials|not authenticated|codex login|is not signed in|\b401\b/i;
const OFFLINE = /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|fetch failed|failed to fetch|network|connection error|unable to connect|socket hang up|request timed out|check your internet/i;
const MODEL = /model.{0,80}(?:not found|not exist|may not have access|not available)|invalid model|not_found_error/is;
const TOO_LONG = /prompt is too long|context (?:window|length)|too many (?:input )?tokens/i;

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{1,2}";
const DAY = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*";
const CLOCK = "\\d{1,2}(?::\\d{2})?\\s?(?:am|pm)|\\d{1,2}:\\d{2}";
/** Only a time that looks like one is repeated: nothing else from the raw text ever gets through. */
const RESETS = new RegExp(`resets?\\s+(?:at\\s+|on\\s+)?((?:(?:${MONTH}|${DAY})(?:,|\\s+at)?\\s+)?(?:${CLOCK})|${MONTH})`, "i");

function resetTime(text: string): string | undefined {
  const epoch = /\|(\d{10}|\d{13})\b/.exec(text)?.[1];
  if (epoch) {
    const at = new Date(epoch.length === 10 ? Number(epoch) * 1000 : Number(epoch));
    const today = at.toDateString() === new Date().toDateString();
    return at.toLocaleString([], today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  return RESETS.exec(text)?.[1].replace(/\s+/g, " ").trim();
}

/** What kind of problem a failed request's text is. */
export function claudeProblem(raw: string | undefined, facts: { signedOut?: boolean } = {}): PlainProblem {
  const text = (raw ?? "").trim();
  if (text === CONNECTION_LOST || text === "The companion restarted, so this request stopped.") return { kind: "connection-lost" };
  if (text === "The page was reloaded while this ran, so it stopped.") return { kind: "reloaded" };
  if (/^Another request is still running/.test(text)) return { kind: "other-request" };
  if (/^That request is [\d,]+ characters long/.test(text)) return { kind: "request-too-long" };
  if (/^No agent is (?:installed|ready)/.test(text)) return { kind: "missing" };
  // Credit before limit, limit before busy: a 429 body also says "error", and a limit message can name an hour.
  if (CREDIT.test(text)) return { kind: "credit" };
  if (LIMIT.test(text)) {
    const resets = resetTime(text);
    return { kind: "limit", ...(resets ? { resets } : {}) };
  }
  if (facts.signedOut || SIGNED_OUT.test(text)) return { kind: "signed-out" };
  if (TOO_LONG.test(text)) return { kind: "too-long" };
  if (MODEL.test(text)) return { kind: "model" };
  if (BUSY.test(text)) return { kind: "busy" };
  if (OFFLINE.test(text)) return { kind: "offline" };
  return { kind: "unknown" };
}

/**
 * Claude Code sometimes ends a run "fine" with its limit message as the reply. Only its own fixed openings count, and
 * only when that is the whole reply, so an answer that talks about limits is left alone.
 */
export function replyProblem(reply: string | undefined): PlainProblem | null {
  const text = (reply ?? "").trim();
  if (!text || text.length > 240) return null;
  if (!/^(?:Claude (?:AI )?usage limit reached|You['’]ve (?:hit|reached) your .{0,24}limit|(?:\d+-hour|Weekly|Session|Opus|Sonnet) limit reached|API Error\b|Credit balance is too low|Invalid API key|Not logged in)/i.test(text)) return null;
  return claudeProblem(text);
}

/** At most 20 words each: what happened, what to do. */
export function problemWords(problem: PlainProblem): string {
  switch (problem.kind) {
    case "limit":
      if (!problem.resets) return translateNow("You've reached your Claude plan's limit. Try again later. You can still edit by hand.");
      return /[a-z]{3}/i.test(problem.resets)
        ? translateNow("You've reached your Claude plan's limit. It resets on {time}. You can still edit by hand.", { time: problem.resets })
        : translateNow("You've reached your Claude plan's limit. It resets at {time}. You can still edit by hand.", { time: problem.resets });
    case "credit": return translateNow("Your Claude account is out of credit. Add some, then try again. You can still edit by hand.");
    case "busy": return translateNow("Claude is busy right now. Wait a minute, then try again. You can still edit by hand.");
    case "signed-out": return translateNow("Claude Code is signed out, so this stopped. Sign in, then try again.");
    case "offline": return translateNow("Claude can't be reached. Check your internet, then try again. You can still edit by hand.");
    case "model": return translateNow("Your Claude plan doesn't have this model. Pick another one below, then try again.");
    case "too-long": return translateNow("This chat got too long for Claude. Start a new chat, then ask again.");
    case "connection-lost": return translateNow("The connection to Claude stopped, so this did too. Start the bridge again, then try again.");
    case "reloaded": return translateNow("The page was reloaded, so this stopped. Try again.");
    case "missing": return translateNow("Claude Code isn't on this computer yet. Install it, then try again.");
    case "other-request": return translateNow("Another request is still running. Wait for it to finish, then try again.");
    case "request-too-long": return translateNow("That message is too long. Split it into parts, then send them one by one.");
    case "unknown": return translateNow("Claude stopped with an error. Try again. You can still edit by hand.");
  }
}

/** Trying the same again can work (now, or once the thing named in the words is done). */
export const canTryAgain = (kind: ClaudeProblem): boolean => kind !== "too-long" && kind !== "request-too-long";

export interface ConnectionFacts {
  status: string;
  managed?: boolean;
  cli: { state: string; name?: string } | null;
}

/** The one thing to press to have Claude back, named for what is missing. */
export function connectWords(cli: { state: string } | null, paired: boolean): string {
  if (paired && cli?.state === "signed-out") return translateNow("Sign in to Claude");
  if (paired && cli?.state === "missing") return translateNow("Install Claude Code");
  return translateNow("Connect Claude");
}

/** Why a message can't be sent now, and what to do. Null when it can. */
export function notReadyWords({ status, cli }: ConnectionFacts): string | null {
  if (status === "refused") return translateNow("Cobble is open in another tab. Close that one, then send again.");
  if (status === "impostor") return translateNow("Something else is using Cobble's connection. Open Setup to connect again.");
  if (status !== "paired") return translateNow("I'm asleep. Connect Claude, then send again. You can still edit by hand.");
  if (!cli || cli.state === "checking") return translateNow("Still looking for Claude Code. Send again in a moment.");
  if (cli.state === "missing") return translateNow("Claude Code isn't on this computer yet. Install it, then send again.");
  if (cli.state === "signed-out") return translateNow("Claude Code is signed out. Sign in, then send again.");
  return null;
}

const nameOf = (error: unknown): string => (typeof (error as { name?: unknown } | null)?.name === "string" ? (error as { name: string }).name : "");
const textOf = (error: unknown): string => (error instanceof Error ? error.message : typeof error === "string" ? error : typeof (error as { message?: unknown } | null)?.message === "string" ? (error as { message: string }).message : "");

/** The disk, or the browser's share of it, is full. */
export function isDiskFull(error: unknown): boolean {
  return nameOf(error) === "QuotaExceededError" || /ENOSPC|no space left|quota|disk (?:is )?full|full disk|not enough (?:storage|disk)/i.test(textOf(error));
}

export type ImportProblem = "empty" | "gone" | "disk-full" | "camera" | "not-media" | "broken";

const MEDIA_NAME = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|ts|mxf|ogv|3gp|wmv|flv|mpe?g|mp3|wav|m4a|aac|ogg|oga|opus|flac|aiff?|png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|svg|dng|cr[23]|nef|arw|raf|orf|rw2)$/i;

/** What kept a chosen file out of the project. */
export function importProblem(raw: unknown, file?: { size?: number; name?: string; type?: string }): ImportProblem {
  const text = textOf(raw);
  const name = nameOf(raw);
  if (name === "NotFoundError" || name === "NotReadableError" || /could not be found|permission problems|no longer (?:exists|available)|NotReadableError|NotFoundError|ENOENT/i.test(text)) return "gone";
  if (isDiskFull(raw)) return "disk-full";
  if (/cannot be opened in a browser|ProRes|DNxH|camera raw/i.test(text)) return "camera";
  if (/not a (?:video|media)/i.test(text) || (file?.name && !MEDIA_NAME.test(file.name) && !/^(?:video|audio|image)\//.test(file.type ?? ""))) return "not-media";
  if (file?.size === 0) return "empty";
  return "broken";
}

/** Why a chosen file is not in the project, in one or two plain sentences. Never the reader's own words. */
export function importWords(kind: ImportProblem): string {
  switch (kind) {
    case "gone": return translateNow("This file has moved or its drive is gone. Find it, then add it again.");
    case "disk-full": return translateNow("The disk is full. Free some space, then add this file again.");
    case "camera": return translateNow("This is a camera format browsers can't read. Save it as MP4, then add that.");
    case "not-media": return translateNow("This isn't a video, sound or picture. Pick another file.");
    case "empty": return translateNow("This file is empty. Copy it from the camera or phone again.");
    case "broken": return translateNow("This file is broken or not a kind I can read. Copy it again, or save it as MP4.");
  }
}

export const plainImportReason = (raw: unknown, file?: { size?: number; name?: string; type?: string }): string => importWords(importProblem(raw, file));

export type ExportProblem = "disk-full" | "not-allowed" | "gone" | "memory" | "too-big" | "failed";

export function exportProblem(error: unknown): ExportProblem {
  const text = textOf(error);
  const name = nameOf(error);
  if (isDiskFull(error)) return "disk-full";
  if (name === "NotAllowedError" || name === "SecurityError" || /permission|not allowed|EACCES|EPERM/i.test(text)) return "not-allowed";
  if (name === "NotFoundError" || name === "NotReadableError" || /ENOENT|could not be found/i.test(text)) return "gone";
  if (/too large for an in-memory download/.test(text)) return "too-big";
  if (name === "RangeError" || /out of memory|allocation failed/i.test(text)) return "memory";
  return "failed";
}

/** Why an export did not finish. Known causes only; an error with none says so and what to try. */
export function plainExportError(error: unknown): string {
  const text = textOf(error);
  switch (exportProblem(error)) {
    case "too-big": return translateNow("This video is too big to save this way. Under Save video, pick a file location, then export again.");
    case "disk-full": return translateNow("The disk is full, so the video wasn't saved. Free some space, then export again.");
    case "not-allowed": return translateNow("Cobble may not save there. Pick another folder, then export again.");
    case "gone": return translateNow("The folder or a clip's file is gone. Bring it back, then export again.");
    case "memory": return translateNow("The computer ran out of memory. Close other tabs, then export again.");
    case "failed":
      if (/^The hardware encoder failed/.test(text)) return translateNow("The hardware encoder failed. Choose Auto or Software in the export settings, then export again.");
      // Our own sentences (a missing clip, a wrong range) already say what to do; a browser's never does.
      if (/^[A-Z][^{}<>/\\]{8,180}[.]$/.test(text) && /\b(?:Choose|Relink|Wait for|reduce|Please|Add|Turn|nothing to export)\b/.test(text) && !/Error|undefined|null|codec|encoder|decoder|failed to/i.test(text)) return text;
      return translateNow("The export stopped before it finished. Your edit is safe. Try again.");
  }
}

/** What to do to have the bridge back, for this way of running Cobble. */
export function startAgainWords(managed: boolean): string {
  if (managed) return translateNow("Stop Cobble with Ctrl+C in its Terminal, then run pnpm cobble again.");
  return hostedEditor()
    ? translateNow("Stop the bridge with Ctrl+C in its Terminal, download it again and run its command.")
    : translateNow("Stop the bridge with Ctrl+C in its Terminal, then run its command again.");
}
