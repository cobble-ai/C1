/**
 * Home's profile menu: the person's initial, then Your style, Settings, Setup and, only when sync is configured, the
 * sign-in to sync (the prompt 9 control, unchanged). Settings holds Run setup again and Export my numbers.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { User, X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { downloadNumbers, myNumbers } from "../../services/journey";
import { syncUrlFromEnv } from "../../services/sync/api";
import { greetingName, useProfileStore } from "../../stores/profile-store";
import { SyncControl } from "../sync/SyncControl";
import { runSetupAgain } from "../first-run/first-run-gate";
import { KnowsScreen } from "../buddy/KnowsScreen";
import { openProblemReport } from "../../services/problem-log";
import { openSetup, useConnection } from "./ConnectionPill";
import { StreakGrid } from "./StreakGrid";

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const count = myNumbers().length;
  const [knows, setKnows] = useState(false);
  useEffect(() => {
    if (knows) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, knows]);
  if (knows) return <KnowsScreen onClose={() => setKnows(false)} />;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={t("Settings")} data-testid="settings-sheet" className="mt-16 w-full max-w-[440px] rounded-[10px] border border-border bg-bg-1 p-4 text-fg">
        <div className="mb-3 flex items-center gap-2">
          <h1 className="min-w-0 flex-1 text-[18px] font-semibold">{t("Settings")}</h1>
          <button type="button" aria-label={t("Close")} className="grid h-11 w-11 place-items-center rounded-[6px] text-fg-2 hover:text-fg" onClick={onClose}><X size={16} /></button>
        </div>
        <ul className="cb-settings">
          <li><span>{t("What Cobble knows")}</span><button type="button" className="cb-tap" data-testid="settings-knows" onClick={() => setKnows(true)}>{t("See it")}</button></li>
          <li><span title={t("Your answers are kept.")}>{t("Welcome screens")}</span><button type="button" className="cb-tap" data-testid="settings-run-setup" onClick={() => { onClose(); runSetupAgain(); }}>{t("Run setup again")}</button></li>
          <li>
            <span title={t("How long each video took and its length. No names or footage.")}>{t("My numbers")} <small data-testid="settings-numbers-count">{count === 1 ? t("1 video") : t("{count} videos", { count })}</small></span>
            <button type="button" className="cb-tap" data-testid="settings-export-numbers" disabled={count === 0} onClick={downloadNumbers}>{t("Export")}</button>
          </li>
        </ul>
      </div>
    </div>,
    document.body,
  );
}

function ConnectionLine() {
  const { state, words } = useConnection();
  return <li role="none" className="cb-menu-line" data-testid="menu-agent" data-state={state}>{words}</li>;
}

/** `onStyle`: the Script screen opens its own Your style popover (the script rules) instead of the style sheet. `onBack`: Home's way back to the video that is open. `streak`: the weeks they made something. */
export function ProfileMenu({ onStyle, onBack, streak }: { onStyle?: () => void; onBack?: () => void; streak?: boolean } = {}) {
  const t = useT();
  const name = useProfileStore((state) => greetingName(state.name));
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [knows, setKnows] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [sync] = useState(() => Boolean(syncUrlFromEnv()));
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", key); };
  }, [open]);
  const pick = (work: () => void) => () => { setOpen(false); work(); };
  return (
    <div className="cb-hm" ref={box}>
      <button type="button" className="cb-hm-button" data-testid="profile-menu" aria-haspopup="menu" aria-expanded={open} aria-label={name ? t("{name}'s menu", { name }) : t("Your menu")} onClick={() => setOpen((on) => !on)}>
        {name ? name.charAt(0).toUpperCase() : <User size={18} aria-hidden />}
      </button>
      {open && (
        <ul className="cb-hm-list" role="menu">
          {name && <li role="none" className="cb-menu-line" data-own>{name}</li>}
          <ConnectionLine />
          {streak && <li role="none"><StreakGrid /></li>}
          {onBack && <li role="none"><button type="button" role="menuitem" data-testid="menu-back" onClick={pick(onBack)}>{t("Back to editor")}</button></li>}
          <li role="none"><button type="button" role="menuitem" data-testid="menu-knows" onClick={pick(() => setKnows(true))}>{t("What Cobble knows")}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-style" onClick={pick(() => (onStyle ? onStyle() : window.dispatchEvent(new Event("cobble:style"))))}>{t("Your style")}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-settings" onClick={pick(() => setSettings(true))}>{t("Settings")}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-setup" onClick={pick(openSetup)}>{t("Setup")}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-something-wrong" onClick={pick(openProblemReport)}>{t("Something wrong?")}</button></li>
          {sync && <li role="none"><hr /><div className="px-1 py-1"><SyncControl /></div></li>}
        </ul>
      )}
      {knows && <KnowsScreen onClose={() => setKnows(false)} />}
      {settings && <SettingsSheet onClose={() => setSettings(false)} />}
    </div>
  );
}
