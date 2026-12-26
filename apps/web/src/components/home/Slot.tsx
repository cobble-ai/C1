/**
 * What stands around Home's box (prompt 30): the one big question above it, and under it either the rows to answer or,
 * after a tap on one, its kinds of answer and how that reel went.
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Eye, Film, MessageSquare, Sun, User, Wrench, X, Zap, type LucideIcon } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { inspirationOf } from "../../services/buddy/buddy-run";
import type { RowMark } from "../../services/buddy/open-questions";
import type { Row, RowFrom } from "../../services/buddy/rows";
import { IgImage } from "../editor/IgImage";
import type { HomeRows } from "./use-rows";

const SIZES = [36, 32, 28, 26];

/** The only big words on Home: a question, on one line, as big as fits. */
export function Question({ id, children }: { id: string; children: string }) {
  const at = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const fit = () => {
      const el = at.current;
      if (!el) return;
      el.style.whiteSpace = "nowrap";
      const size = SIZES.find((px) => { el.style.fontSize = `${px}px`; return el.scrollWidth <= el.clientWidth; });
      if (!size) el.style.whiteSpace = "";
    };
    fit();
    window.addEventListener("resize", fit);
    void document.fonts?.ready.then(fit);
    return () => window.removeEventListener("resize", fit);
  }, [children]);
  return <h1 ref={at} id={id} className="cb-ask" data-testid="home-question" aria-live="polite">{children}</h1>;
}

const MARKS: Record<RowMark, LucideIcon> = { zap: Zap, chat: MessageSquare, person: User, sun: Sun, eye: Eye, wrench: Wrench };

/** Where a row came from, in two or three quiet words. */
export function fromWords(from: RowFrom, t: (source: string, vars?: Record<string, string>) => string): string {
  switch (from?.kind) {
    case "reel": return `@${from.handle}`;
    case "viewers": return t("Asked under @{handle}", { handle: from.handle });
    case "person": return t("You mentioned them");
    case "said": return t("You mentioned this");
    case "video": return t("From your video");
    case "saved": return t("You saved them");
    case "web": return from.host;
    default: return "";
  }
}

/** A double click on ✕ must not land on the row that just took its place. */
const SETTLE_MS = 600;

export function Rows({ home, locked, onAsk }: { home: HomeRows; locked: boolean; onAsk: (row: Row) => void }) {
  const t = useT();
  const changed = useRef(0);
  const settled = () => Date.now() - changed.current > SETTLE_MS;
  const change = (work: () => void) => () => { if (!settled()) return; changed.current = Date.now(); work(); };
  return (
    <section className="cb-rows" aria-labelledby="home-stuck" data-testid="home-rows">
      <div className="cb-rows-top">
        <h2 id="home-stuck" className="cb-lab">{t("Stuck? Answer one of these")}</h2>
        <span role="status" className="cb-lab" data-testid="rows-status">{home.thinking ? t("Thinking of more…") : home.problem && t(home.problem)}</span>
        <button type="button" className="cb-tap" data-quiet data-fresh={home.fresh || undefined} data-testid="rows-new" onClick={change(home.newOnes)}>{t("New ones")}</button>
      </div>
      <ul>
        {home.rows.map((row, index) => {
          const Mark = MARKS[row.mark];
          return (
            <li key={index} className="cb-asks" data-testid="home-row" data-key={row.key} data-life={row.life || undefined}>
              <button type="button" className="cb-asks-ask" data-testid="row-ask" disabled={locked} onClick={() => { if (settled()) onAsk(row); }}>
                <IgImage url={row.from?.kind === "reel" ? row.from.thumb : undefined} className="cb-asks-pic">{row.from?.kind === "reel" || row.from?.kind === "video" ? <Film /> : <Mark />}</IgImage>
                <span className="cb-asks-words" data-testid="row-question">{row.question}</span>
                <small data-own>{fromWords(row.from, t)}</small>
              </button>
              <button type="button" className="cb-round cb-asks-no" data-testid="row-no" aria-label={t("Not this one: {question}", { question: row.question })} title={t("Not this one")} onClick={change(() => home.no(row))}><X aria-hidden /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How the reel behind a question went: its picture and three beats of a word or three. No sentences. */
function ReelCard({ row }: { row: Row }): ReactNode {
  const t = useT();
  const source = row.idea?.sources.find((one) => one.kind === "reel");
  if (source?.kind !== "reel") return row.because ? <p className="cb-lab cb-because" data-testid="slot-because" data-own>{row.because}</p> : null;
  const reel = inspirationOf(source.id);
  const thumb = reel?.source?.thumb;
  const beats = reel?.beats?.slice(0, 3) ?? [];
  return (
    <section className="cb-went" data-testid="reel-card" aria-label={t("How @{handle}'s went", { handle: source.handle })}>
      <a href={source.url} target="_blank" rel="noopener noreferrer" aria-label={t("Watch it on Instagram")} title={t("Watch it on Instagram")}>
        <IgImage url={thumb} className="cb-went-pic"><Film /></IgImage>
      </a>
      <div>
        <p className="cb-lab">{beats.length ? t("How @{handle}'s went", { handle: source.handle }) : t("From @{handle}'s reel", { handle: source.handle })}</p>
        {beats.length > 0 && <ol>{beats.map((beat) => <li key={beat.at} data-testid="reel-beat">{beat.what}</li>)}</ol>}
      </div>
    </section>
  );
}

export function Answers({ row, locked, onTap, onElse }: { row: Row; locked: boolean; onTap: (answer: string) => void; onElse: () => void }) {
  const t = useT();
  return (
    <div className="cb-answers" data-testid="home-answers" data-slot>
      <div className="cb-taps">
        {row.taps.slice(0, 3).map((tap) => <button key={tap} type="button" className="cb-tap" data-testid="slot-tap" disabled={locked} onClick={() => onTap(tap)}>{row.idea ? tap : t(tap)}</button>)}
        <button type="button" className="cb-tap" data-quiet data-testid="slot-else" disabled={locked} onClick={onElse}>{t("Ask me something else")}</button>
      </div>
      <ReelCard row={row} />
    </div>
  );
}

/** What the box suggests for a question. Never an answer of theirs. */
export function hintFor(question: string, t: (source: string) => string): string {
  return /^who\b/i.test(question) ? t("Type a name, or just “my flatmate”") : t("A few words is enough");
}

