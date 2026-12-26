/**
 * The first screen when this browser can't edit video, or on a phone: what is missing and where Cobble does work.
 * Where it only works badly the person can go on; where it can't work at all they can't.
 */
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { SomethingWrongLink } from "./connection/ConnectionHelp";
import "./problem-report/problem-report.css";

export type BrowserProblem = "cannot" | "no-video" | "phone";

/** `cannot`: no files, storage or drawing. `no-video`: nothing to read or write video with. `phone`: it all works, too small. */
export function browserProblem(win: Window & typeof globalThis = window): BrowserProblem | null {
  try {
    if (typeof win.Blob === "undefined" || typeof win.File === "undefined" || typeof win.URL?.createObjectURL !== "function" || !win.indexedDB || !win.document.createElement("canvas").getContext("2d")) return "cannot";
  } catch {
    return "cannot";
  }
  const nav = win.navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile || /iPhone|iPod|Android.*Mobile|Mobile.*Firefox/i.test(nav.userAgent)) return "phone";
  if (!("VideoDecoder" in win) || !("VideoEncoder" in win)) return "no-video";
  return null;
}

const KEY = "cobble-browser-anyway";

export function MobileBlocker() {
  const t = useT();
  const [problem] = useState(browserProblem);
  const [anyway, setAnyway] = useState(() => { try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; } });
  const [copied, setCopied] = useState(false);
  if (!problem || (anyway && problem !== "cannot")) return null;
  const address = `${window.location.origin}/`;
  return (
    <div role="alert" className="cb-crash" style={{ zIndex: 9999 }} data-testid="browser-problem" data-problem={problem}>
      <div>
        <h1>{problem === "phone" ? t("Open Cobble on a computer") : t("This browser can't edit video")}</h1>
        <p>{problem === "phone"
          ? t("Editing needs a bigger screen, and Claude works from your computer. Use Chrome or Edge there.")
          : t("It's missing what Cobble uses to read and save video. Open this page in Chrome or Edge.")}</p>
        <div className="cb-crash-row">
          {typeof navigator.clipboard?.writeText === "function"
            ? <button type="button" data-main data-testid="browser-copy" onClick={() => void navigator.clipboard.writeText(address).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }, () => undefined)}>
              {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? t("Copied") : t("Copy the address")}
            </button>
            : <p>{address}</p>}
          {problem !== "cannot" && <button type="button" data-testid="browser-anyway" onClick={() => { try { sessionStorage.setItem(KEY, "1"); } catch { /* Asked again next time. */ } setAnyway(true); }}>{t("Go on anyway")}</button>}
          <SomethingWrongLink />
        </div>
      </div>
    </div>
  );
}
