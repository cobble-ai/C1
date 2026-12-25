/** The path bar in the editor: Cut, or Check the cut while the plan check is open, or Export while its dialog is. */
import React from "react";
import { useUIStore } from "../../stores/ui-store";
import { usePlanCheckPanelOpen } from "../../video-plan/plan-check-actions";
import { PathBar } from "./PathBar";
import { TourMark } from "./TourMark";

export const EditorPathBar: React.FC = () => {
  const exporting = useUIStore((s) => s.activeModal === "export");
  const checking = usePlanCheckPanelOpen();
  return (
    <>
      <PathBar current={exporting ? "export" : checking ? "check-cut" : "cut"} help={false} />
      {!exporting && <TourMark mark="editor" />}
    </>
  );
};
