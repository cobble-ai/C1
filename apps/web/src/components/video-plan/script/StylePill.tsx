/**
 * "Style: Calm ▾" in the box's toolbar (prompt 20, part 5). A popover: your styles (each with a line saying what it
 * is, and a tick on this video's), No style ("Claude decides from the format"), then "Make a style from videos I
 * like…" and "Manage styles", which open the style sheet. A pick applies to this video, the agent is told with the
 * next message, and the pick is remembered for new videos.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Film, Settings2 } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { useStyleStore, type NamedStyle } from "../../../stores/style-store";
import { NO_STYLE, syncVideoStyle, useVideoStyle, videoStyleId } from "../../../stores/video-style-store";

function describe(t: ReturnType<typeof useT>, style: NamedStyle): string {
  const from = style.sources.length;
  if (from === 1) return t("Made from 1 video");
  if (from > 1) return t("Made from {count} videos", { count: String(from) });
  return t("Made by hand");
}

export function StylePill() {
  const t = useT();
  const videoId = useProjectStore((s) => s.project.id);
  const styles = useStyleStore((s) => s.styles);
  // Re-render on picks and on the style store's active style.
  useVideoStyle((s) => s.byVideo[videoId]);
  useVideoStyle((s) => s.last);
  useStyleStore((s) => s.activeId);
  const current = videoStyleId(videoId);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // Opening a video's Plan makes its style the one the first cut and script rules use.
  useEffect(() => { syncVideoStyle(videoId); }, [videoId]);
  useEffect(() => {
    if (open) (menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.current?.querySelector<HTMLButtonElement>("button"))?.focus();
  }, [open]);

  const name = current === NO_STYLE ? t("No style") : styles.find((style) => style.id === current)?.name ?? t("No style");
  const close = () => { setOpen(false); button.current?.focus(); };
  const pick = (id: string) => { useVideoStyle.getState().pick(videoId, id); close(); };
  const sheet = () => { setOpen(false); window.dispatchEvent(new Event("cobble:style")); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  };

  return (
    <span className="cb-pb-plus">
      <button ref={button} type="button" className="cb-pb-pill" data-testid="style-pill" aria-label={t("Style: {name}", { name })} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((on) => !on)}>
        {current === NO_STYLE ? t("Style") : name}<ChevronDown aria-hidden />
      </button>
      {open && (
        <>
          <span className="cb-pb-scrim" onMouseDown={() => setOpen(false)} />
          <div ref={menu} className="cb-pb-menu cb-pb-stylemenu" role="menu" aria-label={t("Style for this video")} data-testid="style-pill-menu" onKeyDown={keys}>
            {styles.length > 0 && <p className="cb-pb-menu-h" role="presentation">{t("Your styles")}</p>}
            {styles.map((style) => (
              <button key={style.id} type="button" role="menuitemradio" aria-checked={current === style.id} data-testid="style-pill-option" data-id={style.id} onClick={() => pick(style.id)}>
                <span><b>{style.name}</b><small>{describe(t, style)}</small></span>
                {current === style.id && <Check aria-hidden className="cb-pb-tick" />}
              </button>
            ))}
            <button type="button" role="menuitemradio" aria-checked={current === NO_STYLE} data-testid="style-pill-none" onClick={() => pick(NO_STYLE)}>
              <span><b>{t("No style")}</b><small>{t("Cobble decides")}</small></span>
              {current === NO_STYLE && <Check aria-hidden className="cb-pb-tick" />}
            </button>
            <hr className="cb-pb-menu-rule" />
            <button type="button" role="menuitem" data-testid="style-pill-make" onClick={sheet}><Film aria-hidden /><span><b>{t("Make a style from videos I like…")}</b></span></button>
            <button type="button" role="menuitem" data-testid="style-pill-manage" onClick={sheet}><Settings2 aria-hidden /><span><b>{t("Manage styles")}</b></span></button>
          </div>
        </>
      )}
    </span>
  );
}
