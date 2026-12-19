import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * The person's profile, kept in this browser next to the style ("cobble-styles"): what to call them, what they make and
 * how often they post, plus where the first run is up to. The script chat reads it with read_profile.
 */

export type Making = "talking" | "build-in-public" | "tutorials" | "vlogs" | "other";
export const MAKING: readonly Making[] = ["talking", "build-in-public", "tutorials", "vlogs", "other"];
export const MAKING_LABEL: Record<Making, string> = {
  talking: "Talking to camera",
  "build-in-public": "Build in public",
  tutorials: "Tutorials",
  vlogs: "Vlogs",
  other: "Something else",
};

export type Cadence = "most-days" | "few-a-week" | "weekly" | "less-often";
export const CADENCES: readonly Cadence[] = ["most-days", "few-a-week", "weekly", "less-often"];
export const CADENCE_LABEL: Record<Cadence, string> = {
  "most-days": "Most days",
  "few-a-week": "A few times a week",
  weekly: "Weekly",
  "less-often": "Less often",
};

/** The first run's screens, in order. "style" only shows where learning a style from videos exists (it does). */
export type FirstRunStep = "welcome" | "about" | "connect" | "style";
export const FIRST_RUN_STEPS: readonly FirstRunStep[] = ["welcome", "about", "connect", "style"];

export interface ProfileState {
  name: string;
  makes: Making[];
  cadence: Cadence | null;
  firstRunDone: boolean;
  /** Where a reload resumes the first run. */
  firstRunStep: FirstRunStep;
  /** The person chose "Do this later" on Connect Claude Code. */
  connectSkipped: boolean;
  updatedAt: number;
  setName: (name: string) => void;
  toggleMaking: (making: Making) => void;
  setCadence: (cadence: Cadence | null) => void;
  setStep: (step: FirstRunStep) => void;
  skipConnect: () => void;
  finishFirstRun: () => void;
  /** Settings > Run setup again. Keeps the answers. */
  runAgain: () => void;
}

export const PROFILE_KEY = "cobble-profile";

export const useProfileStore = create<ProfileState>()(
  persist(
    (set) => ({
      name: "",
      makes: [],
      cadence: null,
      firstRunDone: false,
      firstRunStep: "welcome",
      connectSkipped: false,
      updatedAt: 0,
      setName: (name) => set({ name: name.slice(0, 60), updatedAt: Date.now() }),
      toggleMaking: (making) => set((state) => ({ makes: state.makes.includes(making) ? state.makes.filter((m) => m !== making) : [...state.makes, making], updatedAt: Date.now() })),
      setCadence: (cadence) => set({ cadence, updatedAt: Date.now() }),
      setStep: (step) => set({ firstRunStep: step }),
      skipConnect: () => set({ connectSkipped: true }),
      finishFirstRun: () => set({ firstRunDone: true, firstRunStep: "welcome" }),
      runAgain: () => set({ firstRunDone: false, firstRunStep: "welcome" }),
    }),
    {
      name: PROFILE_KEY,
      version: 1,
      partialize: (state) => ({ name: state.name, makes: state.makes, cadence: state.cadence, firstRunDone: state.firstRunDone, firstRunStep: state.firstRunStep, connectSkipped: state.connectSkipped, updatedAt: state.updatedAt }),
    },
  ),
);

/** The name to greet with: the first word of what they gave, or nothing. */
export function greetingName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** The profile in plain words, for read_profile. */
export function profileText(state: Pick<ProfileState, "name" | "makes" | "cadence">): string {
  const name = state.name.trim();
  if (!name && !state.makes.length && !state.cadence) {
    return "No profile is saved: the person skipped About you. Ask what the video is about as usual.";
  }
  return [
    name ? `They asked to be called ${name}.` : "They gave no name.",
    state.makes.length ? `They make: ${state.makes.map((m) => MAKING_LABEL[m]).join(", ")}.` : "They did not say what they make.",
    state.cadence ? `They post: ${CADENCE_LABEL[state.cadence].toLowerCase()}.` : "They did not say how often they post.",
    "Use this to pitch the script (its kind and how much time they have); never repeat it back to them.",
  ].join("\n");
}
