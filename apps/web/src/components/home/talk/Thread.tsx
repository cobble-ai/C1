/** Home 2, "Messages": the back and forth is a conversation beside the videos, with its own box. */
import { focusInside } from "../../../utils/focus-inside";
import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { heard } from "../../../services/cobble-state";
import { useTalk } from "../../../services/buddy/talk";
import { Cobble } from "../../brand/Cobble";
import { BeatTaps, BeatWords, SourceChip } from "./TalkParts";
import type { TalkBeat } from "./use-talk-beat";

export function Thread({ talk, say }: { talk: TalkBeat; say: (text: string) => void }) {
  const t = useT();
  const turns = useTalk((state) => state.turns);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const { beat } = talk;
  // What Cobble says now is drawn at the end, once: not again as an earlier line.
  const now = new Set([talk.reply, beat.kind === "idea" ? beat.idea.idea : ""]);
  const past = turns.filter((turn, index) => turn.who === "you" || index < turns.length - 2 || !now.has(turn.text)).slice(-8);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns.length, beat]);
  const send = () => { if (!text.trim()) return; heard(""); say(text); setText(""); };
  return (
    <aside className="cb-hthread" aria-label={t("Cobble")} data-testid="cobble-line">
      <div className="cb-hthread-turns">
        {past.map((turn) => <p key={`${turn.at}${turn.who}${turn.text}`} className="cb-hturn" data-who={turn.who} data-own={turn.who === "you" || undefined}>{turn.who === "you" ? turn.text : t(turn.text)}</p>)}
        <div className="cb-hthread-now">
          <Cobble size={56} place="home" here={talk.here} />
          <div className="cb-hthread-says">
            <BeatWords beat={beat} reply={talk.reply} />
            {beat.kind === "idea" && <SourceChip idea={beat.idea} />}
          </div>
        </div>
        <BeatTaps beat={beat} behind={talk.behind} />
        <div ref={end} />
      </div>
      <form className="cb-hthread-box" onMouseDown={focusInside} onSubmit={(event) => { event.preventDefault(); send(); }}>
        <textarea ref={box} rows={1} value={text} data-testid="talk-input" aria-label={t("Tell Cobble")} placeholder={t("Tell Cobble")} onChange={(event) => { heard(event.target.value); setText(event.target.value); }}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} />
        <button type="submit" className="cb-round" data-testid="talk-send" aria-label={t("Send")} disabled={!text.trim()}><ArrowUp aria-hidden /></button>
      </form>
    </aside>
  );
}
