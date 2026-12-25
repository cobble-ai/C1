import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * Finding faces on real footage, run by hand. COBBLE_REAL_FILES is a text file with one absolute video path a line;
 * COBBLE_REAL_OUT is a folder outside the repo. Each video is looked at every second (COBBLE_REAL_EVERY changes that).
 * Everything stays on this computer, and nothing is written but numbers (faces.json) and one contact sheet a file, with
 * the boxes drawn, all into COBBLE_REAL_OUT. Thin box: as the detector gave it. Thick box: the whole head, as it is used.
 *
 *   COBBLE_REAL_FILES=/path/list.txt COBBLE_REAL_OUT=/path/out OPENREEL_E2E_PORT=5611 \
 *     npx playwright test e2e/real-p29-faces.spec.ts --project=gpu
 */
const LIST = process.env.COBBLE_REAL_FILES;
const OUT = process.env.COBBLE_REAL_OUT;
const EVERY = Number(process.env.COBBLE_REAL_EVERY) || 1;
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

test.skip(!LIST || !OUT, "Set COBBLE_REAL_FILES and COBBLE_REAL_OUT to run this on real footage.");

test("faces in real footage, every second", async ({ page }) => {
  test.setTimeout(3 * 60 * 60_000);
  const out = resolve(OUT!);
  const inside = relative(resolve(REPO), out);
  expect(inside.startsWith("..") || isAbsolute(inside), "COBBLE_REAL_OUT must be outside the repo").toBe(true);
  const files = readFileSync(LIST!, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  mkdirSync(out, { recursive: true });
  const asked: string[] = [];
  page.on("request", (request) => { if (/^https?:/.test(request.url()) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(request.url())) asked.push(request.url()); });
  await page.goto("/");
  await page.evaluate(() => { const input = document.createElement("input"); input.type = "file"; input.id = "real-file"; document.body.append(input); });
  const report: unknown[] = [];
  for (const [index, path] of files.entries()) {
    if (!existsSync(path)) { report.push({ file: basename(path), error: "not there" }); continue; }
    await page.locator("#real-file").setInputFiles(path);
    const seen = await page.evaluate(async ({ id, every }) => {
      const { facesAt, faceProblem, faceTimes } = await import("/src/services/faces/face-reader.ts" as string);
      const { FACE_PAD } = await import("/src/services/faces/face-boxes.ts" as string);
      const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("/@id/mediabunny" as string);
      const file = (document.getElementById("real-file") as HTMLInputElement).files![0];
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      if (!track) return { error: "no picture" };
      const seconds = await track.computeDuration();
      const times = Array.from({ length: Math.max(1, Math.floor(seconds / every)) }, (_, i) => Math.min(seconds - 0.05, (i + 0.5) * every));
      const before = faceTimes(), from = performance.now();
      const found = await facesAt({ id, type: "video", blob: file }, times) as Map<number, Array<{ x: number; y: number; w: number; h: number }> | null>;
      const wall = performance.now() - from, after = faceTimes();
      const looked = Math.max(1, after.samples - before.samples);
      // As a talking clip would be read (faces-over.ts): what is believed, held over the moments between.
      const { believed } = await import("/src/services/faces/face-boxes.ts" as string);
      const kept = believed([...found]) as Array<readonly [number, Array<{ x: number; y: number; w: number; h: number }>]>;
      if (kept.length) for (const [at] of found) found.set(at, [...kept].sort((a, b) => Math.abs(a[0] - at) - Math.abs(b[0] - at))[0][1]);
      else for (const [at] of found) found.set(at, []);
      const samples = [...found].map(([at, faces]) => ({ at, read: faces !== null, faces: (faces ?? []).map((face) => ({ x: +(face.x + face.w / 2).toFixed(3), y: +(face.y + face.h / 2).toFixed(3), w: +face.w.toFixed(3), h: +face.h.toFixed(3) })) }));
      // The sheet: at most 60 pictures, evenly through the file.
      const some = [...found].filter((_, i) => i % Math.ceil(found.size / 60) === 0);
      const wide = 240, tall = Math.round((wide * track.displayHeight) / track.displayWidth), across = 6;
      const sheet = document.createElement("canvas");
      sheet.width = wide * across; sheet.height = (tall + 18) * Math.ceil(some.length / across);
      const context = sheet.getContext("2d")!;
      context.fillStyle = "#101010"; context.fillRect(0, 0, sheet.width, sheet.height);
      const sink = new CanvasSink(track, { width: wide, height: tall, fit: "fill" });
      let i = 0;
      for await (const frame of sink.canvasesAtTimestamps(some.map(([at]) => at))) {
        const [at, faces] = some[i];
        const left = (i % across) * wide, top = Math.floor(i / across) * (tall + 18);
        if (frame) context.drawImage(frame.canvas, left, top);
        for (const face of faces ?? []) {
          context.strokeStyle = "#00E5FF"; context.lineWidth = 3;
          context.strokeRect(left + face.x * wide, top + face.y * tall, face.w * wide, face.h * tall);
          // The detector's own box, back from the head's (right unless the edge of the picture cut it).
          const w = face.w / (1 + 2 * FACE_PAD.side), h = face.h / (1 + FACE_PAD.up + FACE_PAD.down);
          context.strokeStyle = "#FFFFFF"; context.lineWidth = 1;
          context.strokeRect(left + (face.x + w * FACE_PAD.side) * wide, top + (face.y + h * FACE_PAD.up) * tall, w * wide, h * tall);
        }
        context.fillStyle = faces?.length ? "#FFFFFF" : "#FF7A7A"; context.font = "12px sans-serif";
        context.fillText(`${at} s, ${faces === null ? "not read" : `${faces.length} found`}`, left + 4, top + tall + 13);
        i += 1;
      }
      return { size: [track.displayWidth, track.displayHeight], seconds, samples, ...(samples.every((item) => !item.read) ? { problem: faceProblem() ?? "unknown" } : {}), withFace: samples.filter((item) => item.faces.length).length, notRead: samples.filter((item) => !item.read).length, msPerSample: +(wall / looked).toFixed(1), detectMsPerSample: +((after.detectMs - before.detectMs) / looked).toFixed(1), sheet: sheet.toDataURL("image/jpeg", 0.85) };
    }, { id: `real-${index}`, every: EVERY });
    const name = `${String(index + 1).padStart(2, "0")}-${basename(path).replace(/[^\w.-]+/g, "_")}`;
    if ("sheet" in seen) {
      const { sheet, ...numbers } = seen;
      writeFileSync(join(out, `${name}.jpg`), Buffer.from(sheet!.split(",")[1], "base64"));
      report.push({ file: basename(path), ...numbers });
      console.log(`${name}: a face in ${numbers.withFace} of ${numbers.samples!.length} samples, ${numbers.notRead} not read, ${numbers.msPerSample} ms a sample (${numbers.detectMsPerSample} ms to find faces)${numbers.problem ? `: ${numbers.problem}` : ""}`);
    } else report.push({ file: basename(path), ...seen });
    writeFileSync(join(out, "faces.json"), JSON.stringify({ every: EVERY, files: report }, null, 2));
  }
  expect(asked, "nothing is asked of another site").toEqual([]);
});
