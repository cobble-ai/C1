import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CompanionError,
  ENGINE_SETTING_KEY,
  engineSetting,
  parseSpeechStatus,
  readNdjson,
  readSpeechStatus,
  recordEngineOf,
  transcribeOnCompanion,
  type CompanionDeps,
} from "./speech-companion";
import { toInt16Pcm } from "./speech-audio";

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

const streamOf = (...parts: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    },
  });

async function collect(stream: ReadableStream<Uint8Array>) {
  const out: Array<Record<string, unknown>> = [];
  for await (const line of readNdjson(stream)) out.push(line);
  return out;
}

describe("readNdjson", () => {
  it("joins lines split across chunks and reads a last line with no newline", async () => {
    expect(await collect(streamOf('{"type":"progr', 'ess","fraction":0.4', '2}\n{"type":"result","words":[]}'))).toEqual([
      { type: "progress", fraction: 0.42 },
      { type: "result", words: [] },
    ]);
  });

  it("skips blank lines and lines that are not JSON objects", async () => {
    expect(await collect(streamOf('\n\r\nnot json\n42\n{"type":"error","message":"x"}\r\n'))).toEqual([{ type: "error", message: "x" }]);
  });

  it("reads a character split between two chunks", async () => {
    const bytes = new TextEncoder().encode('{"text":"café"}\n');
    const split = bytes.indexOf(0xc3) + 1;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, split));
        controller.enqueue(bytes.slice(split));
        controller.close();
      },
    });
    expect(await collect(stream)).toEqual([{ text: "café" }]);
  });
});

describe("companion status", () => {
  it("reads the status and fills in what is missing", () => {
    expect(parseSpeechStatus({ ready: false, engine: null, model: { name: "m", bytes: 5, downloading: true, received: 2 } })).toEqual({
      ready: false,
      engine: null,
      model: { name: "m", bytes: 5, present: false, downloading: true, received: 2, total: 5, etaSeconds: null },
    });
    expect(parseSpeechStatus({ nope: 1 })).toBeNull();
    expect(parseSpeechStatus(null)).toBeNull();
  });

  it("is null when nothing answers or the answer is not a status", async () => {
    const down: CompanionDeps = { fetch: (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch, base: async () => "http://x" };
    expect(await readSpeechStatus(down)).toBeNull();
    const wrong: CompanionDeps = { fetch: (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch, base: async () => "http://x" };
    expect(await readSpeechStatus(wrong)).toBeNull();
    const missing: CompanionDeps = { fetch: (async () => new Response("", { status: 404 })) as unknown as typeof fetch, base: async () => "http://x" };
    expect(await readSpeechStatus(missing)).toBeNull();
  });

  it("sends the pairing token on every speech request, and nothing when there is none", async () => {
    const seen: (string | null)[] = [];
    const record = (async (_input: FetchInput, init?: FetchInit) => {
      seen.push(new Headers(init?.headers).get("authorization"));
      return new Response("{}", { status: 401 });
    }) as unknown as typeof fetch;
    await readSpeechStatus({ fetch: record, base: async () => "http://x", token: async () => "tok-123" });
    await expect(transcribeOnCompanion({ fetch: record, base: async () => "http://x", token: async () => "tok-123" }, new Int16Array(4))).rejects.toThrow(CompanionError);
    await readSpeechStatus({ fetch: record, base: async () => "http://x" });
    expect(seen).toEqual(["Bearer tok-123", "Bearer tok-123", null]);
  });

  it("keeps the engine's name, not its version, in the record", () => {
    expect(recordEngineOf("whisper.cpp 1.9.6")).toBe("whisper.cpp");
    expect(recordEngineOf("")).toBe("whisper.cpp");
  });
});

describe("engine setting", () => {
  afterEach(() => localStorage.removeItem(ENGINE_SETTING_KEY));

  it("is auto unless set to browser or companion", () => {
    expect(engineSetting()).toBe("auto");
    localStorage.setItem(ENGINE_SETTING_KEY, "browser");
    expect(engineSetting()).toBe("browser");
    localStorage.setItem(ENGINE_SETTING_KEY, "companion");
    expect(engineSetting()).toBe("companion");
    localStorage.setItem(ENGINE_SETTING_KEY, "gpu");
    expect(engineSetting()).toBe("auto");
  });
});

describe("transcribeOnCompanion", () => {
  const deps = (respond: (init?: FetchInit) => Promise<Response>): CompanionDeps => ({
    fetch: vi.fn(async (_url: FetchInput, init?: FetchInit) => respond(init)) as unknown as typeof fetch,
    base: async () => "http://127.0.0.1:5999",
  });

  it("reports progress, then returns the words", async () => {
    const fractions: number[] = [];
    const result = await transcribeOnCompanion(
      deps(async () => new Response(streamOf('{"type":"progress","fraction":0.25}\n{"type":"progress","fraction":1.5}\n{"type":"result","words":[{"text":"a","start":0,"end":0.5},{"text":"bad"}],"seconds":2,"engine":"whisper.cpp 1.9.6"}\n'))),
      new Int16Array(4),
      { onProgress: (f) => fractions.push(f) },
    );
    expect(fractions).toEqual([0.25, 1]);
    expect(result).toEqual({ words: [{ text: "a", start: 0, end: 0.5 }], seconds: 2, engine: "whisper.cpp 1.9.6" });
  });

  it("throws a companion error for an error line, a bad status, or a stream that ends early", async () => {
    await expect(transcribeOnCompanion(deps(async () => new Response(streamOf('{"type":"error","message":"busy"}\n'))), new Int16Array(1))).rejects.toBeInstanceOf(CompanionError);
    await expect(transcribeOnCompanion(deps(async () => new Response("no", { status: 500 })), new Int16Array(1))).rejects.toBeInstanceOf(CompanionError);
    await expect(transcribeOnCompanion(deps(async () => new Response(streamOf('{"type":"progress","fraction":0.1}\n'))), new Int16Array(1))).rejects.toThrow("stopped before");
  });

  it("passes the abort signal on, so stopping cancels the job on the companion", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const pending = transcribeOnCompanion(
      deps((init) => {
        seen = init?.signal ?? undefined;
        return new Promise((_resolve, reject) => {
          const fail = () => reject(new DOMException("Aborted", "AbortError"));
          if (init?.signal?.aborted) fail();
          init?.signal?.addEventListener("abort", fail);
        });
      }),
      new Int16Array(1),
      { signal: controller.signal },
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(seen?.aborted).toBe(true);
  });
});

describe("toInt16Pcm", () => {
  it("converts and clamps in slices", async () => {
    const out = await toInt16Pcm(Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2]), undefined, 2);
    expect([...out]).toEqual([0, 16384, -16384, 32767, -32768, 32767, -32768]);
  });
});
