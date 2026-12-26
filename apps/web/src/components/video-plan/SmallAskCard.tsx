/**
 * One small question about the cut (prompt 31): "Got a screen recording of the app?" with Add it and Skip, or "Just
 * this video" and "Always" after a correction. The same card as the other tiny questions; one at a time.
 */
import { useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { closeSmallAsk, offerSmallAsk, useSmallAsk, wasAsked, type SmallAsk } from "../../stores/small-ask-store";
import { keepTaste, setTasteHere, TASTE_LINES } from "../../services/style/taste-lines";
import { errorText } from "./cut/cut-words";
import "./script/tiny-question.css";

/** The first thing a line names that no clip shows, once the cut stands. */
export function useMissingFootage(): void {
  const projectId = useProjectStore((s) => s.project.id);
  const missing = useProjectStore((s) => (s.project.videoPlan?.built ? s.project.videoPlan.visuals?.missing?.[0] : undefined));
  useEffect(() => {
    if (!missing) return;
    const ask: SmallAsk = { projectId, kind: "footage", lineId: missing.lineId, what: missing.what, ...(missing.words ? { words: missing.words } : {}) };
    if (!wasAsked(ask)) offerSmallAsk(ask);
  }, [projectId, missing]);
}

export function SmallAskCard() {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const ask = useSmallAsk((s) => s.ask);
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [did, setDid] = useState("");
  useMissingFootage();
  useEffect(() => { if (!did) return; const timer = setTimeout(() => setDid(""), 6000); return () => clearTimeout(timer); }, [did]);
  useEffect(() => { setDid(""); setError(""); }, [projectId]);
  if (!ask || ask.projectId !== projectId) return did ? <p className="cb-small-did" role="status" data-testid="small-ask-done">{did}</p> : null;

  const add = async (file: File | undefined) => {
    if (!file || ask.kind !== "footage") return;
    setBusy(true); setError("");
    // Lazy: bringing a clip in reaches the builder, which reaches back here.
    const outcome = await import("../../services/shots/add-footage").then((m) => m.addFootage(ask, file)).catch((reason: unknown) => ({ ok: false as const, error: reason instanceof Error ? reason.message : "That did not work. Try again." }));
    setBusy(false);
    if (!outcome.ok) return setError(errorText(t, outcome.error));
    closeSmallAsk(ask);
    setDid(t("It's in the video."));
  };
  const keep = (always: boolean) => {
    if (ask.kind !== "taste") return;
    if (always) keepTaste(ask.about, projectId); else setTasteHere(projectId, ask.about);
    closeSmallAsk(ask);
    setDid(always ? t("Kept: {line}", { line: t(TASTE_LINES[ask.about].text) }) : t("Just this one, then."));
  };
  const question = ask.kind === "footage" ? t("Got {what}?", { what: ask.what }) : t("Do that every time?");
  return (
    <div className="cb-tiny" data-testid="small-ask" data-kind={ask.kind} role="group" aria-label={question}>
      <p className="cb-tiny-q"><span className="cb-tiny-dot" aria-hidden />{question}</p>
      {ask.kind === "footage" ? (
        <div className="cb-tiny-opts">
          <input ref={picker} type="file" hidden accept="video/*,image/*" data-testid="small-ask-file" onChange={(event) => { void add(event.target.files?.[0]); event.target.value = ""; }} />
          <button type="button" className="cb-chip-s2" data-testid="small-ask-add" disabled={busy} onClick={() => picker.current?.click()}>{busy ? t("Adding it…") : t("Add it")}</button>
          <button type="button" className="cb-chip-s2" data-quiet data-testid="small-ask-skip" disabled={busy} onClick={() => closeSmallAsk(ask)}>{t("Skip")}</button>
        </div>
      ) : (
        <div className="cb-tiny-opts">
          <button type="button" className="cb-chip-s2" data-testid="small-ask-here" onClick={() => keep(false)}>{t("Just this video")}</button>
          <button type="button" className="cb-chip-s2" data-testid="small-ask-always" onClick={() => keep(true)}>{t("Always")}</button>
        </div>
      )}
      {error && <p role="alert" className="cb-tiny-error"><AlertCircle size={16} aria-hidden />{error}</p>}
    </div>
  );
}
