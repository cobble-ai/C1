/**
 * Clips whose sound is out of step with their picture inside the file itself.
 *
 * Prompt 29, from real clips: five of twenty-one camera clips had their sound track starting 14 to 51 seconds after
 * the picture had already begun (or ended), and running 8.8% longer. Everything read such a clip as written: a 17 s
 * clip was 1:09 long, "A thousand users" was not heard at all, and a line from it would have shown the wrong lips.
 *
 * The packets are copied, not decoded, into a new file with their times put right; the person's own file is never
 * touched. A clip where the two simply differ in length (music that ends early, a silent tail) is left alone.
 */
import type { EncodedPacket as Packet } from "mediabunny";

export interface TrackTimes {
  /** Seconds in the file. */
  readonly start: number;
  readonly duration: number;
}

export interface SoundFix {
  /** Take this much off every sound time. */
  readonly soundShift: number;
  /** Multiply every picture time by this (the picture was written too fast). */
  readonly pictureStretch: number;
}

/** Sound this late is a fault in the file; a real recording's two tracks start within a few frames of each other. */
const LATE_SECONDS = 1;
/** Sound and picture of one recording last the same, give or take this. */
const SAME_LENGTH = 0.02;
/** The one other way seen: the picture written 8.8% too fast for its sound, whatever the clip's length. */
const FAST_PICTURE = 48_000 / 44_100;
const FAST_PICTURE_SLACK = 0.006;
/** In those clips the sound also began a moment before the picture (measured on the lips in three clips). */
const FAST_PICTURE_LEAD = 0.45;

/** How to put a clip right, or null when it is right (or wrong in a way that cannot be known). */
export function soundFix(picture: TrackTimes, sound: TrackTimes): SoundFix | null {
  if (!(picture.duration > 1) || !(sound.duration > 1)) return null;
  if (sound.start - picture.start < LATE_SECONDS) return null;
  const ratio = sound.duration / picture.duration;
  const shift = sound.start - picture.start;
  if (Math.abs(ratio - 1) <= Math.max(SAME_LENGTH, 0.5 / picture.duration)) return { soundShift: shift, pictureStretch: 1 };
  if (Math.abs(ratio - FAST_PICTURE) <= Math.max(FAST_PICTURE_SLACK, 0.15 / picture.duration)) return { soundShift: shift + FAST_PICTURE_LEAD, pictureStretch: FAST_PICTURE };
  return null;
}

const CONTAINER = /\.(mov|mp4|m4v)$/i;

/** Room for the copy, with some to spare. Unknown is taken as enough: writing fails cleanly when it is not. */
async function roomFor(bytes: number): Promise<boolean> {
  const { quota, usage } = (await navigator.storage?.estimate?.().catch(() => undefined)) ?? {};
  return quota === undefined || usage === undefined || quota - usage > bytes * 2;
}

const FOLDER = "lined-up";
/** Copies from an earlier day: the project keeps its own, so these are only taking up room. */
async function clearOld(root: FileSystemDirectoryHandle): Promise<void> {
  const folder = (await root.getDirectoryHandle(FOLDER).catch(() => null)) as (FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }) | null;
  if (!folder) return;
  for await (const entry of folder.values()) {
    if (entry.kind !== "file") continue;
    const made = await (entry as FileSystemFileHandle).getFile().catch(() => null);
    if (made && Date.now() - made.lastModified > 86_400_000) await folder.removeEntry(entry.name).catch(() => undefined);
  }
}

/** The clip with its sound lined up, or null when it needs nothing or cannot be done. Never throws. */
export async function lineUpSound(file: File): Promise<File | null> {
  if (!CONTAINER.test(file.name) || typeof navigator === "undefined" || !navigator.storage?.getDirectory) return null;
  let dispose: (() => void) | undefined;
  try {
    const { Input, ALL_FORMATS, BlobSource, EncodedPacket, EncodedPacketSink, EncodedAudioPacketSource, EncodedVideoPacketSource, Output, MovOutputFormat, StreamTarget } = await import("mediabunny");
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    dispose = () => input[Symbol.dispose]?.();
    const [picture, sound] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    if (!picture?.codec || !sound?.codec) return null;
    // The start is one packet's time: cheap, so an ordinary clip costs nothing.
    const [pictureStart, soundStart] = await Promise.all([picture.getFirstTimestamp(), sound.getFirstTimestamp()]);
    if (soundStart - pictureStart < LATE_SECONDS) return null;
    const [pictureEnd, soundEnd] = await Promise.all([picture.computeDuration(), sound.computeDuration()]);
    const fix = soundFix({ start: pictureStart, duration: pictureEnd - pictureStart }, { start: soundStart, duration: soundEnd - soundStart });
    const [pictureConfig, soundConfig] = await Promise.all([picture.getDecoderConfig(), sound.getDecoderConfig()]);
    if (!fix || !pictureConfig || !soundConfig || !(await roomFor(file.size))) return null;

    const root = await navigator.storage.getDirectory();
    await clearOld(root).catch(() => undefined);
    const folder = await root.getDirectoryHandle(FOLDER, { create: true });
    const handle = await folder.getFileHandle(`${crypto.randomUUID()}.mov`, { create: true });
    const output = new Output({ format: new MovOutputFormat({ fastStart: false }), target: new StreamTarget((await handle.createWritable()) as unknown as WritableStream<never>, { chunked: true }) });
    const pictureOut = new EncodedVideoPacketSource(picture.codec);
    const soundOut = new EncodedAudioPacketSource(sound.codec);
    output.addVideoTrack(pictureOut, { rotation: picture.rotation });
    output.addAudioTrack(soundOut);
    await output.start();

    // Side by side in time, so neither track is held in memory while the other is written.
    const lists = [
      { packets: new EncodedPacketSink(picture).packets(), at: (t: number) => (t - pictureStart) * fix.pictureStretch, stretch: fix.pictureStretch, put: (p: Packet, first: boolean) => pictureOut.add(p, first ? { decoderConfig: pictureConfig } : undefined) },
      { packets: new EncodedPacketSink(sound).packets(), at: (t: number) => t - pictureStart - fix.soundShift, stretch: 1, put: (p: Packet, first: boolean) => soundOut.add(p, first ? { decoderConfig: soundConfig } : undefined) },
    ].map((list) => ({ ...list, next: null as Packet | null, done: false, first: true }));
    const read = async (list: (typeof lists)[number]) => {
      for (;;) {
        const step = await list.packets.next();
        if (step.done) {
          list.done = true;
          list.next = null;
          return;
        }
        const at = list.at(step.value.timestamp);
        // Sound from before the picture began is left out.
        if (at < -1e-6) continue;
        const { data, type, duration, sequenceNumber, byteLength, sideData } = step.value;
        list.next = new EncodedPacket(data, type, Math.max(0, at), duration * list.stretch, sequenceNumber, byteLength, sideData);
        return;
      }
    };
    await Promise.all(lists.map(read));
    for (;;) {
      const list = lists.filter((l) => l.next).sort((a, b) => a.next!.timestamp - b.next!.timestamp)[0];
      if (!list?.next) break;
      await list.put(list.next, list.first);
      list.first = false;
      await read(list);
    }
    pictureOut.close();
    soundOut.close();
    await output.finalize();
    const made = await handle.getFile();
    return new File([made], file.name, { type: file.type || "video/quicktime", lastModified: file.lastModified });
  } catch (error) {
    console.warn("[late-sound] left as it was:", error);
    return null;
  } finally {
    dispose?.();
  }
}
