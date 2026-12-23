/** What "See it as a video" shows that is not part of the plan: Read it out being open (Claude can open it). */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useProjectStore } from "../stores/project-store";

interface PreviewUi {
  reading: boolean;
  setReading: (reading: boolean) => void;
}

export const usePreviewUi = create<PreviewUi>()((set) => ({ reading: false, setReading: (reading) => set({ reading }) }));


export const PREVIEW_OFFER_QUESTION = "Want to see it as a video before you film?";

export const usePreviewOffers = create<{ offered: string[]; mark: (projectId: string) => void }>()(
  persist(
    (set) => ({ offered: [], mark: (projectId) => set((s) => ({ offered: [...s.offered.filter((id) => id !== projectId), projectId].slice(-200) })) }),
    { name: "cobble-preview-offers", version: 1 },
  ),
);

/**
 * The once-only offer after shots (prompt 23), for the chat's context. Not when the video was already seen as a
 * video. The storyboard offer (prompt 22) waits for the next turn.
 */
export function previewOfferContext(projectId: string, stage: string | undefined): string {
  if (stage !== "shots" || useProjectStore.getState().project.videoPlan?.preview || usePreviewOffers.getState().offered.includes(projectId)) return "";
  usePreviewOffers.getState().mark(projectId);
  return `The shots are planned. Once your reply is done, offer this once with script_offer_choices: question "${PREVIEW_OFFER_QUESTION}", options Yes, show me and Not now. On Yes, call timeline_preview.`;
}
