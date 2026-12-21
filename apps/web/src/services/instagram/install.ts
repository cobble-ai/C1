/**
 * Instagram on the Script screen (prompt 19): "Study N reels" and "Use as inspiration" start studying here, and a
 * link pasted in the chat opens in the Inspiration tab while Claude says what it is and waits for the person to pick.
 */
import { findInstagramLinks, type InstagramLink } from "@openreel/agent-bridge/ig-links";
import { useInstagramStore } from "../../stores/instagram-store";
import { usePanel } from "../../agent-bridge/agent-panel";
import { agentReady } from "../../video-plan/script-context";
import { breakdownPrompt, studyFile, studyReels } from "./study";
import { openInspirationTab } from "../../video-plan/script-view-store";

/** Open a pasted link in the Inspiration tab. Returns the link, or null when it isn't Instagram. */
export function openInstagramLink(input: string): InstagramLink | null {
  const link = useInstagramStore.getState().openLink(input);
  if (link) openInspirationTab();
  return link;
}

/** The words for Claude when the person's message has Instagram links in it. Empty when it has none. */
export function linkContext(prompt: string): string {
  const links = findInstagramLinks(prompt);
  if (!links.length) return "";
  const what = links.map((link) => (link.kind === "profile" ? `the profile @${link.handle}` : `a reel (${link.code})`)).join(" and ");
  return `The person pasted an Instagram link: ${what}. Cobble opened it in the Inspiration tab next to the script. Say in one short sentence what it is and that they can pick reels there to study (tick them, then Study, or open one and Use as inspiration). Then stop and wait for them to pick. Never ask to open Instagram yourself, and never open other links or accounts: only links the person gave.`;
}

/** Open the links in a message the person sent (the first profile, else the first reel). */
export function openLinksIn(prompt: string): void {
  const links = findInstagramLinks(prompt);
  const first = links.find((link) => link.kind === "profile") ?? links[0];
  if (first) queueMicrotask(() => openInstagramLink(first.url));
}

/** Start listening for "Study" clicks. Returns the cleanup. */
export function installInstagram(): () => void {
  const onStudy = (event: Event) => {
    const codes = (event as CustomEvent<{ codes?: string[] }>).detail?.codes ?? [];
    if (!codes.length) return;
    void studyReels(codes, {
      agentReady: () => agentReady() && !usePanel.getState().running(),
      askAgent: (items) => usePanel.getState().send(breakdownPrompt(items)),
    });
  };
  const onFile = (event: Event) => {
    const file = (event as CustomEvent<{ file?: File }>).detail?.file;
    if (!file) return;
    void studyFile(file, { agentReady: () => agentReady() && !usePanel.getState().running(), askAgent: (items) => usePanel.getState().send(breakdownPrompt(items)) });
  };
  window.addEventListener("cobble:ig-study", onStudy);
  window.addEventListener("cobble:ig-study-file", onFile);
  return () => {
    window.removeEventListener("cobble:ig-study", onStudy);
    window.removeEventListener("cobble:ig-study-file", onFile);
  };
}
