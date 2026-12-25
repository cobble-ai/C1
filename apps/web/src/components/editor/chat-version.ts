/**
 * Where Cobble lives in the chat, three ways (prompt 28), at /?chat=1, 2 and 3. Without it, the one the judges chose.
 *   1 Perched: on the top edge of the box you type in, always.
 *   2 At the work: by its question in an empty chat, on the box in a full one; while it edits, it stands on the timeline's edge above what it is changing.
 *   3 In the conversation: beside its latest message.
 */
import { create } from "zustand";

export type ChatVersion = "1" | "2" | "3";
export const CHAT_DEFAULT: ChatVersion = "2";
export function chatVersion(): ChatVersion {
  const asked = new URLSearchParams(window.location.search).get("chat");
  return asked === "1" || asked === "2" || asked === "3" ? asked : CHAT_DEFAULT;
}
/** Version 2: Cobble is at the timeline now, so it is not in the chat: one mascot at a time. */
export const useAtWork = create<{ away: boolean }>(() => ({ away: false }));
