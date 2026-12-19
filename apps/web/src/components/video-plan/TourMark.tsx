/**
 * One coach mark of the sample shoot's tour: a short line at the bottom of the screen saying what to press, with
 * "Got it" and "Skip the tour". Shown only on the sample's own video, once per screen. Upstream's CoachMarks is tied
 * to its AI steps (watch, undo, export) and its own store, so this is a small separate card in the same place.
 */
import React, { useSyncExternalStore } from "react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { dismissMark, markDue, skipTour, subscribeTour, tourState, type TourMark as Mark } from "../../services/sample-tour";
import "../first-run/journey.css";

const snapshot = () => JSON.stringify(tourState());

export const TOUR_TEXT: Record<Mark, string> = {
  "new-video": "This is the sample's plan and its clips. Press Continue to match them.",
  plan: "Cobble matched each line to a clip. Pick one where it asks, then press Make the cut.",
  cut: "The cut is built from the plan. Open it in the editor when it's ready.",
  editor: "This is your cut. Check it against the plan, then Export.",
  done: "That's a whole video. Plan your next one, or go back Home.",
};

export const TourMark: React.FC<{ mark: Mark; projectId?: string }> = ({ mark, projectId }) => {
  const t = useT();
  const openId = useProjectStore((s) => s.project.id);
  const raw = useSyncExternalStore(subscribeTour, snapshot, snapshot);
  const id = projectId ?? openId;
  if (!markDue(mark, id, raw === "null" ? null : (JSON.parse(raw) as ReturnType<typeof tourState>))) return null;
  return (
    <div className="cb-tour" role="note" data-testid="tour-mark" data-mark={mark}>
      <p>{t(TOUR_TEXT[mark])}</p>
      <div className="cb-tour-actions">
        <button type="button" className="cb-btn" data-testid="tour-skip" onClick={skipTour}>{t("Skip the tour")}</button>
        <button type="button" className="cb-btn" data-primary data-testid="tour-ok" onClick={() => dismissMark(mark)}>{t("Got it")}</button>
      </div>
    </div>
  );
};
