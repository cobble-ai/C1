import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import type { SyncClient } from "../../services/sync/sync-client";
import { useSyncStatus } from "../../services/sync/sync-client";

/** Sign in to sync: only the methods the server has switched on. A Cobble account, separate from any agent login. */

const field = "h-9 w-full rounded-[6px] border border-border bg-bg px-2 text-[13px] text-fg outline-none focus:border-fg-2";
const button = "h-9 w-full rounded-[6px] border border-border px-3 text-[13px] text-fg hover:bg-bg-3 disabled:opacity-50";

export function SignInDialog({ client, onClose }: { client: SyncClient; onClose: () => void }) {
  const t = useT();
  const methods = useSyncStatus((state) => state.methods);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const none = methods && !methods.emailCode && !methods.google && !methods.github;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={t("Sign in to sync")} data-testid="sync-sign-in" className="w-full max-w-[360px] rounded-[10px] border border-border bg-bg-1 p-4 text-fg shadow-xl">
        <div className="mb-2 flex items-center gap-2">
          <h1 className="min-w-0 flex-1 text-[16px] font-semibold">{t("Sign in to sync")}</h1>
          <button type="button" aria-label={t("Close")} className="grid h-8 w-8 place-items-center rounded-[6px] text-fg-2 hover:text-fg" onClick={onClose}><X size={16} /></button>
        </div>
        <p className="mb-4 text-[13px] text-fg-2">{t("Syncs your styles, trial sets and inspiration cards. Footage stays on this computer.")}</p>

        {!methods && <p className="text-[13px] text-fg-2">{t("Can't reach the sync server.")}</p>}
        {none && <p className="text-[13px] text-fg-2">{t("No sign-in method is set up on this sync server.")}</p>}

        {methods?.emailCode && (
          <form
            className="mb-3 flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (step === "email") {
                void run(async () => {
                  await client.sendCode(email.trim());
                  setStep("code");
                });
              } else {
                void run(async () => {
                  await client.signInWithCode(email.trim(), code.trim());
                  onClose();
                });
              }
            }}
          >
            {step === "email" ? (
              <>
                <input type="email" required autoComplete="email" aria-label={t("Email")} placeholder={t("Email")} data-testid="sync-email" className={field} value={email} onChange={(event) => setEmail(event.target.value)} />
                <button type="submit" data-testid="sync-send-code" className={button} disabled={busy || !email.trim()}>{t("Email me a code")}</button>
              </>
            ) : (
              <>
                <p className="text-[13px] text-fg-2">{t("We sent a code to {email}. It works once, for 10 minutes.", { email: email.trim() })}</p>
                <input inputMode="numeric" autoComplete="one-time-code" aria-label={t("Code")} placeholder={t("Code")} data-testid="sync-code" className={field} value={code} onChange={(event) => setCode(event.target.value)} />
                <button type="submit" data-testid="sync-enter-code" className={button} disabled={busy || code.trim().length < 6}>{t("Sign in")}</button>
                <button type="button" className="text-left text-[13px] text-fg-2 hover:text-fg" onClick={() => { setStep("email"); setCode(""); }}>{t("Use another email")}</button>
              </>
            )}
          </form>
        )}

        {(methods?.google || methods?.github) && (
          <div className="flex flex-col gap-2">
            {methods.google && <button type="button" data-testid="sync-google" className={button} disabled={busy} onClick={() => void run(() => client.signInWith("google"))}>{t("Continue with Google")}</button>}
            {methods.github && <button type="button" data-testid="sync-github" className={button} disabled={busy} onClick={() => void run(() => client.signInWith("github"))}>{t("Continue with GitHub")}</button>}
          </div>
        )}

        {message && <p role="alert" data-testid="sync-message" className="mt-3 text-[13px] text-fg">{message}</p>}
      </div>
    </div>,
    document.body,
  );
}
