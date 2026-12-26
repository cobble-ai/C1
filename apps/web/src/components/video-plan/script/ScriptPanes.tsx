/**
 * The script beside the chat (the dock, about 45% wide) and the script as a page (Doc view, the dock at full width).
 * Both show the same plan lines through ScriptDoc. In Doc view Cobble talks in the right margin: comment cards next
 * to the line they are about (a tiny question, a check note), and an Ask Cobble button at the bottom right.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, PanelRightClose } from "lucide-react";
import { Cobble } from "../../brand/Cobble";
import { groupByShot, lengthWords, type PlanLine, type ProjectVideoPlan, type ScriptWarning, type SpeakingRate } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { useProjectStore } from "../../../stores/project-store";
import { useScriptUi } from "../../../video-plan/script-store";
import { useScriptView } from "../../../video-plan/script-view-store";
import { ScriptDoc, type DocApi } from "./ScriptDoc";
import { checkNote } from "./ScriptRow";
import { ShotChecklist } from "./ShotChecklist";
import { TinyQuestionCard } from "./TinyQuestionCard";
import { BriefBlock } from "./BriefParts";
import { InstagramPane } from "./InstagramPane";
import { PreviewPane } from "./PreviewPane";
import { openPreview } from "../../../video-plan/preview";
import { exportDraftVideo } from "../../../video-plan/draft-export";
import { openCompare } from "../../../video-plan/pacing";
import { CanvasPane, DeletedCanvasNote, useOpenCanvas } from "./CanvasPane";
import { openCanvas, useCanvases, useCanvasSteps } from "../../../video-plan/canvas/canvas-store";

export interface PaneProps {
  state: ProjectVideoPlan | undefined;
  lines: readonly PlanLine[];
  warnings: readonly ScriptWarning[];
  seconds: number;
  rate: SpeakingRate;
  onPause: (lineId: string) => void;
  onGap: (lineId: string, gapId: string) => void;
  onFix?: (line: PlanLine, warning: ScriptWarning) => void;
  docRef: React.MutableRefObject<DocApi | null>;
}

const hasShots = (lines: readonly PlanLine[]) => lines.some((l) => l.text.trim() || l.shotNote);

function Tabs({ lines }: { lines: readonly PlanLine[] }) {
  const t = useT();
  const tab = useScriptView((s) => s.tab);
  const set = useScriptView((s) => s.set);
  const shots = hasShots(lines);
  const canvases = useCanvases();
  const canvasId = useScriptView((s) => s.canvasId);
  const previewed = useProjectStore((s) => Boolean(s.project.videoPlan?.preview));
  return (
    <div className="cb-s2-tabs" role="tablist" aria-label={t("Script, shot list, inspiration or a view")}>
      <button type="button" role="tab" data-testid="script-tab-script" aria-selected={tab === "script" || (tab === "shots" && !shots)} onClick={() => set({ tab: "script" })}>{t("Script")}</button>
      {shots && <button type="button" role="tab" data-testid="script-tab-shots" aria-selected={tab === "shots"} onClick={() => set({ tab: "shots" })}>{t("Shots")}</button>}
      {(previewed || tab === "video") && <button type="button" role="tab" data-testid="script-tab-video" aria-selected={tab === "video"} onClick={() => void openPreview()}>{t("Video")}</button>}
      <button type="button" role="tab" data-testid="script-tab-inspiration" aria-selected={tab === "inspiration"} onClick={() => set({ tab: "inspiration" })}>{t("Inspiration")}</button>
      {canvases.map((canvas) => (
        <button key={canvas.id} type="button" role="tab" data-testid="script-tab-canvas" data-canvas-id={canvas.id} aria-selected={tab === "canvas" && canvasId === canvas.id} onClick={() => openCanvas(canvas.id)}>{canvas.title}</button>
      ))}
    </div>
  );
}

function Body({ props, inMargin }: { props: PaneProps; inMargin: boolean }) {
  const tab = useScriptView((s) => s.tab);
  const brief = props.state?.plan.brief;
  const canvas = useOpenCanvas();
  const deleted = useCanvasSteps((s) => s.deleted);
  if (tab === "inspiration") return <InstagramPane />;
  if (tab === "video" && props.lines.length) return <PreviewPane onExportDraft={exportDraftVideo} onCompare={() => openCompare()} />;
  if (canvas) return <CanvasPane key={canvas.id} canvas={canvas} />;
  if (deleted && tab !== "shots") return <><DeletedCanvasNote />{brief && <BriefBlock brief={brief} />}<ScriptDoc lines={props.lines} warnings={props.warnings} onPause={props.onPause} apiRef={props.docRef} onGap={props.onGap} onFix={props.onFix} rate={props.rate} notesInMargin={inMargin} /></>;
  // Before the script stage the dock holds the brief alone, not empty script rows.
  if (brief && !props.lines.length) return <BriefBlock brief={brief} />;
  if (tab === "shots" && hasShots(props.lines)) return <ShotChecklist state={props.state} />;
  return <>{brief && <BriefBlock brief={brief} />}<ScriptDoc lines={props.lines} warnings={props.warnings} onPause={props.onPause} apiRef={props.docRef} onGap={props.onGap} onFix={props.onFix} rate={props.rate} notesInMargin={inMargin} /></>;
}

/** Chat view's script dock: "Script · 5", about N s, the tabs, expand to Doc view, close. */
export function ScriptDock(props: PaneProps) {
  const t = useT();
  const view = useScriptView();
  return (
    <aside className="cb-s2-dock" data-testid="script-dock" aria-label={t("Script")}>
      <header className="cb-s2-dock-head">
        <h2 className="sr-only">{t("Script")}</h2>
        {props.lines.length > 0 && <span className="cb-s2-muted" data-testid="script-length" title={t("about {length}", { length: lengthWords(props.seconds) })}>{lengthWords(props.seconds)}</span>}
        <span className="cb-sp" />
        <Tabs lines={props.lines} />
        {props.lines.length > 0 && <button type="button" className="cb-s2-icon" data-testid="script-dock-expand" aria-label={t("Open as a page")} title={t("Open as a page")} onClick={view.expand}><Maximize2 aria-hidden /></button>}
        <button type="button" className="cb-s2-icon" data-testid="script-dock-close" aria-label={t("Close the script")} title={t("Close the script")} onClick={view.collapse}><PanelRightClose aria-hidden /></button>
      </header>
      <div className="cb-s2-dock-scroll"><Body props={props} inMargin={false} /></div>
    </aside>
  );
}

interface MarginCard { key: string; lineId?: string; node: React.ReactNode }

/** Cards in the margin, each level with its line, pushed down so none overlap. */
function Margin({ cards, page }: { cards: MarginCard[]; page: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const [tops, setTops] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const measure = () => {
      const root = page.current;
      const margin = box.current;
      if (!root || !margin) return;
      const base = margin.getBoundingClientRect().top;
      let next = 0;
      const out: Record<string, number> = {};
      for (const card of cards) {
        const row = card.lineId ? root.querySelector<HTMLElement>(`[data-line-id="${CSS.escape(card.lineId)}"]`) : null;
        const want = row ? row.getBoundingClientRect().top - base : next;
        const top = Math.max(want, next);
        out[card.key] = top;
        const el = margin.querySelector<HTMLElement>(`[data-card="${CSS.escape(card.key)}"]`);
        next = top + (el?.offsetHeight ?? 80) + 8;
      }
      setTops((was) => (JSON.stringify(was) === JSON.stringify(out) ? was : out));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (page.current) observer.observe(page.current);
    return () => observer.disconnect();
  });
  return (
    <div className="cb-s2-margin" ref={box} data-testid="script-margin">
      {cards.map((card) => (
        <div key={card.key} data-card={card.key} className="cb-s2-mcard" style={{ top: tops[card.key] ?? 0 }}>{card.node}</div>
      ))}
    </div>
  );
}

/** Doc view: the script as a centred page, Cobble in the margin. */
export function ScriptPage(props: PaneProps & { onAsk: () => void; agent: boolean }) {
  const t = useT();
  const view = useScriptView();
  const name = useProjectStore((s) => s.project.name);
  const projectId = useProjectStore((s) => s.project.id);
  const question = useScriptUi((s) => s.question);
  const lastCard = usePanel((s) => s.cards.at(-1));
  const page = useRef<HTMLDivElement>(null);
  const shots = useMemo(() => groupByShot(props.lines).length, [props.lines]);
  const open = question && question.projectId === projectId && question.answered === undefined ? question : null;
  const cards: MarginCard[] = [];
  if (open) cards.push({ key: `q-${open.id}`, lineId: open.lineId, node: <TinyQuestionCard question={open} where="margin" /> });
  for (const line of props.lines) {
    const warning = props.warnings.find((w) => w.lineId === line.id);
    if (!warning || open?.lineId === line.id) continue;
    const words = line.text.trim().split(/\s+/).filter(Boolean).length;
    const note = checkNote(warning, words / props.rate.wordsPerSecond, t);
    cards.push({
      key: `w-${line.id}`, lineId: line.id,
      node: (
        <div className="cb-s2-note" data-testid="script-margin-note" data-line-id={line.id} data-rule={warning.rule}>
          <span className="cb-tiny-dot" aria-hidden /> {note.text}
          {warning.fixable && props.onFix && <> · <button type="button" className="cb-link" data-testid="script-fix" onClick={() => props.onFix?.(line, warning)}>{note.fix}</button></>}
        </div>
      ),
    });
  }
  const live = lastCard && (lastCard.state === "starting" || lastCard.state === "running");
  const canvas = useOpenCanvas();
  if (canvas) {
    return (
      <div className="cb-s2-docview" data-testid="script-page">
        <div className="cb-s2-docbar">
          <Tabs lines={props.lines} />
          <span className="cb-sp" />
          <button type="button" className="cb-s2-icon" data-testid="script-dock-collapse" aria-label={t("Back to the chat")} title={t("Back to the chat")} onClick={view.collapse}><Minimize2 aria-hidden /></button>
        </div>
        <CanvasPane key={canvas.id} canvas={canvas} />
      </div>
    );
  }
  return (
    <div className="cb-s2-docview" data-testid="script-page">
      <div className="cb-s2-docbar">
        <Tabs lines={props.lines} />
        <span className="cb-sp" />
        <button type="button" className="cb-s2-icon" data-testid="script-dock-collapse" aria-label={t("Back to the chat")} title={t("Back to the chat")} onClick={view.collapse}><Minimize2 aria-hidden /></button>
      </div>
      <div className="cb-s2-docscroll">
        <div className="cb-s2-docgrid">
          <article className="cb-s2-page" ref={page}>
            <h1 className="cb-s2-page-title" data-testid="script-page-title">{name || t("Untitled video")}</h1>
            <p className="cb-s2-muted" data-testid="script-length">{props.lines.some((l) => l.text.trim()) ? (shots === 1 ? t("about {length} · 1 shot", { length: lengthWords(props.seconds) }) : t("about {length} · {count} shots", { length: lengthWords(props.seconds), count: String(shots) })) : t("Type the first thing you say.")}</p>
            <Body props={props} inMargin />
          </article>
          <Margin cards={cards} page={page} />
        </div>
      </div>
      {props.agent && (
        <div className="cb-s2-askdock">
          {lastCard && (live || lastCard.result) && <p className="cb-s2-reply" data-testid="script-doc-reply" role="status">{live ? (lastCard.said || t("Working…")) : lastCard.result}</p>}
          <button type="button" className="cb-s2-ask" data-testid="script-ask-cobble" onClick={props.onAsk}><Cobble size={32} place="plan-doc" /> {t("Ask Cobble")}</button>
        </div>
      )}
    </div>
  );
}
