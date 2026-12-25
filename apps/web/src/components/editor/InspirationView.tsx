import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Lightbulb, Link2, Loader2, Trash2, Upload } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useInspirationStore, type InspirationItem } from "../../stores/inspiration-store";
import { addInspirationVideo } from "../../services/inspiration/read-inspiration";
import { INSPIRATION_HOOK_LABEL, type InspirationCard, type InspirationHook } from "../../services/inspiration/inspiration";
import { handleInspirationTool } from "../../agent-bridge/inspiration-tools";
import { nextTestText } from "../../agent-bridge/trial-tools";
import { PanelState } from "./cobble/ui";
import { parseInstagramLink } from "@openreel/agent-bridge/ig-links";
import { useInstagramStore } from "../../stores/instagram-store";
import { openInspirationTab } from "../../video-plan/script-view-store";
import { StudiedReelCard } from "./StudiedReelCard";

/**
 * The inspiration board: reels the person saved, read on this device into plain cards they can correct, and links
 * kept as text. Videos are read and let go: nothing is uploaded, and Cobble never opens a link.
 */
export function InspirationView({ onClose }: { onClose: () => void }) {
  const t = useT();
  const items = useInspirationStore((state) => state.items);
  const [reading, setReading] = useState("");
  const [link, setLink] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  const add = async (files: Iterable<File>) => {
    for (const file of files) {
      if (!file.type.startsWith("video/") && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) {
        setMessage(t("{name} is not a video.", { name: file.name }));
        continue;
      }
      setReading(t("Reading {name}…", { name: file.name }));
      await addInspirationVideo(file, { onStep: (step, fraction) => setReading(`${file.name}: ${t(step)} ${Math.round(fraction * 100)}%`) });
    }
    setReading("");
  };
  const keepLink = () => {
    // An Instagram link opens in the Script screen's Inspiration tab instead of being kept as text (prompt 19).
    if (parseInstagramLink(link)) {
      useInstagramStore.getState().openLink(link);
      openInspirationTab();
      setLink("");
      setNote("");
      setMessage(t("Opened in the Script screen's Inspiration tab."));
      return;
    }
    const added = useInspirationStore.getState().addLink(link, note);
    if ("error" in added) setMessage(added.error);
    else {
      setLink("");
      setNote("");
      setMessage("");
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-label={t("Inspiration")}
      data-testid="inspiration-view"
      className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg"
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); setDragging(false); void add(event.dataTransfer.files); }}
    >
      <div className="mx-auto w-full max-w-[1400px] px-6 py-6">
        <header className="mb-6 flex flex-wrap items-center gap-3 border-b border-border pb-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-ui-lg font-semibold leading-7">{t("Inspiration")}</h1>
            <p className="sr-only">{t("Reels you like, read on this computer. The videos are not kept or uploaded; links are kept as text and never opened.")}</p>
          </div>
          <label className="cb-btn cursor-pointer">
            <Upload aria-hidden />{t("Add videos")}
            <input type="file" accept="video/*" multiple className="sr-only" data-testid="inspiration-file" onChange={(event) => event.target.files && void add([...event.target.files])} />
          </label>
          <button type="button" className="cb-btn" onClick={onClose}><ArrowLeft aria-hidden />{t("Back to editor")}</button>
        </header>
        <div className={`mb-4 flex flex-wrap items-end gap-2 ${dragging ? "opacity-60" : ""}`}>
          <label className="block min-w-[260px] flex-1 text-ui-xs text-fg-2">
            {t("Link")}
            <input className="cb-input mt-1 w-full" value={link} placeholder="https://" onChange={(event) => setLink(event.target.value)} />
          </label>
          <label className="block min-w-[200px] flex-1 text-ui-xs text-fg-2">
            {t("Note")}
            <input className="cb-input mt-1 w-full" value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          <button type="button" className="cb-btn" disabled={!link.trim()} onClick={keepLink}><Link2 aria-hidden />{t("Keep link")}</button>
        </div>
        {(reading || message) && <p role="status" className="mb-4 flex items-center gap-2 text-ui-xs text-fg-2">{reading && <Loader2 className="size-4 cb-spin" aria-hidden />}{reading || message}</p>}
        {!items.length ? (
          <PanelState kind="empty" icon={Lightbulb} title={t("Drop reels you saved")} text={t("Cobble reads how each one opens, its pace, captions and on-screen text, and keeps that as a card you can correct.")} />
        ) : (
          <ul className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {items.map((item) => item.source ? (
              <li key={item.id} data-testid="inspiration-card" className="flex flex-col"><StudiedReelCard item={item} /></li>
            ) : <Card key={item.id} item={item} onMessage={setMessage} />)}
          </ul>
        )}
        <p className="mt-6 border-t border-border pt-4 text-ui-sm" data-testid="inspiration-next">
          <span className="font-semibold">{t("What to test next")}: </span><span title={nextTestText()}>{nextTestText().split(". ")[0].replace(/^Test /, "")}</span>
        </p>
      </div>
    </div>,
    document.body,
  );
}

const HOOKS = Object.keys(INSPIRATION_HOOK_LABEL) as InspirationHook[];

function Card({ item, onMessage }: { item: InspirationItem; onMessage: (text: string) => void }) {
  const t = useT();
  const edit = (fields: Partial<InspirationCard>) => {
    const done = useInspirationStore.getState().editCard(item.id, fields);
    if ("error" in done) onMessage(done.error);
  };
  const apply = async () => {
    const reply = await handleInspirationTool("apply_inspiration", { id: item.id });
    onMessage(reply.isError ? reply.text.replace(/^Not done\. /, "") : t("Made a version that opens like {name}. Ask me to write its opening line.", { name: item.name }));
  };
  const card = item.card;
  const text = (key: keyof InspirationCard, label: string) => (
    <label className="block text-fg-2">
      {t(label)}
      <input className="cb-input mt-0.5 w-full" defaultValue={String(card?.[key] ?? "")} onBlur={(event) => event.target.value !== String(card?.[key] ?? "") && edit({ [key]: event.target.value })} />
    </label>
  );
  const number = (key: keyof InspirationCard, label: string, scale = 1) => (
    <label className="block text-fg-2">
      {t(label)}
      <input
        inputMode="decimal"
        className="cb-input mt-0.5 w-full"
        defaultValue={card?.[key] === null || card?.[key] === undefined ? "" : String(Math.round(Number(card[key]) * scale * 10) / 10)}
        onBlur={(event) => event.target.value !== "" && edit({ [key]: Number(event.target.value) / scale })}
      />
    </label>
  );
  return (
    <li data-testid="inspiration-card" className="flex flex-col gap-2 rounded-panel border border-border bg-bg-1 p-3 text-ui-xs">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-ui-sm font-semibold" title={item.name}>{item.name}</span>
        <button type="button" className="cb-icon-btn" data-quiet aria-label={t("Remove {name}", { name: item.name })} onClick={() => useInspirationStore.getState().remove(item.id)}><Trash2 aria-hidden /></button>
      </div>
      {item.kind === "link" ? (
        <p className="text-fg-2">{t("Kept as a link only.")}{item.note ? ` ${item.note}` : ""}</p>
      ) : item.status === "reading" ? (
        <p role="status" className="flex items-center gap-2 text-fg-2"><Loader2 className="size-4 cb-spin" aria-hidden />{t("Reading…")}</p>
      ) : !card ? (
        <p role="alert" className="text-fg-2">{item.notes.join(" ") || t("This video could not be read.")}</p>
      ) : (
        <>
          <label className="block text-fg-2">
            {t("Hook")}
            <select className="cb-input mt-0.5 w-full" value={card.hook} onChange={(event) => edit({ hook: event.target.value as InspirationHook })}>
              {HOOKS.map((hook) => <option key={hook} value={hook}>{t(INSPIRATION_HOOK_LABEL[hook])}</option>)}
            </select>
          </label>
          {text("hookLine", "First line")}
          {text("firstSeconds", "First 3 seconds")}
          <div className="grid grid-cols-3 gap-2">
            {number("cutsPerMinute", "Cuts a minute")}
            {number("broll", "Other footage (%)", 100)}
            {number("lengthSeconds", "Length (s)")}
          </div>
          {text("captions", "Captions")}
          {text("onScreenText", "On-screen text")}
          {item.edited.length > 0 && <p className="text-fg-2">{t("Changed by hand: {fields}", { fields: item.edited.join(", ") })}</p>}
          {item.notes.length > 0 && <p className="text-fg-2">{item.notes.join(" ")}</p>}
          <button type="button" className="cb-btn mt-auto self-start" onClick={() => void apply()}>{t("Make a version with this hook")}</button>
        </>
      )}
    </li>
  );
}
