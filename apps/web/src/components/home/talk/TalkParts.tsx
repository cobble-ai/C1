/** The pieces of Cobble's line that all three Home versions share: the words, where an idea came from, and the taps. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Film, Keyboard, Quote, Globe } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { creatorReels, useBuddy } from "../../../services/buddy/buddy-api";
import { inspirationOf } from "../../../services/buddy/buddy-run";
import type { Idea, IdeaSource } from "../../../services/buddy/ideas";
import { readNudge, writeNudge } from "../../../services/buddy/nudge";
import { betterText, nudgeText, sourceText } from "../../../services/buddy/sources";
import { answerBeat, askIdea, askMeSomething, isYou, moreLike, notThat, planBeat, skipBeat, useTalk, type Beat } from "../../../services/buddy/talk";
import { RestartLine } from "../../editor/AgentPanel";
import { IgImage } from "../../editor/IgImage";
import { openSetup } from "../ConnectionPill";

/** Closes on Escape, or a press anywhere else. */
export function useAway(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); close(); } };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", press, true); window.removeEventListener("keydown", key, true); };
  }, [open, close]);
  return box;
}

function SourceMark({ source }: { source: IdeaSource }) {
  if (source.kind === "reel" || source.kind === "questions") {
    const thumb = inspirationOf(source.id)?.source?.thumb;
    return <>{thumb ? <IgImage url={thumb} className="cb-source-thumb" /> : <Film aria-hidden />}<span data-own>@{source.handle}</span></>;
  }
  if (source.kind === "memory") return <><Quote aria-hidden /><span data-own className="cb-source-words">{source.text.includes("?") ? source.text.replace(/^.*\?\s*/, "") : source.text}</span></>;
  if (source.kind === "video") return <><Film aria-hidden /><span data-own className="cb-source-words">{source.name}</span></>;
  return <><Globe aria-hidden /><span data-own>{source.host}</span></>;
}

/** Where the idea came from: a thumbnail and "@handle", or their own words. A tap shows the rest. */
export function SourceChip({ idea }: { idea: Idea }) {
  const t = useT();
  const { locale } = useLanguage();
  const [open, setOpen] = useState(false);
  const box = useAway(open, () => setOpen(false));
  // A creator is a picture; their own words are the next best.
  const first = idea.sources.find((source) => source.kind === "reel" || source.kind === "questions") ?? idea.sources[0];
  const more = idea.sources.length - 1;
  return (
    <div className="cb-source" ref={box}>
      <button type="button" className="cb-source-chip" data-testid="idea-source-chip" aria-expanded={open} aria-label={t("Where this came from: {source}", { source: sourceText(first, t, Date.now(), locale) })} onClick={() => setOpen((on) => !on)}>
        <SourceMark source={first} />{more > 0 && <span aria-hidden>+{more}</span>}
      </button>
      {open && (
        <div className="cb-source-more" role="group" aria-label={t("Where it came from")} data-testid="idea-sources">
          <ul>
            {idea.sources.map((source) => {
              const url = source.kind === "web" ? source.id : source.kind === "reel" || source.kind === "questions" ? source.url : "";
              const text = sourceText(source, t, Date.now(), locale);
              return <li key={`${source.kind}:${source.id}`} data-testid="idea-source" data-kind={source.kind}>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{text}</a> : text}</li>;
            })}
          </ul>
          <p data-testid="idea-why">{idea.why}</p>
        </div>
      )}
    </div>
  );
}

/** Cobble's words for the beat, 20 at most. */
export function BeatWords({ beat, reply }: { beat: Beat; reply: string }): ReactNode {
  const t = useT();
  const line = beat.kind === "idea" ? beat.idea.idea
    : beat.kind === "ask" ? t(beat.question)
      : beat.kind === "is-you" ? t("Is @{handle} you?", { handle: beat.handle })
        : beat.kind === "nudge" ? nudgeText(beat.nudge, t)
          : beat.kind === "connect" ? t("Connect Claude and I'll have ideas.")
            : beat.kind === "again" ? t("I got stuck on that.")
              : beat.kind === "thinking" ? "" : reply ? "" : beat.known ? t("Want an idea?") : t("I don't know you yet.");
  return (
    <div className="cb-says" data-testid="cobble-says" data-beat={beat.kind} aria-live="polite">
      {(reply || beat.kind === "idea") && <p className="cb-says-reply" data-testid="cobble-reply">{reply ? t(reply) : t("How about this?")}</p>}
      {line && <p className={beat.kind === "idea" ? "cb-says-idea" : "cb-says-line"} data-testid={beat.kind === "idea" ? "idea-words" : beat.kind === "ask" ? "talk-question" : "talk-line"}>{line}</p>}
    </div>
  );
}

/** What the person can say back: two or three taps, and always "Type it". */
export function BeatTaps({ beat, behind, onType, main }: { beat: Beat; behind: boolean; onType?: () => void; /** This view's one orange is here. */ main?: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = (work: () => Promise<unknown> | void) => () => {
    setBusy(true);
    setError("");
    void Promise.resolve().then(work).catch(() => setError(t("That did not work. Try again."))).finally(() => setBusy(false));
  };
  const tap = (label: string, testId: string, work: () => Promise<unknown> | void, props: { solid?: boolean; quiet?: boolean; own?: boolean } = {}) => (
    <button key={testId + label} type="button" className={`cb-tap${props.solid && main ? " cb-main" : ""}`} data-quiet={props.quiet || undefined} data-first={props.solid || undefined} data-testid={testId} disabled={busy} onClick={act(work)}>{label}</button>
  );
  const type = onType && <button key="type" type="button" className="cb-tap" data-icon data-testid="talk-type" aria-label={t("Type it")} title={t("Type it")} onClick={onType}><Keyboard aria-hidden /></button>;
  if (behind && beat.kind !== "idea") return <RestartLine />;
  let taps: ReactNode[] = [];
  if (beat.kind === "idea") taps = [
    tap(t("Plan it"), "idea-plan", () => planBeat(beat.idea.id), { solid: true }),
    tap(t("More like that"), "idea-more", () => moreLike(beat.idea.id)),
    tap(t("Not that"), "idea-not", () => notThat(beat.idea.id)), type,
  ];
  else if (beat.kind === "ask") taps = [
    ...beat.answers.map((answer) => tap(t(answer), "talk-answer", () => answerBeat(beat, t(answer)))), type,
    tap(t("Skip"), "talk-skip", () => skipBeat(beat), { quiet: true }),
  ];
  else if (beat.kind === "is-you") taps = [
    tap(t("Yes"), "is-you-yes", () => isYou(beat.handle, true)), tap(t("No"), "is-you-no", () => isYou(beat.handle, false)), type,
  ];
  else if (beat.kind === "nudge") {
    const { nudge } = beat;
    const close = () => { writeNudge({ ...readNudge(), closed: true }); };
    const reel = nudge.kind === "reels" ? creatorReels(useBuddy.getState()).find((one) => one.fresh && one.handle === nudge.handle) : undefined;
    taps = [
      tap(nudge.kind === "reels" ? t("An idea from it") : t("Give me an idea"), "nudge-idea", () => { close(); return askIdea(reel); }),
      reel && <a key="open" className="cb-tap" data-testid="nudge-open" href={reel.url} target="_blank" rel="noopener noreferrer" title={betterText(reel, creatorReels(), t)}>{t("Watch it")}</a>,
      tap(t("Skip"), "nudge-close", () => { close(); return skipBeat(beat); }, { quiet: true }),
    ];
  } else if (beat.kind === "connect") taps = [tap(t("Connect"), "talk-connect", openSetup), type];
  else if (beat.kind === "again") taps = [tap(t("Try again"), "talk-again", () => useTalk.getState().failed?.()), tap(t("Leave it"), "talk-leave", () => useTalk.setState({ failed: null }), { quiet: true })];
  else if (beat.kind === "rest") taps = [
    ...(beat.known ? [tap(t("Give me an idea"), "talk-idea", () => askIdea())] : []),
    tap(t("Ask me something"), "talk-ask-me", askMeSomething), type,
  ];
  return (
    <>
      <div className="cb-taps" role="group" aria-label={t("Answer Cobble")}>{taps}</div>
      {error && <p role="alert" className="cb-home-error">{error}</p>}
    </>
  );
}
