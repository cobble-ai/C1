import { useEffect, useId, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { CANVAS_RATIOS, firstPictureSize, ratioOf, type CanvasRatioId } from "../../services/canvas";
import { MAX_CUSTOM_SIDE, setCanvas } from "../../services/canvas-edit";
import { toast } from "../../stores/notification-store";

/**
 * The canvas shape, next to the viewer: Original (the first clip), 9:16, 16:9, 1:1, 4:5, 4:3 and Custom.
 * A pick is one undo step. The same list is in project settings.
 */
export function CanvasRatioMenu({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const { width, height, original } = useProjectStore(
    useShallow((state) => {
      const first = firstPictureSize(state.project);
      return {
        width: state.project.settings.width,
        height: state.project.settings.height,
        original: first ? `${first.width}x${first.height}` : "",
      };
    }),
  );
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [draftWidth, setDraftWidth] = useState(String(width));
  const [draftHeight, setDraftHeight] = useState(String(height));
  const widthId = useId();
  const heightId = useId();
  const originalSize = original ? { width: Number(original.split("x")[0]), height: Number(original.split("x")[1]) } : null;
  const current = ratioOf({ width, height }, originalSize);
  useEffect(() => {
    setDraftWidth(String(width));
    setDraftHeight(String(height));
  }, [width, height]);
  useEffect(() => { if (!open) setCustom(false); }, [open]);

  const fail = (message: string) => toast.error(t("The canvas did not change"), message);
  const pick = async (id: CanvasRatioId) => {
    if (id === "custom") {
      setCustom(true);
      return;
    }
    const result = await setCanvas({ ratio: id });
    if (!result.ok) return fail(result.message);
    setOpen(false);
  };
  const applyCustom = async () => {
    const result = await setCanvas({ width: Number(draftWidth), height: Number(draftHeight) });
    if (!result.ok) return fail(result.message);
    setOpen(false);
  };
  const label = current === "original" ? t("Original") : current === "custom" ? t("Custom") : current;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="cb-ratio-trigger"
          data-testid="canvas-ratio-menu"
          data-ratio={current}
          aria-label={t("Canvas ratio: {ratio}", { ratio: label })}
          title={t("Change the shape of the picture")}
        >
          <span>{label}</span>
          {!compact && <span className="cb-ratio-size">{width}×{height}</span>}
          <ChevronDown aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="cb-ratio-pop" data-testid="canvas-ratio-popover">
        <div role="menu" aria-label={t("Canvas ratio")}>
          {CANVAS_RATIOS.map((entry) => {
            const disabled = entry.id === "original" && !originalSize;
            const checked = entry.id === current || (entry.id === "original" && !!originalSize && current !== "original" && width * originalSize.height === height * originalSize.width);
            return (
              <button
                key={entry.id}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                disabled={disabled}
                title={disabled ? t("Add a clip first") : undefined}
                className="cb-ratio-item"
                data-testid={`canvas-ratio-${entry.id}`}
                onClick={() => void pick(entry.id)}
              >
                <Check aria-hidden style={{ visibility: checked ? "visible" : "hidden" }} />
                <span>{entry.id === "original" ? t("Original") : entry.id === "custom" ? t("Custom") : entry.label}</span>
                {entry.id === "original" && originalSize && <span className="cb-ratio-size">{originalSize.width}×{originalSize.height}</span>}
              </button>
            );
          })}
        </div>
        {custom && (
          <form
            className="cb-ratio-custom"
            onSubmit={(event) => {
              event.preventDefault();
              void applyCustom();
            }}
          >
            <label htmlFor={widthId}>{t("Width")}</label>
            <input id={widthId} type="number" min={16} max={MAX_CUSTOM_SIDE} inputMode="numeric" value={draftWidth} onChange={(event) => setDraftWidth(event.target.value)} />
            <label htmlFor={heightId}>{t("Height")}</label>
            <input id={heightId} type="number" min={16} max={MAX_CUSTOM_SIDE} inputMode="numeric" value={draftHeight} onChange={(event) => setDraftHeight(event.target.value)} />
            <button type="submit" className="cb-btn" data-testid="canvas-ratio-apply">{t("Apply")}</button>
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}
