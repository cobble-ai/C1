/** Under a reply (prompt 27): the first second of a clip Claude wrote itself, playing, before it is on the timeline. */
import { useEffect, useState } from "react";
import { useT } from "@openreel/i18n/react";
import { cssVar } from "../../brand/css-var";
import { frameOf } from "../../agent-bridge/made-clips";
import { useMadePreviews, type MadePreview } from "../../agent-bridge/made-previews";
import { toast } from "../../stores/notification-store";
import { useProjectStore } from "../../stores/project-store";
import { SmallFrame, stillPreferred, useSmallFrames } from "./SmallMade";

/** The second plays, holds for a moment, and starts again. */
function Second({ preview }: { preview: MadePreview }) {
  const t = useT();
  const project = useProjectStore((state) => state.project);
  const frame = frameOf(project);
  const seconds = Math.min(1, preview.overlay.duration);
  const frames = useSmallFrames(preview.overlay, frame, seconds + 0.01);
  const [at, setAt] = useState(seconds);
  useEffect(() => {
    if (!frames?.length || stillPreferred()) return;
    const started = performance.now();
    const timer = window.setInterval(() => setAt(Math.min(seconds, ((performance.now() - started) / 1000) % (seconds + 0.6))), 80);
    return () => window.clearInterval(timer);
  }, [frames, seconds]);
  return <SmallFrame frames={frames ?? []} at={at} frame={frame} ground={cssVar("--surface-2", "dimgray")} label={t("The first second of {name}", { name: preview.overlay.made?.name ?? "" })} />;
}

export function MadePreviewCards({ runId }: { runId: string }) {
  const t = useT();
  const projectId = useProjectStore((state) => state.project.id);
  const all = useMadePreviews((state) => state.previews);
  const [busy, setBusy] = useState(false);
  const mine = all.filter((item) => item.runId === runId && item.projectId === projectId);
  // Only the newest try plays; an older one Claude replaced is not a choice any more.
  const newest = mine.at(-1);
  const rows = mine.filter((item) => item === newest || item.state === "added");
  const add = async (id: string) => {
    setBusy(true);
    const { addPreview } = await import("../../agent-bridge/made-tools");
    const done = await addPreview(id);
    setBusy(false);
    if (done.isError) toast.error(t("It was not added."), done.text.replace(/^Not done\.\s*/, ""));
  };
  return (
    <>
      {rows.map((preview) => (
        <figure key={preview.id} className="cb-made-card" data-testid="made-preview-card" data-state={preview.state}>
          {preview.state === "left-out" ? null : <Second preview={preview} />}
          <figcaption>
            <strong>{preview.overlay.made?.name}</strong>
            <span>{preview.state === "added" ? t("On the timeline. Click it there to edit it.") : preview.state === "left-out" ? t("Left out.") : t("The first second. Not on the timeline yet.")}</span>
            {preview.state === "shown" ? (
              <span className="cb-made-acts">
                <button type="button" className="cb-btn" disabled={busy} onClick={() => void add(preview.id)}>{t("Add it")}</button>
                <button type="button" className="cb-btn" data-quiet disabled={busy} onClick={() => useMadePreviews.getState().mark(preview.id, "left-out")}>{t("Leave it out")}</button>
              </span>
            ) : null}
          </figcaption>
        </figure>
      ))}
    </>
  );
}
