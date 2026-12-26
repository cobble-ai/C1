import { Captions, Sparkles } from "lucide-react";
import { useProjectStore } from "../../../stores/project-store";
import { useUIStore } from "../../../stores/ui-store";
import { CodeOverlayTimelineItem } from "./CodeOverlayTimelineItem";

/** Height of a lane for captions or motion graphics. On the 4 px grid. */
export const COBBLE_LANE_HEIGHT = 32;

/** Which of the two labelled lanes the project needs: captions, and motion graphics. */
export function useCobbleLanes(): { captions: number; motion: number } {
  const captions = useProjectStore((state) => state.project.timeline.subtitles?.length ?? 0);
  const motion = useProjectStore((state) => state.project.codeOverlays?.length ?? 0);
  return { captions, motion };
}

const LANES = [
  { key: "captions", label: "Captions", icon: Captions },
  { key: "motion", label: "Motion", icon: Sparkles },
] as const;

/** The labels on the left, one per lane that has something in it. They line up with the lanes in CobbleLanes. */
export function CobbleLaneHeaders() {
  const lanes = useCobbleLanes();
  return (
    <>
      {LANES.filter(({ key }) => lanes[key] > 0).map(({ key, label, icon: Icon }) => (
        <div
          key={key}
          data-testid={`lane-header-${key}`}
          role="group"
          aria-label={`${label} track`}
          style={{ height: COBBLE_LANE_HEIGHT }}
          className="workspace-track-header flex items-center gap-2 border-b border-border bg-bg-1 px-4"
        >
          <Icon className="size-4 shrink-0 text-fg-2" aria-hidden />
          <span className="workspace-track-name min-w-0 flex-1 truncate">{label}</span>
          <span className="text-ui-xs text-fg-2 cb-num">{lanes[key]}</span>
        </div>
      ))}
    </>
  );
}

/** Captions and motion graphics, each on its own labelled lane under the tracks. */
export function CobbleLanes({ pixelsPerSecond, width, frameRate }: { pixelsPerSecond: number; width: number; frameRate: number }) {
  const subtitles = useProjectStore((state) => state.project.timeline.subtitles);
  const overlays = useProjectStore((state) => state.project.codeOverlays);
  const selected = useUIStore((state) => state.selectedItems);
  const select = useUIStore((state) => state.select);
  const lane = "relative border-b border-border bg-tl-bg";
  return (
    <>
      {subtitles?.length ? (
        <div data-testid="lane-captions" className={lane} style={{ height: COBBLE_LANE_HEIGHT, width }}>
          {subtitles.map((cue) => {
            const on = selected.some((item) => item.type === "subtitle" && item.id === cue.id);
            return (
              <button
                key={cue.id}
                type="button"
                data-testid="caption-timeline-item"
                data-timeline-item-id={cue.id}
                aria-pressed={on}
                aria-label={cue.text}
                title={cue.text}
                className="cb-lane-chip absolute top-1 flex h-6 items-center overflow-hidden border px-2 text-ui-xs text-fg transition-colors hover:border-fg-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                style={{
                  left: cue.startTime * pixelsPerSecond,
                  width: Math.max(8, (cue.endTime - cue.startTime) * pixelsPerSecond - 2),
                  background: on ? "var(--selected)" : "var(--bg-2)",
                  borderColor: on ? "var(--emph)" : "var(--border)",
                  boxShadow: on ? "0 0 0 1px var(--emph)" : undefined,
                }}
                onClick={(event) => { event.stopPropagation(); select({ type: "subtitle", id: cue.id }); }}
              >
                {/* Under 44 px a word is a scrap ("N.."): the chip alone says one is there, and its title says which. */}
                {(cue.endTime - cue.startTime) * pixelsPerSecond >= 44 && <span className="truncate">{cue.text}</span>}
              </button>
            );
          })}
        </div>
      ) : null}
      {overlays?.length ? (
        <div data-testid="lane-motion" className={lane} style={{ height: COBBLE_LANE_HEIGHT, width }}>
          {overlays.map((overlay) => (
            <CodeOverlayTimelineItem key={overlay.id} overlay={overlay} pixelsPerSecond={pixelsPerSecond} frameRate={frameRate} />
          ))}
        </div>
      ) : null}
    </>
  );
}
