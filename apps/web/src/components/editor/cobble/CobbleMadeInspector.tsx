/** The Edit panel for a made clip (prompt 27): every setting the clip names, as plain fields, with the frame it makes. */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Clock, Hash, Shapes, SlidersHorizontal, Trash2 } from "lucide-react";
import { MADE_FONTS, MADE_LOOK_FIELDS, type CodeOverlay, type MadeField, type OverlayParam } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { settledAt } from "../../../agent-bridge/made-clips";
import { useProjectStore } from "../../../stores/project-store";
import { useUIStore } from "../../../stores/ui-store";
import { runControl } from "./edit";
import { clock, Group, NumberField, PanelHeader, PanelState, Row, SliderField } from "./ui";

const EDIT = "edit_made_clip";
const LOOK = new Set(MADE_LOOK_FIELDS.map((field) => field.key));
const REGION = ["x", "y", "w", "h"] as const;
type Region = Record<(typeof REGION)[number], number>;

/** One change, checked and undone the same way as when Claude makes it. */
const change = (id: string, args: Record<string, unknown>, failure: string) => runControl(EDIT, { id, byHand: true, ...args }, failure);

function Field({ clip, field, value }: { clip: CodeOverlay; field: MadeField; value: OverlayParam | undefined }) {
  const t = useT();
  const label = t(field.label);
  const shown = Array.isArray(value) ? value.join("\n") : String(value ?? "");
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const set = async (next: OverlayParam) => {
    const done = await change(clip.id, { settings: { [field.key]: next } }, t("Could not change {field}.", { field: label.toLowerCase() }));
    if (!done.ok) setDraft(shown);
  };
  const leave = () => { if (draft !== shown) void set(draft); };
  if (field.type === "number") {
    const number = typeof value === "number" ? value : Number(value ?? 0);
    if (field.min === 0 && field.max === 1) return <SliderField label={label} value={number} min={0} max={1} step={field.step ?? 0.01} format={(n) => `${Math.round(n * 100)}%`} onCommit={(next) => void set(next)} />;
    return <NumberField label={label} value={number} min={field.min} max={field.max} step={field.step ?? 1} decimals={4} onCommit={(next) => void set(next)} />;
  }
  if (field.type === "switch") return <button type="button" className="cb-btn" role="switch" aria-checked={value === true} aria-label={label} onClick={() => void set(value !== true)}>{value === true ? t("On") : t("Off")}</button>;
  if (field.type === "choice" || field.type === "font") {
    const options = field.type === "font" ? MADE_FONTS : field.options ?? [];
    return (
      <select className="cb-input" aria-label={label} value={shown} onChange={(event) => void set(event.target.value)}>
        {options.map((option) => <option key={option} value={option}>{field.type === "font" ? option : t(option.charAt(0).toUpperCase() + option.slice(1))}</option>)}
      </select>
    );
  }
  if (field.type === "color") return <input className="cb-input" type="color" aria-label={label} value={/^#[\da-f]{6}$/i.test(draft) ? draft : "#ffffff"} onChange={(event) => setDraft(event.target.value.toUpperCase())} onBlur={leave} />;
  if (field.type === "lines") return <textarea className="cb-input" rows={4} aria-label={label} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={leave} />;
  return <input className="cb-input" type="text" aria-label={label} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={leave} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const tidy = (region: Region): Region => Object.fromEntries(REGION.map((key) => [key, Math.round(region[key] * 1000) / 1000])) as Region;

/** The part of the picture a clip follows: drag it to move it, drag its corner to size it, or use the arrow keys. */
function RegionBox({ region, onChange }: { region: Region; onChange: (next: Region) => void }) {
  const t = useT();
  const [live, setLive] = useState(region);
  const from = useRef<{ x: number; y: number; region: Region; size: boolean } | null>(null);
  useEffect(() => setLive(region), [region.x, region.y, region.w, region.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const moved = (dx: number, dy: number, start: Region, size: boolean): Region => size
    ? { ...start, w: clamp(start.w + dx, 0.04, 1 - start.x), h: clamp(start.h + dy, 0.04, 1 - start.y) }
    : { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) };
  const grab = (event: ReactPointerEvent<HTMLElement>, size: boolean) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    from.current = { x: event.clientX, y: event.clientY, region: live, size };
  };
  const drag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!from.current) return;
    const frame = event.currentTarget.closest("[data-made-frame]")!.getBoundingClientRect();
    setLive(moved((event.clientX - from.current.x) / frame.width, (event.clientY - from.current.y) / frame.height, from.current.region, from.current.size));
  };
  const drop = () => { if (from.current && JSON.stringify(from.current.region) !== JSON.stringify(live)) onChange(tidy(live)); from.current = null; };
  return (
    <div
      className="cb-made-region" data-testid="made-region" role="group" tabIndex={0}
      aria-label={t("The part it follows. Drag to move it, or use the arrow keys.")}
      style={{ left: `${live.x * 100}%`, top: `${live.y * 100}%`, width: `${live.w * 100}%`, height: `${live.h * 100}%` }}
      onPointerDown={(event) => grab(event, false)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}
      onKeyDown={(event) => {
        const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        onChange(tidy(moved(step[0], step[1], live, event.shiftKey)));
      }}
    >
      <span data-testid="made-region-corner" onPointerDown={(event) => grab(event, true)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} />
    </div>
  );
}

export function CobbleMadeInspector({ clip }: { clip: CodeOverlay }) {
  const t = useT();
  const settings = useProjectStore((state) => state.project.settings);
  const [seek, setSeek] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [problem, setProblem] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const made = clip.made!;
  const params = clip.params ?? {};
  const at = clamp(seek ?? settledAt(clip.duration), 0, Math.max(0, clip.duration - 0.02));
  const key = JSON.stringify([clip.params, clip.code, clip.start, clip.duration, at]);

  useEffect(() => {
    let live = true;
    setState("loading");
    const timer = window.setTimeout(async () => {
      const { captureFrames } = await import("../../../agent-bridge/session");
      const { frames, error } = await captureFrames([clip.start + at], undefined, 480, true);
      if (!live) return;
      const target = canvas.current;
      if (error || !frames[0] || !target) {
        setProblem(error ?? t("The preview could not be drawn. Move the moment a little, or undo the last change."));
        setState("error");
        return;
      }
      target.width = frames[0].canvas.width;
      target.height = frames[0].canvas.height;
      target.getContext("2d")!.drawImage(frames[0].canvas, 0, 0);
      setState("ready");
    }, 160);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id, key]);

  const own = made.fields.filter((field) => !LOOK.has(field.key) && !(REGION as readonly string[]).includes(field.key));
  const look = made.fields.filter((field) => LOOK.has(field.key));
  const inRegion = params.place === "region";
  const region = Object.fromEntries(REGION.map((name) => [name, Number(params[name] ?? { x: 0.15, y: 0.4, w: 0.7, h: 0.2 }[name])])) as Region;
  const wide = settings.width >= settings.height;
  return (
    <div className="cb-panel cb-made h-full" data-testid="made-inspector">
      <PanelHeader
        title={made.by === "template" ? t(made.name) : made.name}
        subtitle={t("Made clip · {start} to {end}", { start: clock(clip.start), end: clock(clip.start + clip.duration) })}
        actions={[
          <button key="delete" type="button" className="cb-icon-btn" data-quiet aria-label={t("Remove this made clip")} title={t("Remove this made clip")} onClick={async () => { const done = await change(clip.id, { remove: true }, t("Could not remove it.")); if (done.ok) useUIStore.getState().clearSelection(); }}><Trash2 aria-hidden /></button>,
        ]}
      />
      <div className="cb-panel-body">
        <Group title={t("Preview")} icon={Shapes} testId="made-preview">
          <div data-made-frame className="cb-made-frame" style={{ aspectRatio: `${settings.width} / ${settings.height}`, width: wide ? "100%" : "min(100%, 188px)" }}>
            <canvas ref={canvas} aria-label={t("The frame with this clip on it")} />
            {inRegion ? <RegionBox region={region} onChange={(next) => void change(clip.id, { settings: next }, t("Could not move it."))} /> : null}
            {state === "error" ? <div className="cb-made-over"><PanelState kind="error" title={t("It does not draw")} text={problem} /></div> : null}
          </div>
          {inRegion ? <p className="cb-hint">{t("Drag the box over the part it should follow.")}</p> : null}
          <Row label={t("Moment")}><SliderField label={t("Preview moment")} value={at} min={0} max={clip.duration} step={0.05} format={(value) => `${value.toFixed(1)} s`} onCommit={setSeek} /></Row>
        </Group>
        <Group title={t("What it says")} icon={SlidersHorizontal} testId="made-settings">
          {own.map((field) => <Row key={field.key} label={t(field.label)}><Field clip={clip} field={field} value={params[field.key]} /></Row>)}
          {made.numbersFrom ? <p className="cb-hint cb-made-from" data-testid="made-numbers-from"><Hash aria-hidden /> {t("Numbers: {source}", { source: t(made.numbersFrom) })}</p> : null}
        </Group>
        <Group title={t("How it looks")} icon={Shapes} testId="made-look">
          {look.map((field) => <Row key={field.key} label={t(field.label)}><Field clip={clip} field={field} value={params[field.key]} /></Row>)}
        </Group>
        <Group title={t("Timing")} icon={Clock} testId="made-timing">
          <Row label={t("Starts at")}><NumberField label={t("Made clip start, seconds")} value={clip.start} min={0} step={0.1} suffix="s" onCommit={(start) => void change(clip.id, { start }, t("Could not move it."))} /></Row>
          <Row label={t("Lasts")}><NumberField label={t("Made clip length, seconds")} value={clip.duration} min={0.1} step={0.1} suffix="s" onCommit={(duration) => void change(clip.id, { duration }, t("Could not change the length."))} /></Row>
        </Group>
      </div>
    </div>
  );
}
