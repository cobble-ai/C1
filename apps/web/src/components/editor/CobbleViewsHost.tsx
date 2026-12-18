import { useCallback, useEffect, useState } from "react";
import { useProjectStore } from "../../stores/project-store";
import { TrialReelsView } from "./TrialReelsView";
import { InspirationView } from "./InspirationView";

/** Trial reels and Inspiration, each opened from the menus (or an agent) with a window event. */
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
  if (open === "trial-reels") return <TrialReelsView onClose={close} />;
  if (open === "inspiration") return <InspirationView onClose={close} />;
  return null;
}
