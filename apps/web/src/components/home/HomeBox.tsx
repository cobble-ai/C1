/**
 * The one box on Home (prompt 30): whatever the big question above it is, this is where the answer goes. Everything else
 * a video can start from is behind “+”. Clips dropped anywhere on Home start a video too.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUp, Clapperboard, Plus, X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { heard } from "../../services/cobble-state";
import { useAway } from "../../hooks/use-away";
import { focusInside } from "../../utils/focus-inside";

export interface Starts {
  locked: boolean;
  /** “Starting…”, while it starts. */
  starting: string;
  /** A new video with nothing in it yet. */
  nothing?: () => void;
  newVideo?: () => void;
  footage?: (files: File[]) => void;
  blank: () => void;
  sample?: () => void;
}

const MEDIA = "video/*,audio/*,image/*";

export function HomeBox({ starts, box, labelledBy, placeholder, answering, note, onSend, onBack }: {
  starts: Starts;
  box: RefObject<HTMLTextAreaElement | null>;
  labelledBy: string;
  placeholder: string;
  /** The row whose question it answers. Its words are kept apart from what was typed at rest. */
  answering?: string;
  /** What just happened, in a few words. */
  note: string;
  onSend: (words: string, files: File[]) => void;
  onBack: () => void;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState("");
  const menu = useAway(open, () => setOpen(false));
  const clips = useRef<HTMLInputElement>(null);
  const pictures = useRef<HTMLInputElement>(null);
  useEffect(() => { setAnswer(""); setHint(""); }, [answering]);
  const value = answering ? answer : text;
  const set = (next: string) => { heard(next); (answering ? setAnswer : setText)(next); };
  const attach = !answering;
  const ready = !starts.locked && (value.trim() !== "" || (attach && files.length > 0));
  const send = () => {
    if (!ready) return;
    heard("");
    onSend(value.trim(), attach ? files : []);
    if (!answering) { setText(""); setFiles([]); }
  };
  const pick = (work?: () => void) => () => { setOpen(false); work?.(); };
  const type = (words: string) => pick(() => { onBack(); setHint(words); box.current?.focus(); });
  const add = (picked: File[]) => { onBack(); setFiles((had) => [...had, ...picked].slice(0, 6)); box.current?.focus(); };
  const item = (testId: string, label: string, work: () => void) => <li key={testId} role="none"><button type="button" role="menuitem" data-testid={testId} onClick={work}>{label}</button></li>;
  return (
    <form className="cb-box" onMouseDown={focusInside} data-testid="home-start" data-answering={answering ? true : undefined} onSubmit={(event) => { event.preventDefault(); send(); }}>
      <textarea
        ref={box}
        rows={2}
        value={value}
        data-testid="home-words"
        aria-labelledby={labelledBy}
        placeholder={hint || placeholder}
        onChange={(event) => set(event.target.value)}
        onPaste={(event) => { const pasted = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/")); if (pasted.length && attach) { event.preventDefault(); add(pasted); } }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
        }}
      />
      {attach && files.length > 0 && (
        <ul className="cb-box-files" data-testid="home-attached">
          {files.map((file, index) => <li key={`${file.name}${index}`}><span data-own>{file.name}</span><button type="button" className="cb-round" aria-label={t("Remove {name}", { name: file.name })} onClick={() => setFiles((had) => had.filter((_, at) => at !== index))}><X aria-hidden /></button></li>)}
        </ul>
      )}
      <div className="cb-box-row">
        <div className="cb-hm" ref={menu}>
          <button type="button" className="cb-round" data-testid="home-more" aria-haspopup="menu" aria-expanded={open} aria-label={t("Add a script, a link or pictures")} title={t("Add a script, a link or pictures")} disabled={starts.locked} onClick={() => setOpen((on) => !on)}><Plus aria-hidden /></button>
          {open && (
            <ul className="cb-hm-list" role="menu" data-from="left">
              {answering && item("home-back", t("Back to the start"), pick(onBack))}
              {item("home-script", t("A script"), type(t("Paste your script")))}
              {item("home-link", t("A link"), type(t("Paste a link")))}
              {item("home-pictures", t("Pictures"), pick(() => pictures.current?.click()))}
              {starts.footage && item("home-choose", t("Clips"), pick(() => clips.current?.click()))}
              <li role="none"><hr /></li>
              {starts.nothing && item("home-nothing", t("Start with nothing"), pick(starts.nothing))}
              {item("home-new", t("Blank editor"), pick(starts.blank))}
              {starts.sample && item("home-sample", t("Sample shoot"), pick(starts.sample))}
            </ul>
          )}
          <input ref={pictures} data-testid="home-picture-files" type="file" multiple accept="image/*" hidden onChange={(event) => { const picked = [...(event.target.files ?? [])]; event.target.value = ""; if (picked.length) add(picked); }} />
          {starts.footage && <input ref={clips} data-testid="home-files" type="file" multiple accept={MEDIA} hidden onChange={(event) => { const picked = [...(event.target.files ?? [])]; event.target.value = ""; starts.footage?.(picked); }} />}
        </div>
        {!answering && starts.newVideo && <button type="button" className="cb-tap" data-testid="home-new-video" disabled={starts.locked} onClick={starts.newVideo}><Clapperboard aria-hidden />{t("I've filmed it")}</button>}
        <span role="status" className="cb-box-note" data-testid="home-note">{starts.starting || note}</span>
        <button type="submit" className="cb-round cb-main" data-testid="home-plan-video" data-main aria-label={t("Send")} title={t("Send")} disabled={!ready}><ArrowUp aria-hidden /></button>
      </div>
    </form>
  );
}
