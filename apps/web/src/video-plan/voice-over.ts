/**
 * Prompt 23's one exception: the radio edit becomes the video's sound only when the person chose "Use this as
 * voice-over" and every line has its audio (radioIsVoiceOver). Then, after the cut is built, the read-through goes
 * on its own audio track ("Voice-over (read-through)"), each line at its card's start. Otherwise it never reaches
 * the media library, the timeline or an export.
 */
import { radioIsVoiceOver } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { planAction } from "./plan-commands";
import { currentPlaceholderTimeline, radioAudio } from "./preview";

export const VOICE_OVER_NAME = "Voice-over (read-through)";
const RATE = 48_000;

/** 16-bit mono PCM WAV. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  return new Blob([wavBytes(samples, rate)], { type: "audio/wav" });
}

export function wavBytes(samples: Float32Array, rate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVE"); text(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return buffer;
}

/** After a full build: put the read-through on its own track when the person chose it. True when placed. */
export async function placeVoiceOver(): Promise<boolean> {
  const store = useProjectStore.getState();
  const state = store.project.videoPlan;
  if (!radioIsVoiceOver(state, state?.plan)) return false;
  const timeline = currentPlaceholderTimeline();
  const mix = new OfflineAudioContext(1, Math.max(1, Math.ceil(timeline.seconds * RATE)), RATE);
  for (const card of timeline.cards) {
    if (card.timing !== "spoken") continue;
    const blob = await radioAudio(card.lineId);
    if (!blob) return false;
    const buffer = await mix.decodeAudioData(await blob.arrayBuffer());
    const source = mix.createBufferSource();
    source.buffer = buffer;
    source.connect(mix.destination);
    source.start(card.start);
  }
  const rendered = await mix.startRendering();
  const file = new File([encodeWav(rendered.getChannelData(0), RATE)], `${VOICE_OVER_NAME}.wav`, { type: "audio/wav" });
  // An earlier read-through track goes first, so building again never doubles the voice.
  for (const track of useProjectStore.getState().project.timeline.tracks.filter((t) => t.name === VOICE_OVER_NAME)) {
    await useProjectStore.getState().executeAction(planAction("track/remove", { trackId: track.id }));
  }
  const imported = await useProjectStore.getState().importMedia(file);
  if (!imported.success || !imported.actionId) return false;
  const trackId = `track-vo-${Date.now().toString(36)}`;
  const added = await useProjectStore.getState().executeAction(planAction("track/add", { trackType: "audio", trackId, name: VOICE_OVER_NAME }));
  if (!added.success) return false;
  const clip = await useProjectStore.getState().executeAction(planAction("clip/add", { trackId, mediaId: imported.actionId, startTime: 0, duration: rendered.duration }));
  return clip.success;
}
