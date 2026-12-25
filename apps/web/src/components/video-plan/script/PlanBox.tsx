/**
 * The one box on the Plan screen (prompt 20): the start and the chat use it, so it looks the same everywhere. Familiar
 * outside, like Claude's: the words, attachments as cards above them, and a toolbar under them (+, the style pill,
 * the mic, send). Images and videos added here (drop, +, paste) are references for Claude, never clips (part 6).
 */
import { focusInside } from "../../../utils/focus-inside";
import { ModelPill } from "./ModelPill";
import { AtMenu, MentionChips, useMentionSources } from "./AtMenu";
import { atQueryAt, dropAtQuery, insertMention, mentionContext, menuRows, type Mention, type MentionKind, type MenuRow } from "../../../services/mentions/mentions";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { lengthWords } from "@openreel/core";
import { ArrowUp, ChevronLeft, FileText, Film, Image as ImageIcon, LayoutGrid, Link2, Loader2, PenLine, Plus, Sparkles, Square, X } from "lucide-react";
import { createCanvas, useMyTemplates } from "../../../video-plan/canvas/canvas-store";
import { CANVAS_TEMPLATES } from "../../../video-plan/canvas/templates";
import { useT } from "@openreel/i18n/react";
import { noteSaid } from "../../../services/style-notes";
import { noteTheirWords } from "../../../services/buddy/their-words";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { useProjectStore } from "../../../stores/project-store";
import { attachmentOf, usePlanRefs, type MessageAttachment, type PlanRef } from "../../../stores/plan-refs-store";
import { addPlanFiles, isPlanMedia, referencesContext, studyRefAsInspiration } from "../../../services/plan-refs/plan-refs";
import { breakdownPrompt } from "../../../services/instagram/study";
import { agentReady } from "../../../video-plan/script-context";
import { heard } from "../../../services/cobble-state";
import { MicButton } from "./MicButton";
import { LinkCards } from "./LinkCards";
import { carded, findPastedLinks, type PastedLink } from "../../../services/links/pasted-links";
import { guessScript } from "../../../video-plan/script-detect";
import { useAsMyScript } from "../../../video-plan/own-script";
import { useSpeakingRate } from "../../../video-plan/speaking-rate-store";
import { openInstagramLink, sendLinksAsText, takeLinksAsText } from "../../../services/instagram/install";

export interface PlanBoxSend {
  text: string;
  /** "Just send the link": the links go as text, not opened in Cobble. */
  plain?: boolean;
  attachments: MessageAttachment[];
  /** Words for the agent about the attachments. */
  context: string;
}

export interface PlanBoxProps {
  variant: "start" | "chat";
  placeholder: string;
  label: string;
  /** Send the message. Return false when it could not be sent (the box keeps it). */
  onSend: (message: PlanBoxSend) => boolean | Promise<boolean>;
  /** Text to put in the box (a chip, the mic): each new n replaces what is there. */
  fill?: { text: string; n: number };
  /** In the toolbar after +: the style pill (part 5). */
  pill?: ReactNode;

  disabled?: boolean;
  testId?: string;
}

const SCRIPT_FILE = /\.(txt|md|markdown)$/i;

/** One attachment: thumbnail, name, length (videos) or what is happening, remove, and Study as inspiration. */
export function AttachmentCard({ attachment, onRemove }: { attachment: MessageAttachment; onRemove?: () => void }) {
  const t = useT();
  const ref = usePlanRefs((s) => s.refs.find((item) => item.id === attachment.id));
  const running = usePanel((s) => Boolean(s.running()));
  const [studying, setStudying] = useState(false);
  const Icon = attachment.kind === "video" ? Film : ImageIcon;
  const seconds = ref?.seconds ?? attachment.seconds;
  const study = () => {
    setStudying(true);
    void studyRefAsInspiration(attachment.id, {
      agentReady: () => agentReady() && !usePanel.getState().running(),
      askAgent: (items) => usePanel.getState().send(breakdownPrompt(items)),
    }).finally(() => setStudying(false));
  };
  return (
    <li className="cb-pb-att" data-testid="plan-attachment" data-kind={attachment.kind} data-status={ref?.status}>
      <span className="cb-pb-att-thumb" aria-hidden>{ref?.thumb ? <img src={ref.thumb} alt="" /> : <Icon />}</span>
      <span className="cb-pb-att-text">
        <span className="cb-pb-att-name" title={attachment.name}>{attachment.name}</span>
        <span className="cb-pb-att-meta">
          {ref?.status === "reading" ? <><Loader2 className="cb-spin" aria-hidden />{t(ref.step ?? "Reading")}</>
            : ref?.status === "failed" ? t("Could not be read")
            : attachment.kind === "video" ? (seconds ? <span className="cb-mono">{`${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`}</span> : t("Video"))
            : t("Image")}
        </span>
        {attachment.kind === "video" && ref && (
          ref.studiedAs ? <span className="cb-pb-att-meta" data-testid="plan-attachment-studied">{t("On your inspiration board")}</span>
            : <button type="button" className="cb-pb-att-study" data-testid="plan-attachment-study" disabled={studying || running} onClick={study}>
              <Sparkles aria-hidden />{studying ? t("Studying…") : t("Study as inspiration")}
            </button>
        )}
      </span>
      {onRemove && (
        <button type="button" className="cb-pb-att-x" data-testid="plan-attachment-remove" aria-label={t("Remove {name}", { name: attachment.name })} onClick={onRemove}><X aria-hidden /></button>
      )}
    </li>
  );
}

/** The attachments on a sent message (in the chat thread). */
export function SentAttachments({ attachments }: { attachments: readonly MessageAttachment[] }) {
  if (!attachments.length) return null;
  return <ul className="cb-pb-atts cb-pb-atts-sent" data-testid="message-attachments">{attachments.map((item) => <AttachmentCard key={item.id} attachment={item} />)}</ul>;
}

/** "Looks like a script · 9 lines · about 40 s  [Use it as my script]  [Just talk about it]" (part 2). */
function ScriptBar({ lines, seconds, onUse, onTalk }: { lines: number; seconds: number; onUse: () => void; onTalk: () => void }) {
  const t = useT();
  return (
    <div className="cb-pb-scriptbar" data-testid="script-bar" role="status">
      <FileText aria-hidden />
      <span className="cb-pb-scriptbar-text"><b>{t("Looks like a script")}</b> · {t(lines === 1 ? "1 line" : "{n} lines", { n: String(lines) })} · {t("about {length}", { length: lengthWords(seconds) })}</span>
      <button type="button" className="cb-lc-btn cb-main" data-solid data-testid="script-bar-use" onClick={onUse}>{t("Use it as my script")}</button>
      <button type="button" className="cb-lc-btn" data-quiet data-testid="script-bar-talk" onClick={onTalk}>{t("Just talk about it")}</button>
    </div>
  );
}

export function PlanBox({ variant, placeholder, label, onSend, fill, pill, disabled, testId }: PlanBoxProps) {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const running = usePanel((s) => s.running());
  const draftIds = usePlanRefs((s) => s.draft);
  const refs = usePlanRefs((s) => s.refs);
  const [text, setText] = useState("");
  const [menu, setMenu] = useState(false);
  // "Make a view…" (prompt 22): the + menu shows the views to make instead of the files to add.
  const [views, setViews] = useState(false);
  const myTemplates = useMyTemplates((s) => s.templates);
  const [linkField, setLinkField] = useState(false);
  const [link, setLink] = useState("");
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const mediaPicker = useRef<HTMLInputElement>(null);
  const scriptPicker = useRef<HTMLInputElement>(null);
  const rate = useSpeakingRate();
  const links = useMemo(() => carded(findPastedLinks(text)), [text]);
  const script = useMemo(() => (links.length ? null : guessScript(text, rate)), [links.length, text, rate]);
  const attached: PlanRef[] = draftIds.map((id) => refs.find((ref) => ref.id === id)).filter((ref): ref is PlanRef => Boolean(ref));

  // @ (part 7): the word being typed, the group open in the menu, the highlighted row, and the chips picked.
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [atWord, setAtWord] = useState<{ start: number; query: string } | null>(null);
  const [atGroup, setAtGroup] = useState<MentionKind | null>(null);
  const [atActive, setAtActive] = useState(0);
  const [atClosed, setAtClosed] = useState<number | null>(null);
  const atOpen = atWord !== null && atClosed !== atWord.start;
  const sources = useMentionSources(atOpen);
  const atRows = useMemo(() => (atWord ? menuRows(sources, atGroup, atWord.query) : []), [sources, atGroup, atWord]);
  const atPickable = atRows.filter((row) => row.type !== "rule");
  const findAt = (value: string, caret: number) => {
    const found = atQueryAt(value, caret);
    setAtWord(found);
    if (!found) { setAtGroup(null); setAtClosed(null); }
    setAtActive(0);
  };
  // Where the caret goes after a pick, set as soon as the new text is in the textarea (not a frame later, when the
  // person may have typed on).
  const caretAfter = useRef<number | null>(null);
  const putCaret = (caret: number) => { caretAfter.current = caret; };
  useLayoutEffect(() => {
    const caret = caretAfter.current;
    if (caret === null || !input.current) return;
    caretAfter.current = null;
    input.current.focus();
    input.current.setSelectionRange(caret, caret);
  }, [text]);
  const pickAt = (row: MenuRow) => {
    if (!atWord) return;
    if (row.type === "group") { setAtGroup(row.kind); setAtActive(0); input.current?.focus(); return; }
    if (row.type === "upload") {
      const next = dropAtQuery(text, atWord);
      setText(next.text);
      setAtWord(null); setAtGroup(null);
      mediaPicker.current?.click();
      putCaret(next.caret);
      return;
    }
    if (row.type !== "item") return;
    const next = insertMention(text, atWord, row.item.name);
    setText(next.text);
    setMentions((was) => (was.some((m) => m.kind === row.item.kind && m.id === row.item.id) ? was : [...was, row.item]));
    setAtWord(null); setAtGroup(null);
    putCaret(next.caret);
  };
  const atKeys = (event: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!atOpen || !atWord) return false;
    const count = atPickable.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (count) setAtActive((at) => (at + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
    } else if ((event.key === "Enter" || event.key === "Tab" || (event.key === "ArrowRight" && atPickable[atActive]?.type === "group")) && count) {
      pickAt(atPickable[Math.min(atActive, count - 1)]);
    } else if (event.key === "Escape") {
      if (atGroup) setAtGroup(null); else setAtClosed(atWord.start);
    } else if ((event.key === "ArrowLeft" || event.key === "Backspace") && atGroup && !atWord.query) {
      setAtGroup(null);
      setAtActive(0);
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  };

  useEffect(() => { if (fill) { setText(fill.text); input.current?.focus(); } }, [fill]);

  const addFiles = (files: FileList | readonly File[] | null) => {
    const list = Array.from(files ?? []);
    const media = list.filter(isPlanMedia);
    const scripts = list.filter((file) => SCRIPT_FILE.test(file.name));
    if (media.length) usePlanRefs.getState().attach(addPlanFiles(media, projectId).map((ref) => ref.id));
    for (const file of scripts) void file.text().then((words) => setText((was) => (was.trim() ? `${was}\n\n${words}` : words)));
    const other = list.length - media.length - scripts.length;
    setNote(other ? t("Only images, videos and .txt or .md scripts can be added here.") : "");
  };

  const send = async (plain = false): Promise<boolean> => {
    const words = text.trim();
    if ((!words && !attached.length) || running || disabled) return false;
    const attachments = attached.map(attachmentOf);
    if (plain) sendLinksAsText();
    const context = [referencesContext(attachments), mentionContext(mentions)].filter(Boolean).join("\n");
    noteTheirWords(words);
    const ok = await onSend({ text: words || t("Here are some files."), attachments, context, ...(plain ? { plain } : {}) });
    if (plain && !ok) takeLinksAsText();
    if (ok) {
      if (words) noteSaid(words);
      setText("");
      setMentions([]);
      setAtWord(null);
      usePlanRefs.getState().clearDraft();
    }
    return ok;
  };
  const openLink = async (link: PastedLink) => {
    openInstagramLink(link.url);
    // Claude hears about it and waits; with no agent, the link has done its job once it is open.
    if (!(await send())) setText((was) => findPastedLinks(was).every((item) => item.url === link.url) && !was.replace(/\S*(?:instagram\.com|instagr\.am)\S*/gi, "").trim() ? "" : was);
  };
  const useScript = async () => {
    if (await useAsMyScript(text, rate)) setText("");
  };

  const submitLink = () => {
    const value = link.trim();
    if (!value) return;
    setText((was) => (was.trim() ? `${was.trim()} ${value}` : value));
    setLink("");
    setLinkField(false);
    input.current?.focus();
  };

  const canSend = (text.trim().length > 0 || attached.length > 0) && !running && !disabled;
  return (
    <form
      className="cb-pb"
      onMouseDown={focusInside}
      data-variant={variant}
      data-drop={dragging || undefined}
      data-testid={testId ?? "plan-box"}
      onSubmit={(event) => { event.preventDefault(); void send(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); event.stopPropagation(); setDragging(false); addFiles(event.dataTransfer.files); }}
    >
      {attached.length > 0 && (
        <ul className="cb-pb-atts" data-testid="plan-box-attachments">
          {attached.map((ref) => <AttachmentCard key={ref.id} attachment={attachmentOf(ref)} onRemove={() => usePlanRefs.getState().detach(ref.id)} />)}
        </ul>
      )}
      <MentionChips mentions={mentions} onRemove={(index) => setMentions((was) => was.filter((_, i) => i !== index))} />
      {atOpen && (
        <AtMenu rows={atRows} active={atActive} group={atGroup} onPick={pickAt} onHover={setAtActive}
          onBack={() => { setAtGroup(null); setAtActive(0); input.current?.focus(); }} />
      )}
      <textarea
        ref={input}
        data-testid={variant === "start" ? "script-start-input" : "agent-panel-input"}
        value={text}
        rows={variant === "start" ? 3 : 2}
        disabled={Boolean(running) || disabled}
        aria-label={label}
        placeholder={placeholder}
        aria-controls={atOpen ? "cb-pb-atmenu" : undefined}
        aria-activedescendant={atOpen && atPickable.length ? `cb-pb-at-${atActive}` : undefined}
        onChange={(event) => { setText(event.target.value); heard(event.target.value); findAt(event.target.value, event.target.selectionStart ?? event.target.value.length); }}
        onSelect={(event) => { const el = event.currentTarget; if (el.selectionStart === el.selectionEnd) { const found = atQueryAt(el.value, el.selectionStart ?? 0); if ((found?.start ?? null) !== (atWord?.start ?? null)) findAt(el.value, el.selectionStart ?? 0); } }}
        onBlur={() => setAtWord(null)}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData.files);
          if (files.length) { event.preventDefault(); addFiles(files); }
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.defaultPrevented) return;
          if (atKeys(event)) return;
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
        }}
      />
      <LinkCards links={links} actions={{ onOpen: (link) => void openLink(link), onPlain: () => void send(true) }} />
      {script && <ScriptBar lines={script.lines} seconds={script.seconds} onUse={() => void useScript()} onTalk={() => void send()} />}
      {note && <p className="cb-pb-note" role="status">{note}</p>}
      {linkField && (
        <div className="cb-pb-linkfield" data-testid="plan-box-linkfield">
          <Link2 aria-hidden />
          <input autoFocus value={link} placeholder={t("Paste a profile or reel link")} aria-label={t("Instagram link")}
            onChange={(event) => setLink(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") { event.preventDefault(); submitLink(); }
              if (event.key === "Escape") { event.preventDefault(); setLinkField(false); }
            }} />
          <button type="button" className="cb-pb-chipbtn" onClick={submitLink} disabled={!link.trim()}>{t("Add")}</button>
          <button type="button" className="cb-pb-icon" aria-label={t("Close")} onClick={() => setLinkField(false)}><X aria-hidden /></button>
        </div>
      )}
      <div className="cb-pb-bar">
        <span className="cb-pb-plus">
          <button type="button" className="cb-pb-icon" data-testid="plan-box-plus" aria-label={t("Add")} aria-haspopup="menu" aria-expanded={menu} onClick={() => { setViews(false); setMenu((on) => !on); }}><Plus aria-hidden /></button>
          {menu && (
            <>
              <div className="cb-pb-scrim" onClick={() => setMenu(false)} />
              <div className="cb-pb-menu" role="menu" data-testid="plan-box-menu"
                ref={(menuEl) => { menuEl?.querySelector<HTMLButtonElement>("button")?.focus(); }}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
                  const at = items.indexOf(document.activeElement as HTMLButtonElement);
                  if (event.key === "Escape") { event.preventDefault(); setMenu(false); }
                  else if (event.key === "ArrowDown") { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
                  else if (event.key === "ArrowUp") { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
                }}>
                {views ? (
                  <>
                    <button type="button" role="menuitem" data-testid="plan-box-views-back" onClick={() => setViews(false)}>
                      <ChevronLeft aria-hidden /><span><b>{t("Make a view")}</b></span>
                    </button>
                    {CANVAS_TEMPLATES.map((template) => (
                      <button key={template.id} type="button" role="menuitem" data-testid="plan-box-view" data-template={template.id} onClick={() => { setMenu(false); setViews(false); createCanvas({ template: template.id }); }}>
                        <LayoutGrid aria-hidden /><span title={t(template.description)}><b>{t(template.title)}</b></span>
                      </button>
                    ))}
                    {myTemplates.map((template) => (
                      <button key={template.id} type="button" role="menuitem" data-testid="plan-box-view" data-template={template.id} onClick={() => { setMenu(false); setViews(false); createCanvas({ template: template.id }); }}>
                        <LayoutGrid aria-hidden /><span><b>{template.title}</b></span>
                      </button>
                    ))}
                    <button type="button" role="menuitem" data-testid="plan-box-view-describe" onClick={() => { setMenu(false); setViews(false); setText(t("Make me a view of this plan: ")); window.setTimeout(() => input.current?.focus(), 0); }}>
                      <PenLine aria-hidden /><span><b>{t("Describe your own…")}</b><small>{t("Cobble makes it")}</small></span>
                    </button>
                  </>
                ) : (<>
                <button type="button" role="menuitem" data-testid="plan-box-add-media" onClick={() => { setMenu(false); mediaPicker.current?.click(); }}>
                  <ImageIcon aria-hidden /><span><b>{t("Images or videos")}</b><small>{t("To look at. Never used as clips.")}</small></span>
                </button>
                <button type="button" role="menuitem" data-testid="plan-box-add-script" onClick={() => { setMenu(false); scriptPicker.current?.click(); }}>
                  <FileText aria-hidden /><span><b>{t("Script from a file")}</b><small>{t(".txt or .md")}</small></span>
                </button>
                <button type="button" role="menuitem" data-testid="plan-box-add-link" onClick={() => { setMenu(false); setLinkField(true); }}>
                  <Link2 aria-hidden /><span><b>{t("Instagram link")}</b><small>{t("A profile or a reel")}</small></span>
                </button>
                {variant === "chat" && (
                  <button type="button" role="menuitem" data-testid="plan-box-make-view" onClick={() => setViews(true)}>
                    <LayoutGrid aria-hidden /><span><b>{t("Make a view…")}</b><small>{t("A storyboard, Film view, shot list and more")}</small></span>
                  </button>
                )}
                </>)}
              </div>
            </>
          )}
        </span>
        <input ref={mediaPicker} type="file" multiple hidden accept="image/*,video/*" data-testid="plan-box-media-input" onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        <input ref={scriptPicker} type="file" hidden accept=".txt,.md,.markdown,text/plain,text/markdown" data-testid="plan-box-script-input" onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        {pill}
        <ModelPill />
        <span className="cb-sp" />
        <MicButton onText={(words) => { setText((was) => (was.trim() ? `${was.trim()} ${words}` : words)); input.current?.focus(); }} />
        {running && variant === "chat" ? (
          <button type="button" className="cb-pb-send" data-testid="agent-panel-stop" aria-label={t("Stop")} onClick={() => usePanel.getState().stop(running.id)}><Square aria-hidden /></button>
        ) : (
          <button type="submit" className="cb-pb-send" data-testid={variant === "start" ? "script-start-send" : "agent-panel-send"} data-main={(variant === "start" && !links.length && !script) || undefined} aria-label={t("Send")} disabled={!canSend}><ArrowUp aria-hidden /></button>
        )}
      </div>
    </form>
  );
}
