/**
 * Home's profile menu: the person's initial, then Your style, Settings, Setup and, only when sync is configured, the
 * sign-in to sync (the prompt 9 control, unchanged). Settings holds Run setup again and Export my numbers.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { downloadNumbers, myNumbers } from "../../services/journey";
import { syncUrlFromEnv } from "../../services/sync/api";
import { greetingName, useProfileStore } from "../../stores/profile-store";
import { SyncControl } from "../sync/SyncControl";
import { runSetupAgain } from "../first-run/first-run-gate";
import { KnowsScreen } from "../buddy/KnowsScreen";
import { openSetup } from "./ConnectionPill";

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
        <section className="border-t border-border py-3">
          <h2 className="text-[13px] font-medium">{t("Setup")}</h2>
          <p className="mb-2 text-[12px] text-fg-2">{t("See the welcome screens again: your name, what you make, Claude Code and your style. Your answers are kept.")}</p>
          <button type="button" className="cb-btn" data-testid="settings-run-setup" style={{ minHeight: 44 }} onClick={() => { onClose(); runSetupAgain(); }}>{t("Run setup again")}</button>
        </section>
        <section className="border-t border-border py-3">
          <h2 className="text-[13px] font-medium">{t("What Cobble knows about you")}</h2>
          <p className="mb-2 text-[12px] text-fg-2">{t("What you told it, the videos you made and the creators you saved. Change or delete any line.")}</p>
          <button type="button" className="cb-btn" data-testid="settings-knows" style={{ minHeight: 44 }} onClick={() => setKnows(true)}>{t("See what Cobble knows")}</button>
        </section>
        <section className="border-t border-border py-3">
          <h2 className="text-[13px] font-medium">{t("My numbers")}</h2>
          <p className="mb-2 text-[12px] text-fg-2" data-testid="settings-numbers-count">{count === 1 ? t("1 video answered: how long it took, its length and the time from New video to export. No names or footage.") : t("{count} videos answered: how long each took, its length and the time from New video to export. No names or footage.", { count })}</p>
          <button type="button" className="cb-btn" data-testid="settings-export-numbers" style={{ minHeight: 44 }} disabled={count === 0} onClick={downloadNumbers}>{t("Export my numbers")}</button>
        </section>
      </div>
    </div>,
    document.body,
  );
}

/** `onStyle`: the Script screen opens its own Your style popover (the script rules) instead of the style sheet. */
export function ProfileMenu({ onStyle }: { onStyle?: () => void } = {}) {
  const t = useT();
  const name = useProfileStore((state) => greetingName(state.name));
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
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
    <div className="cb-menu" ref={box}>
      <button type="button" className="cb-menu-button" data-testid="profile-menu" aria-haspopup="menu" aria-expanded={open} aria-label={name ? t("{name}'s menu", { name }) : t("Your menu")} onClick={() => setOpen((on) => !on)}>
        {name ? name.charAt(0).toUpperCase() : "·"}
      </button>
      {open && (
        <ul className="cb-menu-list" role="menu">
          {name && <li role="none" className="px-2 py-1 text-[12px] text-fg-2">{name}</li>}
          <li role="none"><button type="button" role="menuitem" data-testid="menu-style" onClick={pick(() => (onStyle ? onStyle() : window.dispatchEvent(new Event("cobble:style"))))}>{t("Your style")}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-settings" onClick={pick(() => setSettings(true))}>{t("Settings")}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-setup" onClick={pick(openSetup)}>{t("Setup")}</button></li>
          {sync && <li role="none"><hr /><div className="px-1 py-1"><SyncControl /></div></li>}
        </ul>
      )}
      {settings && <SettingsSheet onClose={() => setSettings(false)} />}
    </div>
  );
}
