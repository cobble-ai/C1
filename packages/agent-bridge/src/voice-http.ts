import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Prompt 23: the radio edit read out by the Mac's own voices (`say`), on this computer, with no network and nothing to
 * download. The caller has already checked loopback, Host, Origin and the pairing token. A guide to time the script
 * by, never the video's sound unless the person chooses "Use this as voice-over".
 *
 *   GET  /voice         { voices: [{ id, name, accent }] }: the voices offered (2 or 3 of those installed)
 *   POST /voice/say     { text, voice } in, audio/wav out (16-bit mono, 22.05 kHz)
 */
export const VOICE_PATHS = new Set(["/voice", "/voice/say"]);

/** Most characters read in one go: a script line, not a book. */
export const MAX_VOICE_TEXT = 2_000;

export interface Voice {
  readonly id: string;
  readonly name: string;
  readonly accent: string;
}

/** The voices offered, in this order, when installed: clear, plain and in different accents. */
export const PREFERRED_VOICES: readonly Voice[] = [
  { id: "Samantha", name: "Samantha", accent: "American" },
  { id: "Daniel", name: "Daniel", accent: "British" },
  { id: "Karen", name: "Karen", accent: "Australian" },
  { id: "Moira", name: "Moira", accent: "Irish" },
  { id: "Alex", name: "Alex", accent: "American" },
];

export interface VoiceDeps {
  readonly platform: NodeJS.Platform;
  /** `say -v ?`'s output. */
  readonly listVoices: () => Promise<string>;
  /** Writes the text, read by the voice, to a WAV file. */
  readonly speak: (voice: string, textFile: string, out: string) => Promise<void>;
}

const run = (file: string, args: string[]) =>
  new Promise<string>((resolve, reject) => execFile(file, args, { timeout: 30_000, maxBuffer: 4 << 20 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));

export const defaultVoiceDeps = (): VoiceDeps => ({
  platform: process.platform,
  listVoices: () => run("/usr/bin/say", ["-v", "?"]),
  // The words go in a file (-f), never as an argument, so nothing in them can be read as an option.
  speak: async (voice, textFile, out) => { await run("/usr/bin/say", ["-v", voice, "-f", textFile, "-o", out, "--file-format=WAVE", "--data-format=LEI16@22050"]); },
});

/** The installed voices' names, from `say -v ?` ("Samantha   en_US   # Hello!…"). */
export function installedVoices(listing: string): Set<string> {
  const out = new Set<string>();
  for (const line of listing.split("\n")) {
    const match = /^(.+?)\s+[a-z]{2}_[A-Z]{2}\b/.exec(line);
    if (match) out.add(match[1].trim());
  }
  return out;
}

const cache = new WeakMap<VoiceDeps, { at: number; voices: Voice[] }>();
let shared: VoiceDeps | null = null;

export async function offeredVoices(deps: VoiceDeps): Promise<Voice[]> {
  if (deps.platform !== "darwin") return [];
  const cached = cache.get(deps);
  if (cached && Date.now() - cached.at < 60_000) return cached.voices;
  const installed = installedVoices(await deps.listVoices().catch(() => ""));
  const voices = PREFERRED_VOICES.filter((voice) => installed.has(voice.id)).slice(0, 3);
  cache.set(deps, { at: Date.now(), voices });
  return voices;
}

function cors(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  return origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
}

function json(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors(req) });
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage, limit: number): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function handleVoice(req: IncomingMessage, res: ServerResponse, deps: VoiceDeps = (shared ??= defaultVoiceDeps())): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!VOICE_PATHS.has(url.pathname)) return false;
  if (req.method === "OPTIONS") {
    const headers: Record<string, string> = { ...cors(req), "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "600" };
    if (req.headers["access-control-request-private-network"] === "true") headers["access-control-allow-private-network"] = "true";
    res.writeHead(204, headers);
    res.end();
    return true;
  }
  if (url.pathname === "/voice") {
    if (req.method !== "GET") return json(req, res, 405, { error: "Use GET /voice." }), true;
    json(req, res, 200, { voices: await offeredVoices(deps) });
    return true;
  }
  if (req.method !== "POST") return json(req, res, 405, { error: "Use POST /voice/say." }), true;
  const raw = await body(req, 16_000);
  let input: { text?: unknown; voice?: unknown } = {};
  try {
    input = raw ? (JSON.parse(raw) as typeof input) : {};
  } catch {
    input = {};
  }
  const text = typeof input.text === "string" ? input.text.trim() : "";
  const voices = await offeredVoices(deps);
  const voice = voices.find((v) => v.id === input.voice);
  if (!text || text.length > MAX_VOICE_TEXT) return json(req, res, 400, { error: `Give the words to read, at most ${MAX_VOICE_TEXT} characters.` }), true;
  if (!voice) return json(req, res, 400, { error: voices.length ? "Pick one of the voices offered." : "This computer has no voice to read with." }), true;
  const dir = await mkdtemp(join(tmpdir(), "cobble-voice-"));
  try {
    const textFile = join(dir, "line.txt");
    const out = join(dir, "line.wav");
    await writeFile(textFile, text, "utf8");
    await deps.speak(voice.id, textFile, out);
    const wav = await readFile(out);
    res.writeHead(200, { "content-type": "audio/wav", "cache-control": "no-store", "content-length": String(wav.length), ...cors(req) });
    res.end(wav);
  } catch {
    json(req, res, 500, { error: "The voice could not read that line. Try again." });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return true;
}
