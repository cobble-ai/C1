import { useEffect, useRef, useState } from "react";
import { useT } from "@openreel/i18n/react";
import { syncClient, useSyncStatus, type SyncClient, type SyncStatus } from "../../services/sync/sync-client";
import { SignInDialog } from "./SignInDialog";

/**
 * "Sign in to sync" when signed out; a status (Synced, Syncing, Offline) with a menu when signed in.
 * Renders nothing, and starts nothing, unless VITE_COBBLE_SYNC_URL is set.
 */

const DOT: Record<SyncStatus, string> = {
  synced: "bg-green-500",
  syncing: "bg-neutral-400",
  offline: "bg-red-500",
  "signed-out": "bg-neutral-500",
};

export function SyncControl() {
  const [client] = useState<SyncClient | null>(() => syncClient());
  if (!client) return null;
  return <SyncControlFor client={client} />;
}

export function SyncControlFor({ client }: { client: SyncClient }) {
  const t = useT();
  const status = useSyncStatus((state) => state.status);
  const user = useSyncStatus((state) => state.user);
  const problem = useSyncStatus((state) => state.problem);
  const [signingIn, setSigningIn] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) {
        setMenu(false);
        setConfirmDelete(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const label: Record<SyncStatus, string> = {
    synced: t("Synced"),
    syncing: t("Syncing"),
    offline: t("Offline"),
    "signed-out": t("Signed out"),
  };

  const act = async (work: () => Promise<void>) => {
    setMessage("");
    try {
      await work();
      setMenu(false);
      setConfirmDelete(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const item = "block w-full rounded-[6px] px-2 py-1.5 text-left text-[13px] text-fg hover:bg-bg-3";

  if (!user) {
    return (
      <>
        <button type="button" data-testid="sync-button" data-status={status} className="flex h-8 items-center gap-2 rounded-[6px] border border-border px-2 text-[12px] text-fg hover:bg-bg-3" onClick={() => setSigningIn(true)}>
          <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[status]}`} />
          {t("Sign in to sync")}
        </button>
        {signingIn && <SignInDialog client={client} onClose={() => setSigningIn(false)} />}
      </>
    );
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-testid="sync-status"
        data-status={status}
        title={problem ?? user.email}
        aria-haspopup="menu"
        aria-expanded={menu}
        className="flex h-8 items-center gap-2 rounded-[6px] px-2 text-[12px] text-fg-2 hover:bg-bg-3 hover:text-fg"
        onClick={() => setMenu((open) => !open)}
      >
        <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[status]}`} />
        {label[status]}
      </button>
      {menu && (
        <div role="menu" data-testid="sync-menu" className="absolute right-0 top-9 z-[60] w-[220px] rounded-[8px] border border-border bg-bg-1 p-1 shadow-xl">
          <p className="truncate px-2 py-1 text-[12px] text-fg-2">{user.email}</p>
          {problem && <p className="px-2 pb-1 text-[12px] text-fg-2">{problem}</p>}
          <button type="button" role="menuitem" className={item} onClick={() => void act(() => client.signOut())}>{t("Sign out")}</button>
          <button
            type="button"
            role="menuitem"
            data-testid="sync-export"
            className={item}
            onClick={() => void act(async () => {
              const blob = await client.exportData();
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = "cobble-sync-export.json";
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            })}
          >
            {t("Export my data")}
          </button>
          {!confirmDelete ? (
            <button type="button" role="menuitem" data-testid="sync-delete" className={item} onClick={() => setConfirmDelete(true)}>{t("Delete my account")}</button>
          ) : (
            <div className="px-2 py-1">
              <p className="pb-1 text-[12px] text-fg-2">{t("This deletes your account and everything synced. What is on this computer stays.")}</p>
              <button type="button" role="menuitem" data-testid="sync-delete-confirm" className="w-full rounded-[6px] border border-border px-2 py-1.5 text-[13px] text-fg hover:bg-bg-3" onClick={() => void act(() => client.deleteAccount())}>{t("Delete my account")}</button>
            </div>
          )}
          {message && <p role="alert" className="px-2 py-1 text-[12px] text-fg">{message}</p>}
        </div>
      )}
    </div>
  );
}

/** A small floating mount, until the editor's top bar has a place for SyncControl. Nothing without a sync server. */
export function SyncMount() {
  const [client] = useState<SyncClient | null>(() => syncClient());
  if (!client) return null;
  return (
    <div data-testid="sync-mount" className="fixed right-3 top-12 z-[50] rounded-[8px] bg-bg-1/90">
      <SyncControlFor client={client} />
    </div>
  );
}
