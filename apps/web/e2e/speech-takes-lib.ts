import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A five-minute spoken fixture for the on-device transcription run, made with the macOS `say` voice (local, nothing is
 * sent anywhere). Each subject is said as an abandoned opening, a full attempt and a second full attempt, so the take
 * grouping has something real to work on. The recording is padded or trimmed to exactly the asked length.
 */
const SUBJECTS = [
  "the camera has a very bright screen that you can read outside",
  "the battery lasts for about nine hours of normal recording",
  "this lens stays sharp from one corner of the picture to the other",
  "the microphone picks up my voice clearly even next to a busy road",
  "the menu is simple enough that you will learn it in one afternoon",
  "we carried the whole kit up the mountain in a small backpack",
  "the files copy to my laptop faster than I expected them to",
  "the grip feels comfortable when you hold it for a long time",
  "low light footage looks clean until the room gets really dark",
  "the stabilizer removes most of the shake when I am walking",
  "I recommend buying a second card before your first big trip",
  "the price went down twice since the product first came out",
  "the colours look natural straight out of the camera",
  "the tripod folds small enough to fit under an airplane seat",
  "next week we will compare it with the older model side by side",
];

const SAMPLE_RATE = 16_000;
const WAV_HEADER = 44;

/** PCM of a 16 kHz mono 16-bit WAV: the bytes of its `data` chunk. */
function pcmOf(path: string): Buffer {
  const wav = readFileSync(path);
  for (let at = 12; at + 8 <= wav.length; ) {
    const size = wav.readUInt32LE(at + 4);
    if (wav.toString("ascii", at, at + 4) === "data") return wav.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error("The speech fixture has no audio data.");
}

function wavOf(pcm: Buffer): Buffer {
  const header = Buffer.alloc(WAV_HEADER);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function makeSpeechFixture(directory: string, seconds: number): string {
  const silence = (ms: number) => `[[slnc ${ms}]]`;
  const chunks: Buffer[] = [];
  const wanted = seconds * SAMPLE_RATE * 2;
  let bytes = 0;
  for (let i = 0; bytes < wanted; i++) {
    const subject = SUBJECTS[i % SUBJECTS.length];
    const opening = subject.split(" ").slice(0, 4).join(" ");
    const sentence = `${subject[0].toUpperCase()}${subject.slice(1)}.`;
    const script = `${opening} ${silence(1100)} ${sentence} ${silence(1400)} Um, ${sentence} ${silence(2200)}`;
    const part = join(directory, `part-${i}.wav`);
    execFileSync("say", ["-o", part, `--data-format=LEI16@${SAMPLE_RATE}`, script]);
    const pcm = pcmOf(part);
    chunks.push(pcm);
    bytes += pcm.length;
  }
  const path = join(directory, `speech-${seconds}s.wav`);
  writeFileSync(path, wavOf(Buffer.concat(chunks).subarray(0, wanted)));
  return path;
}
