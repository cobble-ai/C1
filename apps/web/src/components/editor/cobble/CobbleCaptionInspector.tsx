import { useMemo } from "react";
import { AlignVerticalJustifyCenter, ArrowDownToLine, ArrowUpToLine, Captions, Hash, Play, Palette, SlidersHorizontal, Type } from "lucide-react";
import { SUBTITLE_STYLE_PRESETS, type Subtitle } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { useT } from "@openreel/i18n/react";
import { CONTROL_TOOLS, runControl } from "./edit";
import { Group, NumberField, PanelHeader, PanelState, Row, Segmented, clock } from "./ui";

/** The looks an agent can ask for with edit_captions. */
const LOOKS = [
  ["default", "Plain"],
  ["classic", "Classic"],
  ["modern", "Modern"],
  ["cinematic", "Cinematic"],
  ["bold", "Bold"],
  ["minimal", "Minimal"],
  ["pop-words", "Pop words"],
] as const;

const words = (cue: Subtitle) => cue.text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Captions: their look, how many words show at once, where they sit, and a
 * preview. These apply to every caption, the way the agent's edit_captions does.
 */
export function CobbleCaptionInspector({ subtitleId, onMore }: { subtitleId: string; onMore?: () => void }) {
  const t = useT();
  const cues = useProjectStore((state) => state.project.timeline.subtitles) ?? [];
  const frame = useProjectStore((state) => state.project.settings);
  const cue = cues.find((item) => item.id === subtitleId);
  const longest = useMemo(() => cues.reduce((max, item) => Math.max(max, words(item)), 1), [cues]);
  if (!cue) return <PanelState kind="empty" icon={Captions} title={t("That caption is gone")} text={t("Click a caption on the Captions track to edit it.")} />;

  const style = { ...SUBTITLE_STYLE_PRESETS.default, ...cue.style };
  const look = LOOKS.find(([name]) => {
    const preset = SUBTITLE_STYLE_PRESETS[name === "pop-words" ? "modern" : name];
    const popping = cue.animationStyle === "word-highlight";
    return preset && preset.fontFamily === style.fontFamily && preset.color === style.color && preset.backgroundColor === style.backgroundColor && (name === "pop-words" ? popping : !popping);
  })?.[0];
  const place = { top: "flex-start", center: "center", bottom: "flex-end" }[style.position];

  return (
    <div className="cb-panel h-full" data-testid="cobble-caption-inspector">
      <PanelHeader
        title={t("Captions")}
        subtitle={t("Caption {number} of {count} · {start} to {end}", { number: Math.max(1, cues.findIndex((item) => item.id === cue.id) + 1), count: cues.length, start: clock(cue.startTime), end: clock(cue.endTime) })}
        actions={onMore ? [<button key="more" type="button" className="cb-btn" data-quiet onClick={onMore}><SlidersHorizontal aria-hidden />{t("More")}</button>] : undefined}
      />
      <div className="cb-panel-body">
        <Group title={t("Preview")} icon={Captions} testId="inspector-caption-preview">
          <div className="overflow-hidden rounded-control border border-border bg-bg-2" style={{ aspectRatio: `${frame.width} / ${frame.height}`, containerType: "inline-size", maxHeight: 128, marginInline: "auto", width: `min(100%, ${Math.round(128 * frame.width / frame.height)}px)` }}>
            <div className="flex h-full flex-col px-[6%] py-[6%]" style={{ justifyContent: place, alignItems: "center" }}>
              <span
                className="max-w-full text-center"
                style={{ fontFamily: style.fontFamily, color: style.color, background: style.backgroundColor, fontSize: `${(style.fontSize / frame.width) * 100}cqw`, lineHeight: 1.25, padding: "0.1em 0.4em", borderRadius: 4 }}
              >
                {cue.text}
              </span>
            </div>
          </div>
          <button type="button" className="cb-btn self-start" onClick={() => void runControl(CONTROL_TOOLS.playRange, { start: cue.startTime, end: cue.endTime }, "Could not play the caption.")}>
            <Play aria-hidden /><span className="sr-only">{t("Play this caption")}</span>
          </button>
        </Group>

        <Group title={t("Style")} icon={Palette} testId="inspector-caption-style">
          <div className="grid grid-cols-2 gap-1">
            {LOOKS.map(([name, label]) => (
              <button
                key={name}
                type="button"
                className="cb-btn justify-start"
                aria-pressed={look === name}
                data-selected={look === name || undefined}
                style={look === name ? { borderColor: "var(--emph)", background: "var(--selected)", fontWeight: "var(--weight-strong)" } : undefined}
                onClick={() => void runControl(CONTROL_TOOLS.captions, { style: name }, "Could not change the style.")}
              >
                {t(label)}
              </button>
            ))}
          </div>
          <Row label={t("Text size")}>
            <NumberField label={t("Caption text size")} value={style.fontSize} min={12} max={200} step={1} decimals={0} suffix="px" onCommit={(size) => void runControl(CONTROL_TOOLS.captions, { size }, "Could not change the text size.")} />
          </Row>
        </Group>

        <Group title={t("Words per caption")} icon={Hash} testId="inspector-caption-words">
          <Row label={t("At most")}>
            <NumberField label={t("Most words in a caption")} value={longest} min={1} max={12} step={1} decimals={0} onCommit={(value) => void runControl(CONTROL_TOOLS.captions, { wordsPerCaption: Math.round(value) }, "Could not change the words per caption.")} />
          </Row>
          <p className="cb-hint">{t("Shorter captions keep up with fast speech.")}</p>
        </Group>

        <Group title={t("Position")} icon={Type} testId="inspector-caption-position">
          <Segmented
            label={t("Caption position")}
            value={style.position}
            options={[
              { value: "top", label: t("Top"), icon: ArrowUpToLine },
              { value: "center", label: t("Middle"), icon: AlignVerticalJustifyCenter },
              { value: "bottom", label: t("Bottom"), icon: ArrowDownToLine },
            ]}
            onChange={(position) => void runControl(CONTROL_TOOLS.captions, { position }, "Could not move the captions.")}
          />
        </Group>
      </div>
    </div>
  );
}
