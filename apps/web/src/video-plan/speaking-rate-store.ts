/**
 * How fast this person speaks, measured from their transcripts. A transcript's words and speaking time
 * are remembered per recording (by its content hash), so the rate keeps using clips from earlier projects.
 * Nothing here is sent anywhere.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { rateSample, speakingRate, type RateSample, type SpeakingRate } from "@openreel/core";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";

interface RateState {
  samples: Record<string, RateSample>;
  record: (key: string, sample: RateSample) => void;
}

const LIMIT = 200;

export const useSpeakingRates = create<RateState>()(
  persist(
    (set) => ({
      samples: {},
      record: (key, sample) =>
        set((state) => {
          const known = state.samples[key];
          if (known && known.words === sample.words && Math.abs(known.seconds - sample.seconds) < 1e-6) return state;
          const next = { ...state.samples, [key]: sample };
          const keys = Object.keys(next);
          if (keys.length > LIMIT) for (const old of keys.slice(0, keys.length - LIMIT)) delete next[old];
          return { samples: next };
        }),
    }),
    { name: "cobble-speaking-rate", version: 1 },
  ),
);

/** Remember what every ready transcript in the open project says about speaking speed. */
export function recordSpeakingRates(): void {
  const entries = getSourceTranscriptStore().getState().entries;
  for (const [mediaId, entry] of Object.entries(entries)) {
    const words = entry.transcript?.words;
    if (entry.status !== "ready" || !words?.length) continue;
    useSpeakingRates.getState().record(entry.mediaHash ?? `media:${mediaId}`, rateSample(words));
  }
}

let installed = false;
/** Record now and whenever a transcript finishes. Safe to call more than once. */
export function installSpeakingRateRecorder(): void {
  if (installed) return;
  installed = true;
  recordSpeakingRates();
  getSourceTranscriptStore().subscribe(() => recordSpeakingRates());
}

export function currentSpeakingRate(): SpeakingRate {
  return speakingRate(Object.values(useSpeakingRates.getState().samples));
}

export function useSpeakingRate(): SpeakingRate {
  const samples = useSpeakingRates((s) => s.samples);
  return speakingRate(Object.values(samples));
}
