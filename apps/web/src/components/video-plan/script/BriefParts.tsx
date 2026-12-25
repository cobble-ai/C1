/**
 * Prompt 18's parts of the Script screen: the stage strip at the top of the chat (Angle → Format & hook → Script →
 * Shots), the angle and format cards the agent offers in the thread, the brief above the script in the dock, and
 * "Rewrite the script for the new format?". None of these is orange: the one orange action stays where it was.
 */
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Pencil, Play, RefreshCw } from "lucide-react";
import { BRIEF_FIELDS, stageDone, stageOfField, type BriefField, type BriefStage, type PlanBrief } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { useProjectStore } from "../../../stores/project-store";
import { answerRewrite, editBriefLine, goToStage, JUST_WRITE_IT, justWriteIt, mixAngles, moreHooks, pickAngle, pickFormat, STAGES } from "../../../video-plan/brief";
import { useScriptUi, type BriefOffer, type FormatCard } from "../../../video-plan/script-store";
import { useScriptView } from "../../../video-plan/script-view-store";
import { openPreview } from "../../../video-plan/preview";
import { compact, igThumb } from "../../../services/instagram/ig-api";
import { openInstagramLink } from "../../../services/instagram/install";

const STAGE_NAMES: Record<BriefStage, string> = { angle: "Angle", format: "Format & hook", script: "Script", shots: "Shots" };
const FIELD_NAMES: Record<BriefField, string> = { story: "Story", angle: "Angle", format: "Format", hook: "Hook" };

/** The four stages; done ones are ticked and go back when clicked. "Just write it" while a choice is still open. */
/** After the shots stage (prompt 23): the plan played as a video before filming. */
function SeeItAsVideo() {
  const t = useT();
  const shots = useProjectStore((s) => (s.project.videoPlan?.plan.lines ?? []).some((l) => l.text.trim() || l.shotNote));
  const open = useScriptView((s) => s.tab === "video");
  if (!shots) return null;
  return (
    <button type="button" className="cb-chip-s2 cb-pv-open" data-quiet={open || undefined} data-testid="see-it-as-a-video" aria-pressed={open} onClick={() => void openPreview()}>
      <Play aria-hidden /> {t("Watch it")}
    </button>
  );
}

export function StageStrip({ brief }: { brief: PlanBrief }) {
  const t = useT();
  const running = usePanel((s) => Boolean(s.running()));
  const projectId = useProjectStore((s) => s.project.id);
  const skipping = useScriptUi((s) => Boolean(s.justWrite[projectId]));
  const choosing = (brief.stage === "angle" || brief.stage === "format") && !(brief.angle && brief.format && brief.hook);
  const after = STAGES[STAGES.indexOf(brief.stage) + 1];
  return (
    <nav className="cb-s3-strip" aria-label={t("Stages")} data-testid="stage-strip" data-stage={brief.stage}>
      <ol>
        {STAGES.map((stage) => {
          const current = brief.stage === stage;
          const done = !current && stageDone(brief, stage);
          return (
            <li key={stage}>
              <button type="button" data-testid={`stage-${stage}`} data-current={current || undefined} data-done={done || undefined}
                aria-current={current ? "step" : undefined} disabled={!done || running}
                title={done ? t("Go back to {stage}", { stage: t(STAGE_NAMES[stage]) }) : t(STAGE_NAMES[stage])}
                onClick={() => void goToStage(stage)}>
                <span className="cb-path-piece" aria-hidden /><span className="sr-only">{t(STAGE_NAMES[stage])}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <span className="cb-path-now" aria-hidden><b>{t(STAGE_NAMES[brief.stage])}</b>{after && <><ChevronRight />{t(STAGE_NAMES[after])}</>}</span>
      {brief.stage === "shots" && <SeeItAsVideo />}
      {choosing && !skipping && (
        <button type="button" className="cb-chip-s2" data-quiet data-testid="just-write-it" disabled={running} onClick={() => void justWriteIt()}>{t(JUST_WRITE_IT)}</button>
      )}
    </nav>
  );
}

/** Changing an answer (prompt 24): the pick runs through this, which first takes the chat back to before it. */
type Repick = (act: () => void | Promise<void>) => void;
const pickVia = (onPick: Repick | undefined, act: () => void | Promise<void>) => (onPick ? onPick(act) : void act());

function AngleOffer({ offer, reopened, onPick }: { offer: Extract<BriefOffer, { kind: "angles" }>; reopened?: boolean; onPick?: Repick }) {
  const t = useT();
  const running = usePanel((s) => Boolean(s.running()));
  const open = offer.picked === undefined || Boolean(reopened);
  return (
    <li className="cb-s3-offer" data-testid="angle-offer" data-offer-id={offer.id} data-open={open || undefined}>
      <p className="sr-only">{t("Which way in?")}</p>
      <div className="cb-s3-cards">
        {offer.cards.map((card, i) => (
          <button key={i} type="button" className="cb-s3-card" data-testid="angle-card" data-picked={offer.picked === i || undefined}
            title={card.why} disabled={!open || running} onClick={() => pickVia(onPick, () => pickAngle(offer, i))}>
            <span className="cb-s3-num" aria-hidden>{i + 1}</span>
            <strong>{card.title}</strong>
            <span className="sr-only">{card.why}</span>
          </button>
        ))}
      </div>
      {open && (
        <div className="cb-s3-under">
          <button type="button" className="cb-chip-s2" data-testid="angle-mix" disabled={running} onClick={() => pickVia(onPick, () => mixAngles(offer))}>{t("Mix them")}</button>
          <button type="button" className="cb-chip-s2" data-quiet data-testid="angle-else" disabled={running} onClick={() => {
            useScriptUi.getState().pickOffer(offer.id, "else");
            document.querySelector<HTMLTextAreaElement>(".cb-s2-chat textarea")?.focus();
          }}>{t("Something else")}</button>
        </div>
      )}
    </li>
  );
}

/** A studied reel's number for a card: views when Instagram gave them, else likes. */
function reelNumber(reel: NonNullable<FormatCard["reel"]>, t: ReturnType<typeof useT>): string {
  if (reel.views !== null) return t("{count} views", { count: compact(reel.views) });
  if (reel.likes !== null) return t("{count} likes", { count: compact(reel.likes) });
  return "";
}

function ReelThumb({ reel }: { reel: NonNullable<FormatCard["reel"]> }) {
  const t = useT();
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true;
    igThumb(reel.thumb).then((url) => live && setSrc(url), () => undefined);
    return () => { live = false; };
  }, [reel.thumb]);
  return (
    <button type="button" className="cb-s3-reelthumb" data-testid="format-reel-thumb" aria-label={t("Open @{handle}'s reel", { handle: reel.handle })}
      onClick={() => openInstagramLink(`https://www.instagram.com/reel/${reel.code}/`)}>
      {src ? <img src={src} alt="" /> : null}
    </button>
  );
}

function sourceWords(card: FormatCard, t: ReturnType<typeof useT>): React.ReactNode {
  if (card.reel) {
    const number = reelNumber(card.reel, t);
    if (card.reel.mine) return card.reel.best && number ? t("like your reel (your best: {number})", { number }) : number ? t("like your reel ({number})", { number }) : t("like your reel");
    return number ? t("like @{handle}'s reel ({number})", { handle: card.reel.handle, number }) : t("like @{handle}'s reel", { handle: card.reel.handle });
  }
  if (card.source === "past-video" && card.sourceName) return <>{card.last ? t("like your last video") : t("like your video")} <em>{card.sourceName}</em></>;
  if (card.source === "inspiration") return card.sourceName ? <>{t("from your inspiration board")}: <em>{card.sourceName}</em></> : t("from your inspiration board");
  return t("a common format");
}

function FormatCardView({ offer, card, index, open, onPick }: { offer: BriefOffer; card: FormatCard; index: number; open: boolean; onPick?: Repick }) {
  const t = useT();
  const running = usePanel((s) => Boolean(s.running()));
  const [hook, setHook] = useState(card.hook);
  const box = useRef<HTMLTextAreaElement>(null);
  const [own, setOwn] = useState(false);
  useEffect(() => { if (own) box.current?.focus(); }, [own]);
  return (
    <div className="cb-s3-card cb-s3-fcard" data-testid="format-card" data-picked={offer.picked === index || undefined} data-usual={card.usual || undefined} title={card.why}>
      <div className="cb-s3-fhead">
        <strong>{card.format}</strong>
        {card.usual && !card.reel?.mine && <span className="cb-s3-tag" data-testid="format-usual">{t("your usual")}</span>}
        {card.last && !card.usual && !card.reel?.mine && <span className={card.source === "past-video" ? "sr-only" : "cb-s3-tag"} data-testid="format-last">{t("your last one")}</span>}
        <span className="cb-sp" />
        <span className="cb-s2-muted" data-testid="format-length">{card.length}</span>
      </div>
      <label className="cb-s3-hook">
        <span className="sr-only">{t("Hook")}</span>
        <textarea ref={box} data-testid="format-hook" value={hook} rows={2} disabled={!open} placeholder={t("Write my own hook")}
          onChange={(event) => setHook(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
      </label>
      {card.why && <span className="sr-only">{card.why}</span>}
      <span className={card.source === "common" ? "sr-only" : "cb-s3-source"} data-testid="format-source" data-source={card.source}>{card.reel && <ReelThumb reel={card.reel} />}{sourceWords(card, t)}</span>
      {open && (
        <div className="cb-s3-under">
          <button type="button" className="cb-chip-s2" data-testid="format-pick" disabled={running || !hook.trim()} onClick={() => pickVia(onPick, () => pickFormat(offer, index, hook))}>{t("Use this")}</button>
          <button type="button" className="cb-chip-s2" data-quiet data-testid="format-own-hook" aria-label={t("Write my own hook")} title={t("Write my own hook")} onClick={() => { setHook(""); setOwn(true); }}><Pencil aria-hidden /></button>
          <button type="button" className="cb-chip-s2" data-quiet data-testid="format-more-hooks" aria-label={t("3 more hooks")} title={t("3 more hooks")} disabled={running} onClick={() => moreHooks(card)}><RefreshCw aria-hidden /></button>
        </div>
      )}
    </div>
  );
}

function FormatOffer({ offer, reopened, onPick }: { offer: Extract<BriefOffer, { kind: "formats" }>; reopened?: boolean; onPick?: Repick }) {
  const t = useT();
  const open = offer.picked === undefined || Boolean(reopened);
  return (
    <li className="cb-s3-offer" data-testid="format-offer" data-offer-id={offer.id} data-open={open || undefined}>
      <p className="sr-only">{t("Which format, and which hook?")}</p>
      <div className="cb-s3-cards">
        {offer.cards.map((card, i) => <FormatCardView key={`${offer.id}-${i}`} offer={offer} card={card} index={i} open={open} onPick={onPick} />)}
      </div>
    </li>
  );
}

export function OfferCard({ offer, reopened, onPick }: { offer: BriefOffer; reopened?: boolean; onPick?: Repick }) {
  return offer.kind === "angles" ? <AngleOffer offer={offer} reopened={reopened} onPick={onPick} /> : <FormatOffer offer={offer} reopened={reopened} onPick={onPick} />;
}

/** "Rewrite the script for the new format?" Rewrite / Keep my lines. */
export function RewriteAskCard() {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const ask = useScriptUi((s) => s.rewriteAsk);
  if (!ask || ask.projectId !== projectId) return null;
  return (
    <div className="cb-s3-rewrite" role="alertdialog" aria-label={t("Rewrite the script?")} data-testid="rewrite-ask">
      <p>{ask.field === "angle" ? t("Rewrite the script for the new angle?") : t("Rewrite the script for the new format?")}</p>
      <div className="cb-s3-under">
        <button type="button" className="cb-chip-s2" data-testid="rewrite-yes" onClick={() => void answerRewrite(true)}>{t("Rewrite")}</button>
        <button type="button" className="cb-chip-s2" data-quiet data-testid="rewrite-keep" onClick={() => void answerRewrite(false)}>{t("Keep my lines")}</button>
      </div>
    </div>
  );
}

function BriefRow({ field, brief }: { field: BriefField; brief: PlanBrief }) {
  const t = useT();
  const line = brief[field];
  const [editing, setEditing] = useState(false);
  const [words, setWords] = useState(line?.text ?? "");
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (!editing) setWords(line?.text ?? ""); }, [line?.text, editing]);
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  const stage = stageOfField(field);
  const canGo = brief.stage !== stage && stageDone(brief, stage);
  const save = () => { setEditing(false); void editBriefLine(field, words); };
  return (
    <div className="cb-s3-brow" data-testid={`brief-${field}`} data-by={line?.by}>
      <button type="button" className="cb-s3-blabel" data-testid={`brief-go-${field}`} disabled={!canGo}
        title={canGo ? t("Go back to {stage}", { stage: t(STAGE_NAMES[stage]) }) : undefined} onClick={() => void goToStage(stage)}>{t(FIELD_NAMES[field])}</button>
      {editing ? (
        <textarea ref={input} className="cb-s3-bedit" data-testid={`brief-edit-${field}`} value={words} rows={2} aria-label={t(FIELD_NAMES[field])}
          onChange={(event) => setWords(event.target.value)} onBlur={save}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); save(); }
            if (event.key === "Escape") { setWords(line?.text ?? ""); setEditing(false); }
          }} />
      ) : (
        <button type="button" className="cb-s3-btext" data-testid={`brief-text-${field}`} data-empty={!line || undefined} onClick={() => setEditing(true)} aria-label={t("Edit the {field}", { field: t(FIELD_NAMES[field]).toLowerCase() })}>
          {line ? line.text : <><span className="cb-s2-muted" aria-hidden>…</span><span className="sr-only">{t("Not chosen yet")}</span></>}
          {line?.by === "claude" && <span className="cb-s3-tag" data-testid="claudes-pick">{t("Cobble's pick")}</span>}
        </button>
      )}
    </div>
  );
}

/** The brief above the script: Story, Angle, Format, Hook, each editable and a way back to its stage. */
export function BriefBlock({ brief }: { brief: PlanBrief }) {
  const t = useT();
  // Once there is a script the brief is one line, its angle; the rest is a tap away.
  const written = useProjectStore((s) => (s.project.videoPlan?.plan.lines ?? []).some((l) => l.text.trim()));
  const [open, setOpen] = useState(false);
  const folded = written && !open;
  return (
    <section className="cb-s3-brief" data-testid="brief" data-folded={folded || undefined} aria-label={t("Brief")}>
      {written && (
        <button type="button" className="cb-s3-bfold" data-testid="brief-open" aria-expanded={open} onClick={() => setOpen((on) => !on)}>
          <ChevronDown aria-hidden /><span className="sr-only">{t("Brief")}</span><span className="cb-s3-bone" data-own>{(brief.angle ?? brief.story ?? brief.hook)?.text}</span>
        </button>
      )}
      {!folded && BRIEF_FIELDS.map((field) => <BriefRow key={field} field={field} brief={brief} />)}
      <RewriteAskCard />
    </section>
  );
}
