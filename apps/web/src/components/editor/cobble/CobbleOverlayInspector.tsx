import { useEffect, useMemo, useRef, useState } from "react";
import { cssVar } from "../../../brand/css-var";
import { Clock, Sparkles, SlidersHorizontal, Trash2 } from "lucide-react";
import { overlayTemplates, type CodeOverlay, type OverlayParam } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { useT } from "@openreel/i18n/react";
import { useUIStore } from "../../../stores/ui-store";
import { renderInSandbox } from "../../../agent-bridge/overlay-sandbox";
import { CobbleMadeInspector } from "./CobbleMadeInspector";
import { CONTROL_TOOLS, runControl } from "./edit";
import { Group, NumberField, PanelHeader, PanelState, Row, SliderField, clock } from "./ui";

const PREVIEW = { width: 480, height: 270 };

/** "counting-number" -> "Counting number". */
export const overlayName = (overlay: Pick<CodeOverlay, "template" | "made">): string => {
  if (overlay.made) return overlay.made.name;
  const raw = overlay.template ?? "Custom motion";
  return raw.charAt(0).toUpperCase() + raw.slice(1).replace(/-/g, " ");
};

const labelOf = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/([A-Z])/g, " $1").toLowerCase();

function ParamField({ overlay, name, value }: { overlay: CodeOverlay; name: string; value: OverlayParam }) {
  const t = useT();
  const set = (next: OverlayParam) => void runControl(CONTROL_TOOLS.overlay, { id: overlay.id, params: { [name]: next } }, `Could not change ${labelOf(name)}.`);
  const [draft, setDraft] = useState(Array.isArray(value) ? value.join("\n") : String(value));
  useEffect(() => setDraft(Array.isArray(value) ? value.join("\n") : String(value)), [value]);
  if (typeof value === "number") {
    const unit = name === "y";
    return unit
      ? <SliderField label={labelOf(name)} value={value} min={0} max={1} step={0.01} format={(n) => `${Math.round(n * 100)}%`} onCommit={set} />
      : <NumberField label={labelOf(name)} value={value} step={name === "duration" ? 0.1 : 1} decimals={2} onCommit={set} />;
  }
  if (typeof value === "boolean") {
    return <button type="button" className="cb-btn" role="switch" aria-checked={value} aria-label={labelOf(name)} onClick={() => set(!value)}>{value ? t("On") : t("Off")}</button>;
  }
  if (Array.isArray(value)) {
    return <textarea className="cb-input" rows={3} aria-label={labelOf(name)} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => { const lines = draft.split("\n").map((line) => line.trim()).filter(Boolean); if (lines.join("\n") !== value.join("\n")) set(lines); }} />;
  }
  if (name === "color") {
    return <input className="cb-input" type="color" aria-label={labelOf(name)} value={/^#[\da-f]{6}$/i.test(draft) ? draft : "#ffffff"} onChange={(event) => setDraft(event.target.value)} onBlur={() => draft !== value && set(draft)} />;
  }
  return <input className="cb-input" type="text" aria-label={labelOf(name)} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => draft !== value && set(draft)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}

/** One motion overlay: its parameters, when it plays, and a picture of it that updates as they change. */
export function CobbleOverlayInspector(props: { overlayId: string; onMore?: () => void }) {
  const overlay = useProjectStore((state) => state.project.codeOverlays?.find((item) => item.id === props.overlayId));
  return overlay?.made ? <CobbleMadeInspector key={overlay.id} clip={overlay} /> : <MotionInspector {...props} />;
}

function MotionInspector({ overlayId, onMore }: { overlayId: string; onMore?: () => void }) {
  const t = useT();
  const overlay = useProjectStore((state) => state.project.codeOverlays?.find((item) => item.id === overlayId));
  const [seek, setSeek] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const paramsKey = JSON.stringify(overlay?.params ?? {});
  const defaults = overlay?.template ? overlayTemplates[overlay.template]?.params ?? {} : {};
  const fields = useMemo(() => Object.entries({ ...defaults, ...(overlay?.params ?? {}) }), [defaults, overlay?.params]);
  const at = overlay ? Math.min(overlay.duration, Math.max(0, seek ?? overlay.duration * 0.7)) : 0;

  useEffect(() => {
    if (!overlay) return;
    let live = true;
    setState("loading");
    const timer = window.setTimeout(async () => {
      const [frame] = await renderInSandbox({ code: overlay.code, params: overlay.params ?? {}, size: PREVIEW, times: [at], seed: `${overlay.id}|${overlay.code}` });
      if (!live) return;
      const target = canvas.current;
      if (!frame || "error" in frame || !target) {
        setProblem(frame && "error" in frame ? frame.error : "The preview could not be drawn.");
        setState("error");
        return;
      }
      const context = target.getContext("2d")!;
      context.fillStyle = cssVar("--surface-2", "dimgray");
      context.fillRect(0, 0, target.width, target.height);
      context.drawImage(frame.bitmap, 0, 0, target.width, target.height);
      frame.bitmap.close();
      setState("ready");
    }, 160);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay?.id, overlay?.code, paramsKey, at]);

  if (!overlay) return <PanelState kind="empty" icon={Sparkles} title={t("That motion graphic is gone")} text={t("Click one on the Motion track to edit it.")} />;

  return (
    <div className="cb-panel h-full" data-testid="cobble-overlay-inspector">
      <PanelHeader
        title={overlayName(overlay)}
        subtitle={t("Motion graphic · {start} to {end}", { start: clock(overlay.start), end: clock(overlay.start + overlay.duration) })}
        actions={[
          <button key="delete" type="button" className="cb-icon-btn" data-quiet aria-label={t("Remove this motion graphic")} title={t("Remove this motion graphic")} onClick={async () => { const done = await runControl(CONTROL_TOOLS.removeOverlay, { id: overlay.id }, "Could not remove it."); if (done.ok) useUIStore.getState().clearSelection(); }}><Trash2 aria-hidden /></button>,
          onMore ? <button key="more" type="button" className="cb-icon-btn" data-quiet aria-label={t("More controls")} title={t("More controls")} onClick={onMore}><SlidersHorizontal aria-hidden /></button> : undefined,
        ]}
      />
      <div className="cb-panel-body">
        <Group title={t("Preview")} icon={Sparkles} testId="inspector-overlay-preview">
          <div className="relative mx-auto overflow-hidden rounded-control border border-border bg-bg-2" style={{ aspectRatio: "16 / 9", width: "min(100%, 228px)" }}>
            <canvas ref={canvas} width={PREVIEW.width} height={PREVIEW.height} className="h-full w-full" aria-label={t("Preview of the motion graphic")} />
            {state !== "ready" ? (
              <div className="absolute inset-0 flex items-center justify-center bg-bg-2/80">
                <PanelState kind={state === "error" ? "error" : "loading"} title={state === "error" ? t("It does not draw") : t("Drawing preview")} text={state === "error" ? problem : undefined} />
              </div>
            ) : null}
          </div>
          <Row label={t("Moment")}>
            <SliderField label={t("Preview moment")} value={at} min={0} max={overlay.duration} step={0.05} format={(value) => `${value.toFixed(1)} s`} onCommit={setSeek} />
          </Row>
        </Group>

        <Group title={t("Settings")} icon={SlidersHorizontal} testId="inspector-overlay-params">
          {fields.length ? fields.map(([name, value]) => (
            <Row key={name} label={labelOf(name)}><ParamField overlay={overlay} name={name} value={value} /></Row>
          )) : <p className="cb-hint">{t("This one has no settings. Change its timing below.")}</p>}
        </Group>

        <Group title={t("Timing")} icon={Clock} testId="inspector-overlay-timing">
          <Row label={t("Starts at")}><NumberField label={t("Motion graphic start, seconds")} value={overlay.start} min={0} step={0.1} suffix="s" onCommit={(start) => void runControl(CONTROL_TOOLS.overlay, { id: overlay.id, start }, "Could not move it.")} /></Row>
          <Row label={t("Lasts")}><NumberField label={t("Motion graphic duration, seconds")} value={overlay.duration} min={0.1} step={0.1} suffix="s" onCommit={(duration) => void runControl(CONTROL_TOOLS.overlay, { id: overlay.id, duration }, "Could not change the length.")} /></Row>
        </Group>
      </div>
    </div>
  );
}
