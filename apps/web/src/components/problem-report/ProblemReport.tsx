/**
 * "Something wrong?": a short report made on this computer, shown whole before it is copied. Nothing is sent: the
 * person pastes it where they like. No mascot here (DSK15).
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { PROBLEM_REPORT, readProblemLog } from "../../services/problem-log";
import { browserOf, reportText, type ReportFacts } from "../../services/problem-report";
import "./problem-report.css";

/** When even the stores can't be read (a crash early on): the log and the browser are still worth having. */
const bareFacts = (): ReportFacts => ({
  now: Date.now(), screen: "open-other", busy: [], editor: "", bridge: { state: "off" }, claude: { state: "unknown" }, ...browserOf(navigator), clips: [], seconds: 0,
});

async function makeReport(): Promise<string> {
  const facts = await import("../../services/problem-facts").then((module) => module.gatherFacts()).catch(bareFacts);
  return reportText(facts, readProblemLog(), document.documentElement.lang || undefined);
}

export function ProblemReport({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"no" | "yes" | "by-hand">("no");
  const box = useRef<HTMLDivElement>(null);
  const report = useRef<HTMLPreElement>(null);
  const copy = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    let live = true;
    void makeReport().then((made) => { if (live) setText(made); });
    copy.current?.focus();
    return () => { live = false; back?.focus?.(); };
  }, []);
  const onKeyDown = (event: ReactKeyboardEvent) => {
    // The editor's own shortcuts must not hear what is typed here.
    event.stopPropagation();
    if (event.key === "Escape") return onClose();
    if (event.key !== "Tab") return;
    const stops = [...(box.current?.querySelectorAll<HTMLElement>("button, [tabindex='0']") ?? [])];
    const first = stops[0];
    const last = stops.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  const onCopy = () => {
    const byHand = () => {
      // No clipboard here: the text is selected, so the keyboard can copy it.
      const range = document.createRange();
      if (report.current) range.selectNodeContents(report.current);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      setCopied("by-hand");
    };
    if (!navigator.clipboard?.writeText) return byHand();
    navigator.clipboard.writeText(text).then(() => { setCopied("yes"); window.setTimeout(() => setCopied("no"), 2_000); }, byHand);
  };
  return createPortal(
    <div className="cb-report-back" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={onKeyDown}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="cb-report-title" className="cb-report" data-testid="problem-report">
        <header>
          <h1 id="cb-report-title">{t("Something wrong?")}</h1>
          <button type="button" className="cb-report-close" aria-label={t("Close")} onClick={onClose}><X aria-hidden /></button>
        </header>
        <p>{t("Copy this and send it to whoever gave you Cobble. It has no clips, names or words of yours.")}</p>
        <pre ref={report} tabIndex={0} aria-label={t("The report")} data-testid="problem-report-text">{text}</pre>
        <footer>
          <p role="status">{copied === "by-hand" ? t("It's selected. Copy it with your keyboard.") : t("Nothing is sent by itself.")}</p>
          <button ref={copy} type="button" className="cb-report-copy" data-testid="problem-report-copy" aria-disabled={!text} onClick={() => { if (text) onCopy(); }}>
            {copied === "yes" ? <Check aria-hidden /> : <Copy aria-hidden />}{copied === "yes" ? t("Copied") : t("Copy")}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** Opens the report wherever it was asked for. One for the whole app, outside anything that can crash. */
export function ProblemReportHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(PROBLEM_REPORT, show);
    return () => window.removeEventListener(PROBLEM_REPORT, show);
  }, []);
  return open ? <ProblemReport onClose={() => setOpen(false)} /> : null;
}
