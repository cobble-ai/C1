import { useEffect, useMemo } from "react";
import { Captions, Film } from "lucide-react";
import { SUBTITLE_STYLE_PRESETS, type Subtitle } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { useVersions } from "../../../stores/versions-store";
import { useT } from "@openreel/i18n/react";
import { rememberVersion } from "../../../agent-bridge/version-timeline";
import { CONTROL_TOOLS, runControl } from "./edit";
import { Group, Row } from "./ui";
import { CANVAS_RATIOS } from "../../../services/canvas";
import { setCanvas } from "../../../services/canvas-edit";

/** Sizes offered for the frame. The project's own size is always in the list. */
const SIZES: ReadonlyArray<readonly [number, number]> = [
  [1920, 1080], [1080, 1920], [3840, 2160], [2160, 3840], [1280, 720], [720, 1280], [1080, 1080], [1080, 1350],
];
const RATES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
const RATIOS = [["16:9", 16, 9], ["9:16", 9, 16], ["1:1", 1, 1], ["4:5", 4, 5]] as const;
const LOOKS = [
  ["default", "Plain"], ["classic", "Classic"], ["modern", "Modern"], ["cinematic", "Cinematic"],
  ["bold", "Bold"], ["minimal", "Minimal"], ["pop-words", "Pop words"],
] as const;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** "16:9", or the reduced ratio of an unusual size. */
export function aspectOf(width: number, height: number): string {
  const known = RATIOS.find(([, w, h]) => Math.abs(width / height - w / h) < 0.01);
  if (known) return known[0];
  const d = gcd(Math.round(width), Math.round(height)) || 1;
  return `${Math.round(width / d)}:${Math.round(height / d)}`;
}

/** The frame for a ratio, keeping the project's longer side. */
export function sizeForAspect(width: number, height: number, w: number, h: number): { width: number; height: number } {
  const long = Math.max(width, height);
  return w >= h ? { width: even(long), height: even((long * h) / w) } : { width: even((long * w) / h), height: even(long) };
}

const wordsIn = (cue: Subtitle) => cue.text.trim().split(/\s+/).filter(Boolean).length;

/** What the inspector shows with nothing selected: the project's frame, and how its captions read. */
export function CobbleProjectInspector() {
  const t = useT();
  const settings = useProjectStore((state) => state.project.settings);
  const cues = useProjectStore((state) => state.project.timeline.subtitles) ?? [];
  const versionId = useVersions((state) => state.set.currentId);
  // The cut in front is the open project; remember it so a comparison of versions is of what is on screen.
  useEffect(() => { rememberVersion(); }, [versionId]);

  const update = (patch: Partial<typeof settings>) => void useProjectStore.getState().updateSettings(patch);
  const sizes = useMemo(() => {
    const list = SIZES.map(([width, height]) => `${width}×${height}`);
    const own = `${settings.width}×${settings.height}`;
    return list.includes(own) ? list : [own, ...list];
  }, [settings.width, settings.height]);
  const rates = RATES.includes(settings.frameRate) ? RATES : [settings.frameRate, ...RATES];
  const aspect = aspectOf(settings.width, settings.height);

  const longest = cues.reduce((max, cue) => Math.max(max, wordsIn(cue)), 0);
  const style = cues[0] ? { ...SUBTITLE_STYLE_PRESETS.default, ...cues[0].style } : undefined;
  const look = style && LOOKS.find(([name]) => {
    const preset = SUBTITLE_STYLE_PRESETS[name === "pop-words" ? "modern" : name];
    const popping = cues[0].animationStyle === "word-highlight";
    return preset && preset.fontFamily === style.fontFamily && preset.color === style.color && preset.backgroundColor === style.backgroundColor && (name === "pop-words" ? popping : !popping);
  })?.[0];
  const noCaptions = cues.length === 0;

  return (
    <div className="cb-panel h-full" data-testid="cobble-project-inspector">
      <div className="cb-panel-body">
        <Group title={t("Project")} icon={Film} testId="inspector-project">
          <Row label={t("Resolution")} htmlFor="inspector-resolution">
            <select id="inspector-resolution" className="cb-input cb-select" value={`${settings.width}×${settings.height}`}
              onChange={(event) => { const [width, height] = event.target.value.split("×").map(Number); update({ width, height }); }}>
              {sizes.map((size) => <option key={size} value={size}>{size.replace("×", " × ")}</option>)}
            </select>
          </Row>
          <Row label={t("Frame rate")} htmlFor="inspector-rate">
            <select id="inspector-rate" className="cb-input cb-select" value={String(settings.frameRate)} onChange={(event) => update({ frameRate: Number(event.target.value) })}>
              {rates.map((rate) => <option key={rate} value={String(rate)}>{t("{rate} fps", { rate: String(rate) })}</option>)}
            </select>
          </Row>
          <Row label={t("Aspect ratio")} htmlFor="inspector-aspect">
            <select id="inspector-aspect" className="cb-input cb-select" value={aspect}
              onChange={(event) => { const id = CANVAS_RATIOS.find((entry) => entry.id === event.target.value)?.id; if (id && id !== "custom") void setCanvas({ ratio: id }); }}>
              {CANVAS_RATIOS.some((entry) => entry.id === aspect) ? null : <option value={aspect}>{aspect}</option>}
              {CANVAS_RATIOS.filter((entry) => entry.value !== undefined).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
          </Row>
        </Group>
        <Group title={t("Captions")} icon={Captions} testId="inspector-project-captions">
          <Row label={t("Words at a time")} htmlFor="inspector-words">
            <select id="inspector-words" className="cb-input cb-select" disabled={noCaptions} value={noCaptions ? "" : String(Math.min(6, Math.max(1, longest)))}
              onChange={(event) => void runControl(CONTROL_TOOLS.captions, { wordsPerCaption: Number(event.target.value) }, "Could not change the words per caption.")}>
              {noCaptions && <option value="">{t("None yet")}</option>}
              {[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={String(count)}>{count}</option>)}
            </select>
          </Row>
          <Row label={t("Look")} htmlFor="inspector-look">
            <select id="inspector-look" className="cb-input cb-select" disabled={noCaptions} value={look ?? ""}
              onChange={(event) => void runControl(CONTROL_TOOLS.captions, { style: event.target.value }, "Could not change the style.")}>
              {(noCaptions || !look) && <option value="">{noCaptions ? t("None yet") : t("Custom")}</option>}
              {LOOKS.map(([name, label]) => <option key={name} value={name}>{t(label)}</option>)}
            </select>
          </Row>
          {noCaptions && <p className="cb-hint">{t("Ask the agent to add captions, then set them here.")}</p>}
        </Group>
        <p className="cb-ghost" data-testid="panel-empty">{t("Click a clip, a caption or a motion graphic on the timeline to edit it here.")}</p>
      </div>
    </div>
  );
}
