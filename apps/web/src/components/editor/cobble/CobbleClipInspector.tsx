import { useMemo } from "react";
import { AudioWaveform, Film, Gauge, RotateCcw, Scissors, SlidersHorizontal, Volume2 } from "lucide-react";
import { useProjectStore } from "../../../stores/project-store";
import { CONTROL_TOOLS, runControl } from "./edit";
import { Group, NumberField, PanelHeader, PanelState, Row, Segmented, SliderField, clock } from "./ui";

const SPEEDS = [0.5, 1, 1.5, 2] as const;

/**
 * What a person trims, speeds up, quiets or fades on a clip. Each control calls
 * the agent tool of the same name (edit_trim, edit_speed, edit_volume, edit_fades).
 */
export function CobbleClipInspector({ clipId, onMore }: { clipId: string; onMore?: () => void }) {
  const clip = useProjectStore((state) => state.project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId));
  const media = useProjectStore((state) => state.project.mediaLibrary.items.find((item) => item.id === clip?.mediaId));
  const frameRate = useProjectStore((state) => state.project.settings.frameRate);
  const kind = media?.type === "audio" ? "audio" : "video";
  const source = useMemo(() => Math.max(media?.metadata?.duration ?? 0, clip?.outPoint ?? 0), [media?.metadata?.duration, clip?.outPoint]);
  if (!clip) return <PanelState kind="empty" icon={Film} title="That clip is gone" text="Click a clip on the timeline to edit it." />;

  const speed = clip.speed ?? 1;
  const fadeIn = clip.fade?.fadeIn ?? 0;
  const fadeOut = clip.fade?.fadeOut ?? 0;
  const step = 1 / Math.max(1, frameRate);
  const keptFrom = source > 0 ? (clip.inPoint / source) * 100 : 0;
  const keptTo = source > 0 ? (clip.outPoint / source) * 100 : 100;
  const name = media?.name ?? (kind === "audio" ? "Audio clip" : "Clip");

  return (
    <div className="cb-panel h-full" data-testid="cobble-clip-inspector">
      <PanelHeader
        title={name}
        subtitle={`${kind === "audio" ? "Audio" : "Video"} · ${clock(clip.startTime)} to ${clock(clip.startTime + clip.duration)}`}
        actions={onMore ? [<button key="more" type="button" className="cb-btn" data-quiet onClick={onMore}><SlidersHorizontal aria-hidden />More</button>] : undefined}
      />
      <div className="cb-panel-body">
        <Group title="Trim" icon={Scissors} testId="inspector-trim" hint={`Keeps ${clock(clip.outPoint - clip.inPoint)} of ${clock(source)}`}>
          <div className="relative h-1 overflow-hidden rounded-control bg-bg-2" aria-hidden>
            <div className="absolute inset-y-0 bg-accent" style={{ left: `${keptFrom}%`, width: `${Math.max(1, keptTo - keptFrom)}%` }} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="cb-label">Starts at</span>
              <NumberField label="Trim start, seconds" value={clip.inPoint} min={0} max={Math.max(0, clip.outPoint - step)} step={step} suffix="s" onCommit={(inPoint) => void runControl(CONTROL_TOOLS.trim, { clipId, inPoint }, "Could not trim the start.")} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="cb-label">Ends at</span>
              <NumberField label="Trim end, seconds" value={clip.outPoint} min={clip.inPoint + step} max={source || undefined} step={step} suffix="s" onCommit={(outPoint) => void runControl(CONTROL_TOOLS.trim, { clipId, outPoint }, "Could not trim the end.")} />
            </div>
          </div>
        </Group>

        <Group title="Speed" icon={Gauge} testId="inspector-speed">
          <div className="flex items-center gap-2">
            <Segmented
              label="Speed presets"
              value={SPEEDS.find((option) => option === speed)?.toString() as `${(typeof SPEEDS)[number]}` | undefined}
              options={SPEEDS.map((option) => ({ value: String(option) as `${(typeof SPEEDS)[number]}`, label: `${option}×` }))}
              onChange={(value) => void runControl(CONTROL_TOOLS.speed, { clipId, speed: Number(value) }, "Could not change the speed.")}
            />
            <NumberField label="Custom speed" value={speed} min={0.1} max={16} step={0.05} suffix="×" onCommit={(value) => void runControl(CONTROL_TOOLS.speed, { clipId, speed: value }, "Could not change the speed.")} />
          </div>
        </Group>

        <Group title="Volume" icon={Volume2} testId="inspector-volume">
          <Row label="Level">
            <SliderField label="Volume level" value={clip.volume} min={0} max={1} step={0.01} format={(value) => `${Math.round(value * 100)}%`} onCommit={(volume) => void runControl(CONTROL_TOOLS.volume, { clipId, volume }, "Could not change the volume.")} />
          </Row>
        </Group>

        <Group title="Fades" icon={AudioWaveform} testId="inspector-fades">
          <Row label="Fade in">
            <SliderField label="Fade in" value={fadeIn} min={0} max={Math.min(10, clip.duration)} step={0.1} format={(value) => `${value.toFixed(1)} s`} onCommit={(value) => void runControl(CONTROL_TOOLS.fades, { clipId, fadeIn: value }, "Could not set the fade in.")} />
          </Row>
          <Row label="Fade out">
            <SliderField label="Fade out" value={fadeOut} min={0} max={Math.min(10, clip.duration)} step={0.1} format={(value) => `${value.toFixed(1)} s`} onCommit={(value) => void runControl(CONTROL_TOOLS.fades, { clipId, fadeOut: value }, "Could not set the fade out.")} />
          </Row>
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
          <RotateCcw aria-hidden />Reset speed, volume and fades
        </button>
      </div>
    </div>
  );
}
