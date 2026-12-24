/** The last review as the Review view shows it: to print, or to send to someone who helps with the edit. */
import { momentText, REVIEW_LENSES } from "@openreel/core";
import { translateNow } from "@openreel/i18n/translate";
import type { CanvasReview } from "../video-plan/canvas/canvas-types";
import { findingText, lensName } from "../components/video-plan/check/finding-words";
import { useProjectStore } from "../stores/project-store";
import { recheckPlan } from "../video-plan/plan-check-store";
import { openReview, placedNow, planFindings } from "./review-store";

export function reviewForPage(): CanvasReview | undefined {
  const state = openReview();
  if (!REVIEW_LENSES.some((lens) => state.lenses[lens].status === "done")) return undefined;
  recheckPlan();
  return {
    ...(state.watch?.meant ? { meant: state.watch.meant } : {}),
    ...(state.watch ? { about: state.watch.watch.about } : {}),
    lenses: REVIEW_LENSES.map((lens) => ({
      id: lens,
      name: lensName(translateNow, lens),
      // The plan is checked as the page is made, so it has always run when there is one.
      ran: lens === "plan" ? !!useProjectStore.getState().project.videoPlan : state.lenses[lens].status === "done",
      findings: (lens === "plan" ? planFindings() : state.lenses[lens].findings).map((finding) => {
        const now = placedNow(finding, state) ?? finding;
        return {
          at: now.at, atText: momentText(now.at), text: findingText(translateNow, finding), ...(finding.detail ? { detail: finding.detail } : {}),
          state: state.fixed[finding.id]?.kind === "changed" ? "fixed" as const : finding.id in state.ignored ? "ignored" as const : "open" as const,
        };
      }),
    })),
  };
}
