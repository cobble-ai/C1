import { useMemo } from "react";
import { Columns2, Film, Gauge, RotateCcw, Scissors, SlidersHorizontal, Volume2 } from "lucide-react";
import { useProjectStore } from "../../../stores/project-store";
import { useT } from "@openreel/i18n/react";
import { halfOf, type HalfView } from "@openreel/core";
import { CONTROL_TOOLS, runControl } from "./edit";
import { Group, NumberField, PanelHeader, PanelState, Row, Segmented, SliderField, clock } from "./ui";

const HALF_NAMES = { top: "The top half", bottom: "The bottom half", left: "The left half", right: "The right half" } as const;

/** A clip in one half of a split (prompt 27): move and zoom what shows there; turn or swap the two halves. */
function InItsHalf({ clipId, half }: { clipId: string; half: NonNullable<ReturnType<typeof halfOf>> }) {
  const t = useT();
  const change = (args: Record<string, unknown>) => void runControl("apply_layout", { clipId, ...args }, t("Could not change the split."));
  const view = (patch: Partial<HalfView>) => change({ view: patch });
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const stacked = half.half === "top" || half.half === "bottom";
  return (
    <Group title={t("Side by side")} icon={Columns2} testId="inspector-half" hint={t(HALF_NAMES[half.half])}>
      <Row label={t("Zoom")}><SliderField label={t("Zoom in its half")} value={half.view.zoom} min={1} max={4} step={0.05} format={(value) => `${value.toFixed(2)}×`} onCommit={(zoom) => view({ zoom })} /></Row>
      <Row label={t("Across")}><SliderField label={t("Move across in its half")} value={half.view.x} min={0} max={1} step={0.01} format={percent} onCommit={(x) => view({ x })} /></Row>
      <Row label={t("Up and down")}><SliderField label={t("Move up and down in its half")} value={half.view.y} min={0} max={1} step={0.01} format={percent} onCommit={(y) => view({ y })} /></Row>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="cb-btn" onClick={() => change({ swap: true })}>{t("Swap the halves")}</button>
        <button type="button" className="cb-btn" onClick={() => change({ direction: stacked ? "side-by-side" : "top-bottom" })}>{stacked ? t("Put them side by side") : t("Put them top and bottom")}</button>
      </div>
    </Group>
  );
}

const SPEEDS = [0.5, 1, 1.5, 2] as const;

/**
 * What a person trims, speeds up, quiets or fades on a clip. Each control calls
 * the agent tool of the same name (edit_trim, edit_speed, edit_volume, edit_fades).
 */
export function CobbleClipInspector({ clipId, onMore }: { clipId: string; onMore?: () => void }) {
  const t = useT();
  const clip = useProjectStore((state) => state.project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId));
  const media = useProjectStore((state) => state.project.mediaLibrary.items.find((item) => item.id === clip?.mediaId));
  const frameRate = useProjectStore((state) => state.project.settings.frameRate);
  const kind = media?.type === "audio" ? "audio" : "video";
  const source = useMemo(() => Math.max(media?.metadata?.duration ?? 0, clip?.outPoint ?? 0), [media?.metadata?.duration, clip?.outPoint]);
  const settings = useProjectStore((state) => state.project.settings);
  if (!clip) return <PanelState kind="empty" icon={Film} title={t("That clip is gone")} text={t("Click a clip on the timeline to edit it.")} />;

  const half = kind === "video" ? halfOf(clip.transform, { width: media?.metadata?.width ?? 0, height: media?.metadata?.height ?? 0 }, settings) : null;
  const speed = clip.speed ?? 1;
  const fadeIn = clip.fade?.fadeIn ?? 0;
  const fadeOut = clip.fade?.fadeOut ?? 0;
  const step = 1 / Math.max(1, frameRate);
  const keptFrom = source > 0 ? (clip.inPoint / source) * 100 : 0;
  const keptTo = source > 0 ? (clip.outPoint / source) * 100 : 100;
  const name = media?.name ?? (kind === "audio" ? t("Audio clip") : t("Clip"));

  return (
    <div className="cb-panel h-full" data-testid="cobble-clip-inspector">
      <PanelHeader
        title={name}
        subtitle={t("{kind} · {start} to {end}", { kind: kind === "audio" ? t("Audio") : t("Video"), start: clock(clip.startTime), end: clock(clip.startTime + clip.duration) })}
        actions={onMore ? [<button key="more" type="button" className="cb-btn" data-quiet onClick={onMore}><SlidersHorizontal aria-hidden />{t("More")}</button>] : undefined}
      />
      <div className="cb-panel-body cb-panel-body-compact">
        <Group title={t("Trim")} icon={Scissors} testId="inspector-trim" hint={t("Keeps {kept} of {source}", { kept: clock(clip.outPoint - clip.inPoint), source: clock(source) })}>
          <div className="relative h-1 overflow-hidden rounded-control bg-bg-2" aria-hidden>
            <div className="absolute inset-y-0 bg-accent" style={{ left: `${keptFrom}%`, width: `${Math.max(1, keptTo - keptFrom)}%` }} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="cb-label">{t("Starts at")}</span>
              <NumberField label={t("Trim start, seconds")} value={clip.inPoint} min={0} max={Math.max(0, clip.outPoint - step)} step={step} suffix="s" onCommit={(inPoint) => void runControl(CONTROL_TOOLS.trim, { clipId, inPoint }, "Could not trim the start.")} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="cb-label">{t("Ends at")}</span>
              <NumberField label={t("Trim end, seconds")} value={clip.outPoint} min={clip.inPoint + step} max={source || undefined} step={step} suffix="s" onCommit={(outPoint) => void runControl(CONTROL_TOOLS.trim, { clipId, outPoint }, "Could not trim the end.")} />
            </div>
          </div>
        </Group>

        {half ? <InItsHalf clipId={clipId} half={half} /> : null}

        <Group title={t("Speed")} icon={Gauge} testId="inspector-speed">
          <div className="flex items-center gap-2">
            <Segmented
              label={t("Speed presets")}
              value={SPEEDS.find((option) => option === speed)?.toString() as `${(typeof SPEEDS)[number]}` | undefined}
              options={SPEEDS.map((option) => ({ value: String(option) as `${(typeof SPEEDS)[number]}`, label: `${option}×` }))}
              onChange={(value) => void runControl(CONTROL_TOOLS.speed, { clipId, speed: Number(value) }, "Could not change the speed.")}
            />
            <NumberField label={t("Custom speed")} value={speed} min={0.1} max={16} step={0.05} suffix="×" onCommit={(value) => void runControl(CONTROL_TOOLS.speed, { clipId, speed: value }, "Could not change the speed.")} />
          </div>
        </Group>

        {/* Volume and fades share one group, so the fades stay in view above the agent strip at 1440×900. */}
        <Group title={t("Volume and fades")} icon={Volume2} testId="inspector-volume" folded>
          <Row label={t("Level")}>
            <SliderField label={t("Volume level")} value={clip.volume} min={0} max={1} step={0.01} format={(value) => `${Math.round(value * 100)}%`} onCommit={(volume) => void runControl(CONTROL_TOOLS.volume, { clipId, volume }, "Could not change the volume.")} />
          </Row>
          <div className="flex flex-col gap-2" data-testid="inspector-fades" role="group" aria-label={t("Fades")}>
            <Row label={t("Fade in")}>
              <SliderField label={t("Fade in")} value={fadeIn} min={0} max={Math.min(10, clip.duration)} step={0.1} format={(value) => `${value.toFixed(1)} s`} onCommit={(value) => void runControl(CONTROL_TOOLS.fades, { clipId, fadeIn: value }, "Could not set the fade in.")} />
            </Row>
            <Row label={t("Fade out")}>
              <SliderField label={t("Fade out")} value={fadeOut} min={0} max={Math.min(10, clip.duration)} step={0.1} format={(value) => `${value.toFixed(1)} s`} onCommit={(value) => void runControl(CONTROL_TOOLS.fades, { clipId, fadeOut: value }, "Could not set the fade out.")} />
            </Row>
          </div>
        </Group>

        <button
          type="button"
          className="cb-btn self-start"
          data-quiet
          disabled={speed === 1 && clip.volume === 1 && fadeIn === 0 && fadeOut === 0}
          onClick={async () => {
            await runControl(CONTROL_TOOLS.speed, { clipId, speed: 1 });
            await runControl(CONTROL_TOOLS.volume, { clipId, volume: 1 });
            await runControl(CONTROL_TOOLS.fades, { clipId, fadeIn: 0, fadeOut: 0 });
          }}
        >
          <RotateCcw aria-hidden />{t("Reset speed, volume and fades")}
        </button>
      </div>
    </div>
  );
}
