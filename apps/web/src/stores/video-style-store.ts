/**
 * The style for each video (prompt 20, part 5). The style pill on Plan picks one of the saved styles, or "No style"
 * (Claude decides from the format), for this video only. The last pick is remembered for new videos. The pick is
 * mirrored into the style store's active style while the video is open, so everything that already reads
 * `activeStyle()` (script rules, the first cut) uses this video's style without knowing about videos.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useStyleStore, type NamedStyle } from "./style-store";

/** A style id, or "none" for No style. */
export type VideoStyle = string;
export const NO_STYLE = "none";

interface VideoStyleState {
  byVideo: Record<string, VideoStyle>;
  /** The last pick, for new videos. Null: never picked; the style store's active style stands. */
  last: VideoStyle | null;
  /** A change the agent hasn't been told about yet, per video. */
  untold: Record<string, true>;
  pick: (videoId: string, style: VideoStyle) => void;
  told: (videoId: string) => void;
}

export const useVideoStyle = create<VideoStyleState>()(
  persist(
    (set) => ({
      byVideo: {},
      last: null,
      untold: {},
      pick: (videoId, style) => {
        set((state) => ({ byVideo: { ...state.byVideo, [videoId]: style }, last: style, untold: { ...state.untold, [videoId]: true } }));
        useStyleStore.getState().setActive(style === NO_STYLE ? null : style);
      },
      told: (videoId) => set((state) => {
        if (!state.untold[videoId]) return {};
        const untold = { ...state.untold };
        delete untold[videoId];
        return { untold };
      }),
    }),
    { name: "cobble-video-style", version: 1, partialize: (state) => ({ byVideo: state.byVideo, last: state.last, untold: state.untold }) },
  ),
);

/** This video's style id: its own pick, else the last pick, else the style store's active style; "none" for No style. */
export function videoStyleId(videoId: string, state = useVideoStyle.getState()): VideoStyle {
  const styles = useStyleStore.getState().styles;
  const known = (id: string | null | undefined): id is string => !!id && (id === NO_STYLE || styles.some((style) => style.id === id));
  const own = state.byVideo[videoId];
  if (known(own)) return own;
  if (known(state.last)) return state.last;
  return useStyleStore.getState().activeId ?? NO_STYLE;
}

export function videoStyle(videoId: string): NamedStyle | null {
  const id = videoStyleId(videoId);
  return id === NO_STYLE ? null : useStyleStore.getState().styles.find((style) => style.id === id) ?? null;
}

/** On opening a video's Plan: make the style store's active style this video's style. */
export function syncVideoStyle(videoId: string): void {
  const id = videoStyleId(videoId);
  const active = id === NO_STYLE ? null : id;
  if (useStyleStore.getState().activeId !== active) useStyleStore.getState().setActive(active);
}

/**
 * For the agent: one line when the style changed since it was last told, else null. The caller marks it told once
 * the message is sent.
 */
export function styleChangeContext(videoId: string): string | null {
  if (!useVideoStyle.getState().untold[videoId]) return null;
  const style = videoStyle(videoId);
  return style
    ? `The person changed the style for this video to “${style.name}”. Use it from now on (read_style shows it); don't restyle what they already approved without asking.`
    : "The person set this video to No style: decide captions, pace and look from the chosen format, not from a saved style.";
}

/** For tests. */
export function resetVideoStyle(): void {
  useVideoStyle.setState({ byVideo: {}, last: null, untold: {} });
}
