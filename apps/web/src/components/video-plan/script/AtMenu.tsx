/**
 * The `@` menu in the box (prompt 20, part 7). The box owns the keys (it keeps focus in the textarea, like any
 * autocomplete); this draws the rows and the chips.
 */
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Film, FolderOpen, LayoutGrid, Lightbulb, Palette, Upload, X } from "lucide-react";
import { useCanvases } from "../../../video-plan/canvas/canvas-store";
import { useT } from "@openreel/i18n/react";
import { listProjects, type SavedProject } from "../../../services/projects";
import { atName, canvasMention, inspirationMention, mediaMention, MENTION_GROUPS, styleMention, videoMention, type Mention, type MentionKind, type MentionSources, type MenuRow } from "../../../services/mentions/mentions";
import { useInspirationStore } from "../../../stores/inspiration-store";
import { useProjectStore } from "../../../stores/project-store";
import { useStyleStore } from "../../../stores/style-store";
import { comparableReels, openCompare } from "../../../video-plan/pacing";

const ICON: Record<MentionKind, typeof Palette> = { style: Palette, video: Film, inspiration: Lightbulb, media: FolderOpen, canvas: LayoutGrid };

/** Everything @ can point at, now. Past videos load when the menu first opens. */
export function useMentionSources(open: boolean): MentionSources {
  const styles = useStyleStore((s) => s.styles);
  const inspiration = useInspirationStore((s) => s.items);
  const media = useProjectStore((s) => s.project.mediaLibrary.items);
  const projectId = useProjectStore((s) => s.project.id);
  const canvases = useCanvases();
  const [videos, setVideos] = useState<SavedProject[] | null>(null);
  useEffect(() => {
    if (!open || videos) return;
    let live = true;
    listProjects().then((all) => { if (live) setVideos(all); }, () => { if (live) setVideos([]); });
    return () => { live = false; };
  }, [open, videos]);
  return useMemo(() => ({
    style: styles.map(styleMention),
    video: (videos ?? []).filter((video) => video.id !== projectId).map(videoMention),
    inspiration: inspiration.filter((item) => item.status !== "failed").map(inspirationMention),
    media: media.map(mediaMention),
    canvas: canvases.map(canvasMention),
  }), [styles, videos, projectId, inspiration, media, canvases]);
}

export function AtMenu({ rows, active, group, onPick, onBack, onHover }: {
  rows: readonly MenuRow[];
  active: number;
  group: MentionKind | null;
  onPick: (row: MenuRow) => void;
  onBack: () => void;
  onHover: (index: number) => void;
}) {
  const t = useT();
  const label = group ? MENTION_GROUPS.find((g) => g.kind === group)?.label ?? "" : "";
  let pickable = -1;
  return (
    <div className="cb-pb-menu cb-pb-atmenu" role="listbox" id="cb-pb-atmenu" aria-label={t("Point Claude at something")} data-testid="at-menu" onMouseDown={(event) => event.preventDefault()}>
      {group && (
        <button type="button" className="cb-pb-atback" data-testid="at-menu-back" tabIndex={-1} onClick={onBack}><ChevronLeft aria-hidden /><span><b>{t(label)}</b></span></button>
      )}
      {rows.length === 0 && <p className="cb-pb-menu-h" data-testid="at-menu-empty">{group ? t("Nothing here yet") : t("No matches")}</p>}
      {rows.map((row, index) => {
        if (row.type === "rule") return <hr key={`rule-${index}`} className="cb-pb-menu-rule" />;
        pickable += 1;
        const at = pickable;
        const common = { role: "option" as const, "aria-selected": active === at, id: `cb-pb-at-${at}`, tabIndex: -1, onClick: () => onPick(row), onMouseMove: () => { if (active !== at) onHover(at); }, "data-active": active === at || undefined };
        if (row.type === "group") {
          const Icon = ICON[row.kind];
          return <button key={`g-${row.kind}`} type="button" data-testid="at-menu-group" data-kind={row.kind} {...common}><Icon aria-hidden /><span><b>{t(row.label)}</b></span><ChevronRight aria-hidden /></button>;
        }
        if (row.type === "upload") return <button key="upload" type="button" data-testid="at-menu-upload" {...common}><Upload aria-hidden /><span><b>{t("Upload from this computer…")}</b></span></button>;
        const Icon = ICON[row.item.kind];
        return <button key={`${row.item.kind}-${row.item.id}`} type="button" data-testid="at-menu-item" data-kind={row.item.kind} {...common}><Icon aria-hidden /><span><b>{row.item.name}</b>{row.item.detail && <small>{row.item.detail}</small>}</span></button>;
      })}
    </div>
  );
}

/** The picked items, as chips above the words. */
export function MentionChips({ mentions, onRemove }: { mentions: readonly Mention[]; onRemove: (index: number) => void }) {
  const t = useT();
  const reels = useInspirationStore((s) => s.items);
  const planned = useProjectStore((s) => (s.project.videoPlan?.plan.lines.length ?? 0) > 0);
  if (!mentions.length) return null;
  return (
    <ul className="cb-pb-mentions" data-testid="at-chips">
      {mentions.map((mention, index) => {
        const Icon = ICON[mention.kind];
        return (
          <li key={`${mention.kind}-${mention.id}`} className="cb-pb-mention" data-testid="at-chip" data-kind={mention.kind}>
            <Icon aria-hidden /><span>{atName(mention.name)}</span>
            {mention.kind === "inspiration" && planned && comparableReels(reels.filter((r) => r.id === mention.id)).length > 0 && (
              <button type="button" className="cb-pb-mention-act" data-testid="at-chip-compare" onClick={() => openCompare(mention.id)}>{t("Compare")}</button>
            )}
            <button type="button" className="cb-pb-mention-x" aria-label={t("Remove {name}", { name: mention.name })} onClick={() => onRemove(index)}><X aria-hidden /></button>
          </li>
        );
      })}
    </ul>
  );
}
