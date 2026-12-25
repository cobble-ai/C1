/**
 * Where a video starts: say what happened and Cobble plans it, or bring clips. With `reply` the same box answers Cobble
 * instead. Clips dropped anywhere on Home start a video too.
 */
import { focusInside } from "../../utils/focus-inside";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowUp, Clapperboard, MoreHorizontal, X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { heard } from "../../services/cobble-state";
import { useAway } from "../../hooks/use-away";

export interface Starts {
  locked: boolean;
  /** "Starting…", while it starts. */
  starting: string;
  /** A new video to plan, with what they typed as its story when there is any. */
  plan?: (words: string) => void;
  newVideo?: () => void;
  footage?: (files: File[]) => void;
  blank: () => void;
  sample?: () => void;
}

/** The other ways to start, one tap away. */
function MoreStarts({ starts }: { starts: Starts }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useAway(open, () => setOpen(false));
  const picker = useRef<HTMLInputElement>(null);
  const pick = (work?: () => void) => () => { setOpen(false); work?.(); };
  return (
    <div className="cb-hm" ref={box}>
      <button type="button" className="cb-round" data-testid="home-more" aria-haspopup="menu" aria-expanded={open} aria-label={t("Other ways to start")} title={t("Other ways to start")} disabled={starts.locked} onClick={() => setOpen((on) => !on)}><MoreHorizontal aria-hidden /></button>
      {open && (
        <ul className="cb-hm-list" role="menu" data-from="left">
          {starts.footage && <li role="none"><button type="button" role="menuitem" data-testid="home-choose" onClick={pick(() => picker.current?.click())}>{t("Choose clips")}</button></li>}
          <li role="none"><button type="button" role="menuitem" data-testid="home-new" onClick={pick(starts.blank)}>{t("Blank editor")}</button></li>
          {starts.sample && <li role="none"><button type="button" role="menuitem" data-testid="home-sample" onClick={pick(starts.sample)}>{t("Try the sample shoot")}</button></li>}
        </ul>
      )}
      {starts.footage && <input ref={picker} data-testid="home-files" type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(event) => { starts.footage?.([...(event.target.files ?? [])]); event.target.value = ""; }} />}
    </div>
  );
}

export function StartBox({ starts, reply, box, children, rows = 2, words = true, asked = false }: {
  starts: Starts;
  /** The box answers Cobble: what is sent, and how to go back. */
  reply?: { ask: string; send: (text: string) => void; close: () => void };
  box?: RefObject<HTMLTextAreaElement>;
  /** On its top edge: Cobble. */
  children?: ReactNode;
  rows?: number;
  /** Without words it is only the ways to start: Cobble's own box, beside it, takes the words (Home 2). */
  words?: boolean;
  /** Cobble is asking something under it: one question at a time, so the box doesn't ask one too. */
  asked?: boolean;
}) {
  const t = useT();
  const own = useRef<HTMLTextAreaElement>(null);
  const area = box ?? own;
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState("");
  const value = reply ? answer : text;
  const set = (next: string) => { heard(next); (reply ? setAnswer : setText)(next); };
  useEffect(() => { if (reply) area.current?.focus(); else setAnswer(""); }, [Boolean(reply)]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = () => {
    const words = value.trim();
    heard("");
    if (!reply) { if (!starts.locked) starts.plan?.(words); return; }
    if (!words) return;
    setAnswer("");
    reply.send(words);
  };
  return (
    <form className="cb-box" onMouseDown={focusInside} data-testid="home-start" data-reply={reply ? true : undefined} onSubmit={(event) => { event.preventDefault(); send(); }}>
      {children}
      {(words || reply) && <textarea
        ref={area}
        rows={rows}
        value={value}
        data-testid={reply ? "talk-input" : "home-words"}
        aria-label={reply ? reply.ask : t("What are we making?")}
        placeholder={reply ? reply.ask : asked ? t("Or type an idea") : t("What are we making?")}
        onChange={(event) => set(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (value.trim()) send(); }
          if (event.key === "Escape" && reply) { event.stopPropagation(); reply.close(); }
        }}
      />}
      <div className="cb-box-row">
        {reply ? (
          <button type="button" className="cb-round" data-testid="talk-close" aria-label={t("Stop answering")} title={t("Stop answering")} onClick={reply.close}><X aria-hidden /></button>
        ) : <>
          <MoreStarts starts={starts} />
          <button type="button" className="cb-tap" data-testid="home-new-video" disabled={starts.locked || !starts.newVideo} onClick={starts.newVideo}><Clapperboard aria-hidden />{t("I've filmed it")}</button>
        </>}
        <span className="cb-home-grow" />
        {starts.starting ? <span role="status" className="cb-home-quiet">{starts.starting}</span>
          : reply ? <button type="submit" className="cb-round cb-main" data-testid="talk-send" aria-label={t("Send")} disabled={!answer.trim()}><ArrowUp aria-hidden /></button>
            : <button type="submit" className="cb-tap cb-main" data-testid="home-plan-video" data-main disabled={starts.locked || !starts.plan}>{t("Plan a video")}</button>}
      </div>
    </form>
  );
}
