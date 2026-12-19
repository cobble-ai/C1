import { beforeEach, describe, expect, it, vi } from "vitest";
import { agreeAndStartSpeechModelPrep, getSpeechPrep, resetSpeechPrep, speechPrepMessage, startSpeechModelPrep, type SpeechPrepDeps } from "./speech-model-prep";
import type { SpeechStatus } from "./speech-companion";

type FetchInit = Parameters<typeof fetch>[1];

const status = (received: number, ready = false): SpeechStatus => ({
  ready,
  engine: ready ? "whisper.cpp 1.9.6" : null,
  model: { name: "m", bytes: 547e6, present: ready, downloading: !ready, received, total: 547e6, etaSeconds: ready ? null : 30 },
});

function companionAnswering(statuses: Array<SpeechStatus | "down">) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      base: async () => "http://127.0.0.1:5999",
      fetch: (async (url: string, init?: FetchInit) => {
        calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
        const next = statuses.length > 1 ? statuses.shift()! : statuses[0];
        if (next === "down") throw new TypeError("Failed to fetch");
        return Response.json(next);
      }) as unknown as typeof fetch,
    },
  };
}

const browser = (onPreload: (emit: (loaded: number, total: number) => void) => Promise<void>) => {
  let state = { loaded: 0, total: 0, ready: false };
  const listeners = new Set<() => void>();
  const preload = vi.fn(() => onPreload((loaded, total) => {
    state = { loaded, total, ready: false };
    for (const listener of listeners) listener();
  }));
  return {
    preload,
    deps: async () => ({ preload, state: () => state, subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)) }),
  };
};

describe("speech model on the first-run screen", () => {
  beforeEach(() => resetSpeechPrep());

  it("asks the companion to get its model and shows how far it is", async () => {
    const seen: string[] = [];
    const companion = companionAnswering([{ ...status(0), model: { ...status(0).model, downloading: false } }, status(120e6), status(547e6, true)]);
    const web = browser(async () => undefined);
    const deps: SpeechPrepDeps = { companion: companion.deps, browser: web.deps, mayDownload: () => true, sleep: async () => void seen.push(speechPrepMessage(getSpeechPrep())) };
    await startSpeechModelPrep(deps);
    expect(companion.calls.slice(0, 2)).toEqual(["GET /speech", "POST /speech/prepare"]);
    expect(seen).toContain("Speech model: 120 of 547 MB, about 30 s left");
    expect(speechPrepMessage(getSpeechPrep())).toBe("Speech model: Ready");
    expect(web.preload).not.toHaveBeenCalled();
  });

  it("gets the browser model when no companion answers, with an estimate from the measured speed", async () => {
    let clock = 0;
    const seen: string[] = [];
    const web = browser(async (emit) => {
      for (const [loaded, at] of [[0, 0], [60e6, 2_000], [120e6, 4_000]] as const) {
        clock = at;
        emit(loaded, 547e6);
        seen.push(speechPrepMessage(getSpeechPrep()));
      }
    });
    await startSpeechModelPrep({ companion: companionAnswering(["down"]).deps, browser: web.deps, mayDownload: () => true, now: () => clock });
    expect(seen.at(-1)).toBe("Speech model: 120 of 547 MB, about 15 s left");
    expect(getSpeechPrep().phase).toBe("ready");
  });

  it("does not start twice, and says so plainly when the download fails", async () => {
    const web = browser(async () => {
      throw new Error("Failed to fetch");
    });
    const deps: SpeechPrepDeps = { companion: companionAnswering(["down"]).deps, browser: web.deps, mayDownload: () => true };
    await Promise.all([startSpeechModelPrep(deps), startSpeechModelPrep(deps)]);
    expect(web.preload).toHaveBeenCalledTimes(1);
    expect(getSpeechPrep().phase).toBe("failed");
    expect(speechPrepMessage(getSpeechPrep())).toMatch(/could not be downloaded\. Check your internet connection/);
  });

  it("leaves the browser download for later under test automation", async () => {
    const web = browser(async () => undefined);
    await startSpeechModelPrep({ companion: companionAnswering(["down"]).deps, browser: web.deps, allowBrowserDownload: () => false });
    expect(web.preload).not.toHaveBeenCalled();
    expect(getSpeechPrep().phase).toBe("skipped");
  });

  it("downloads nothing until the person says yes, then gets the model", async () => {
    localStorage.removeItem("cobble-speech-download-ok");
    const idle = { ...status(0), model: { ...status(0).model, downloading: false } };
    const companion = companionAnswering([idle, idle, status(547e6, true)]);
    const web = browser(async () => undefined);
    const deps: SpeechPrepDeps = { companion: companion.deps, browser: web.deps, sleep: async () => undefined };
    await startSpeechModelPrep(deps);
    expect(companion.calls).toEqual(["GET /speech"]);
    expect(getSpeechPrep().phase).toBe("ask");
    expect(speechPrepMessage(getSpeechPrep())).toBe("Speech model: not on this computer yet. Transcripts need it: 547 MB, downloaded once. Your audio stays here.");

    await agreeAndStartSpeechModelPrep(deps);
    expect(companion.calls).toContain("POST /speech/prepare");
    expect(getSpeechPrep().phase).toBe("ready");
    expect(localStorage.getItem("cobble-speech-download-ok")).toBe("1");
  });

  it("does not fetch the browser model without a yes either", async () => {
    localStorage.removeItem("cobble-speech-download-ok");
    const web = browser(async () => undefined);
    await startSpeechModelPrep({ companion: companionAnswering(["down"]).deps, browser: web.deps });
    expect(web.preload).not.toHaveBeenCalled();
    expect(getSpeechPrep()).toMatchObject({ phase: "ask", where: "browser" });
  });

  it("says the site has no speech models instead of fetching from nowhere", async () => {
    const web = browser(async () => undefined);
    await startSpeechModelPrep({ companion: companionAnswering(["down"]).deps, browser: web.deps, mayDownload: () => true, modelsSetUp: () => false });
    expect(web.preload).not.toHaveBeenCalled();
    expect(getSpeechPrep()).toMatchObject({ phase: "failed", where: "browser" });
    expect(speechPrepMessage(getSpeechPrep())).toBe("Speech models aren't set up on this site.");
  });
});
