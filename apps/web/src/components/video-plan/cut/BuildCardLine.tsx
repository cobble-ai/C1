/** The project card's line on Home while its cut is being made from the plan (the build goes on off this screen). */
import React from "react";
import { useT } from "@openreel/i18n/react";
import { useCutBuild } from "../../../video-plan/plan-build-apply";
import { cardLine } from "./cut-words";

export const BuildCardLine: React.FC<{ projectId: string }> = ({ projectId }) => {
  const t = useT();
  const progress = useCutBuild((s) => s.builds[projectId]);
  if (!progress) return null;
  return (
    <div className="cb-home-sub" data-testid="project-build" role="status">
      <span>{cardLine(t, progress)}</span>
    </div>
  );
};
