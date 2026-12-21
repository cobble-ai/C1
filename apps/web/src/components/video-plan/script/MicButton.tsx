import { Loader2, Mic, Square } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useDictation } from "../../../video-plan/dictation";

/** The composer's mic: tap to talk, tap again to stop; the words land in the input box. */
export function MicButton({ onText }: { onText: (text: string) => void }) {
  const t = useT();
  const mic = useDictation(onText);
  if (!mic.supported) return null;
  const label = mic.state === "recording" ? t("Stop and use what I said") : mic.state === "transcribing" ? t("Working out the words…") : t("Talk instead of typing");
  return (
    <>
      <button type="button" className="cb-icon" data-testid="script-mic" data-state={mic.state}
        aria-label={label} title={label} aria-pressed={mic.state === "recording"} disabled={mic.state === "transcribing"} onClick={mic.toggle}>
        {mic.state === "recording" ? <Square aria-hidden /> : mic.state === "transcribing" ? <Loader2 aria-hidden className="cb-spin" /> : <Mic aria-hidden />}
      </button>
      {mic.state === "recording" && <span className="sr-only" role="status">{t("Listening")}</span>}
      {mic.error && <span className="cb-s2-micerr" role="status" data-testid="script-mic-error">{t(mic.error)}</span>}
    </>
  );
}
