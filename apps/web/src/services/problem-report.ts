/**
 * The report "Something wrong?" shows: built only from names on lists, numbers, and errors already cut down
 * (problem-log.ts). There is no field a clip's name, a script, a path, an address or a key could travel in.
 */
import { translateNow } from "@openreel/i18n/translate";
import { ACTIONS, ERRORS, type ActionKey, type LoggedAction, type LoggedError } from "./problem-log";

export interface ClipGroup { kind: "video" | "audio" | "image"; count: number; /** "4K", "1080p"… from lists below. */ size?: string; codec?: string; fps?: number }

export interface ReportFacts {
  now: number;
  screen: ActionKey;
  busy: ReadonlyArray<"exporting" | "cobble" | "transcribing">;
  /** "0.1.2", and the hash the build's file has, when it has one. */
  editor: string;
  build?: string;
  bridge: { state: "off" | "old" | "current"; version?: string };
  claude: { state: "ready" | "signed-out" | "missing" | "unknown"; version?: string };
  browser: string;
  system: string;
  clips: readonly ClipGroup[];
  seconds: number;
}

const CODECS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:hevc|hvc1|hev1|h\.?265)/i, "HEVC"], [/^(?:avc|h\.?264)/i, "H.264"], [/^vp0?9/i, "VP9"], [/^vp0?8/i, "VP8"], [/^av0?1/i, "AV1"],
  [/prores|^ap[c4]/i, "ProRes"], [/dnx/i, "DNxHD"], [/^mpeg-?2/i, "MPEG-2"], [/^aac|^mp4a/i, "AAC"], [/^mp3/i, "MP3"], [/^opus/i, "Opus"], [/^pcm/i, "PCM"], [/^flac/i, "FLAC"],
];
/** A codec by its usual name; one not on the list is "other format", never the file's own text. */
export const codecName = (codec: string | undefined): string | undefined => (codec ? CODECS.find(([test]) => test.test(codec))?.[1] ?? "" : undefined);

/** "4K", "1080p" from the longer side. */
export function sizeName(width?: number, height?: number): string | undefined {
  const long = Math.max(width ?? 0, height ?? 0);
  if (!(long > 0)) return undefined;
  return long >= 7000 ? "8K" : long >= 3800 ? "4K" : long >= 2500 ? "2.7K" : long >= 1900 ? "1080p" : long >= 1270 ? "720p" : "SD";
}

export interface ClipLike { type: string; metadata: { width?: number; height?: number; codec?: string; frameRate?: number; duration?: number } }

export function clipGroups(items: readonly ClipLike[]): { clips: ClipGroup[]; seconds: number } {
  const groups = new Map<string, ClipGroup>();
  let seconds = 0;
  for (const { type, metadata } of items) {
    const kind = type === "audio" || type === "image" ? type : "video";
    if (kind !== "image" && Number.isFinite(metadata.duration)) seconds += metadata.duration ?? 0;
    const size = kind === "audio" ? undefined : sizeName(metadata.width, metadata.height);
    const codec = kind === "image" ? undefined : codecName(metadata.codec);
    const fps = kind === "video" && Number(metadata.frameRate) > 0 ? Math.round(Number(metadata.frameRate) * 100) / 100 : undefined;
    const key = [kind, size, codec, fps].join("|");
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { kind, count: 1, ...(size ? { size } : {}), ...(codec !== undefined ? { codec } : {}), ...(fps ? { fps } : {}) });
  }
  return { clips: [...groups.values()].sort((a, b) => b.count - a.count), seconds };
}

export function minutes(seconds: number): string {
  if (seconds < 60) return translateNow("{count} s", { count: Math.round(seconds) });
  return translateNow("{count} min", { count: Math.round(seconds / 60) });
}

function clipLines(clips: readonly ClipGroup[], seconds: number): string[] {
  const total = clips.reduce((sum, group) => sum + group.count, 0);
  if (!total) return [translateNow("No clips")];
  const words = (group: ClipGroup) => [group.size, group.codec === "" ? translateNow("other format") : group.codec, group.fps ? `${group.fps} fps` : ""].filter(Boolean).join(" ")
    || (group.kind === "image" ? translateNow("pictures") : group.kind === "audio" ? translateNow("sound") : translateNow("video"));
  const all = [total === 1 ? translateNow("1 clip") : translateNow("{count} clips", { count: total }), ...(clips.length === 1 ? [words(clips[0])] : []), ...(seconds > 0 ? [minutes(seconds)] : [])].join(", ");
  if (clips.length === 1) return [all];
  const shown = clips.slice(0, 5).map((group) => `- ${group.count} × ${words(group)}`);
  const rest = clips.slice(5).reduce((sum, group) => sum + group.count, 0);
  return [all, ...shown, ...(rest ? [`- ${translateNow("{count} more", { count: rest })}`] : [])];
}

const SCREEN: Partial<Record<ActionKey, string>> = { "open-home": "Home", "open-plan": "Plan", "open-film": "Film", "open-new-video": "New video", "open-check-plan": "Check the plan", "open-cut": "Cut", "open-editor": "Editor", "open-done": "Done", "open-setup": "Setup" };

const VERSION = /^\d{1,4}(?:\.\d{1,4}){1,3}$/;
const STAMP = /^\d{1,4}(?:\.\d{1,4}){1,2}\+[0-9a-f]{10,16}$/;
/** A version number, or nothing: whatever else a program answered is left out. */
export const cleanVersion = (value: unknown): string | undefined => {
  const text = typeof value === "string" ? value.trim() : "";
  if (STAMP.test(text)) return text;
  const found = /(?:^|\s|v)(\d{1,4}(?:\.\d{1,4}){1,3})(?=\s|$)/.exec(text.slice(0, 80))?.[1];
  return found && VERSION.test(found) ? found : undefined;
};

/** The browser and its main version, and the system, from fixed lists. */
export function browserOf(nav: { userAgent: string; userAgentData?: { brands?: Array<{ brand: string; version: string }>; platform?: string } }): { browser: string; system: string } {
  const ua = nav.userAgent;
  const from = (name: string, test: RegExp) => { const found = test.exec(ua); return found ? `${name}${found[1] ? ` ${found[1]}` : ""}` : undefined; };
  const browser = from("Edge", /Edg\/(\d{1,4})/) ?? from("Firefox", /(?:Firefox|FxiOS)\/(\d{1,4})/) ?? from("Chrome", /(?:Chrome|CriOS)\/(\d{1,4})/) ?? from("Safari", /Version\/(\d{1,3}(?:\.\d{1,2})?).*Safari\//) ?? "Another browser";
  const system = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /CrOS/.test(ua) ? "ChromeOS" : /Mac/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "another system";
  return { browser, system };
}

/** The whole report, as it is shown and copied. */
export function reportText(facts: ReportFacts, log: { actions: readonly LoggedAction[]; errors: readonly LoggedError[] }, locale?: string): string {
  const clock = (at: number) => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(at);
  const busy = { exporting: translateNow("an export was running"), cobble: translateNow("Cobble was working"), transcribing: translateNow("clips were being transcribed") };
  const bridge = { off: translateNow("not connected"), old: translateNow("out of date"), current: translateNow("up to date") }[facts.bridge.state];
  const claude = { ready: translateNow("ready"), "signed-out": translateNow("signed out"), missing: translateNow("not found"), unknown: translateNow("not known") }[facts.claude.state];
  const line = (label: string, ...rest: Array<string | undefined>) => `${label}: ${rest.filter(Boolean).join(", ")}`;
  return [
    translateNow("Cobble problem report"),
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(facts.now),
    "",
    line(translateNow("Screen"), translateNow(SCREEN[facts.screen] ?? "Another screen"), ...facts.busy.map((key) => busy[key])),
    `${translateNow("Clips")}: ${clipLines(facts.clips, facts.seconds).join("\n")}`,
    "",
    translateNow("Versions"),
    line("Cobble", [cleanVersion(facts.editor), facts.build && /^[\w-]{4,16}$/.test(facts.build) ? `(${facts.build})` : ""].filter(Boolean).join(" ")),
    line(translateNow("Bridge"), cleanVersion(facts.bridge.version), bridge),
    line("Claude Code", cleanVersion(facts.claude.version), claude),
    line(translateNow("Browser"), facts.browser, facts.system),
    "",
    translateNow("Last steps"),
    ...(log.actions.length ? log.actions.map((item) => `${clock(item.at)} ${translateNow(ACTIONS[item.did], item.count ? { count: item.count } : undefined).replace("{count}", "?")}`) : [translateNow("None yet")]),
    "",
    translateNow("Last errors"),
    ...(log.errors.length ? log.errors.map((item) => `${clock(item.at)} ${item.kind ? translateNow(ERRORS[item.kind]) : `${item.type ?? "Error"}${item.text ? `: ${item.text}` : ""}`}`) : [translateNow("None")]),
  ].join("\n");
}
