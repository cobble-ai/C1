import { useCallback, useEffect, useState } from "react";
import { useProjectStore } from "../../stores/project-store";
import { TrialReelsView } from "./TrialReelsView";
import { InspirationView } from "./InspirationView";
import { BesideLastHost } from "../video-plan/check/BesideLast";
import { CheckTheCutHost } from "../video-plan/check/CheckTheCut";

/** Trial reels and Inspiration, each opened from the menus (or an agent) with a window event; and Check the cut. */
export function CobbleViewsHost() {
  const [open, setOpen] = useState<"trial-reels" | "inspiration" | null>(null);
  const projectId = useProjectStore((state) => state.project.id);
  useEffect(() => setOpen(null), [projectId]);
  useEffect(() => {
    const trial = () => setOpen("trial-reels");
    const inspiration = () => setOpen("inspiration");
    window.addEventListener("cobble:trial-reels", trial);
    window.addEventListener("cobble:inspiration", inspiration);
    return () => {
      window.removeEventListener("cobble:trial-reels", trial);
      window.removeEventListener("cobble:inspiration", inspiration);
    };
  }, []);
  const close = useCallback(() => setOpen(null), []);
  return (
    <>
      {open === "trial-reels" && <TrialReelsView onClose={close} />}
      {open === "inspiration" && <InspirationView onClose={close} />}
      <CheckTheCutHost />
      <BesideLastHost />
    </>
  );
}
