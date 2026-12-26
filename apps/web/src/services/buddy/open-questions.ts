/**
 * Cobble's own questions for Home (prompt 30): good for anybody, answerable in a few words, and nothing in them is a
 * claim about the person. They stand there when Cobble knows nothing yet, or while ideas are being made.
 */
export type RowMark = "zap" | "chat" | "person" | "sun" | "eye" | "wrench";
export interface OpenQuestion { id: string; question: string; mark: RowMark; /** Kinds of answer, only where they are honest ones. */ taps?: string[] }

export const OPEN_QUESTIONS: readonly OpenQuestion[] = [
  { id: "broke", question: "What broke this week?", mark: "zap" },
  { id: "for-who", question: "Who could you make something tiny for?", mark: "person", taps: ["A friend", "Family", "A customer"] },
  { id: "asked", question: "What do people keep asking you?", mark: "chat" },
  { id: "today", question: "What did you spend today on?", mark: "sun" },
  { id: "surprised", question: "What surprised you this week?", mark: "eye" },
  { id: "putting-off", question: "What are you putting off?", mark: "wrench" },
  { id: "helped", question: "Who helped you lately?", mark: "person", taps: ["A friend", "Family", "A stranger"] },
  { id: "changed-mind", question: "What did you change your mind about?", mark: "chat" },
  { id: "show", question: "What could you show in ten seconds?", mark: "eye" },
  { id: "hard-way", question: "What did you learn the hard way?", mark: "zap" },
  { id: "making", question: "What are you making right now?", mark: "wrench" },
  { id: "stuck", question: "What did someone say that stuck?", mark: "chat" },
  { id: "small", question: "What small thing made you happy?", mark: "sun" },
  { id: "wrong", question: "What do people get wrong about you?", mark: "person" },
  { id: "earlier", question: "What do you wish you knew earlier?", mark: "sun" },
  { id: "fixed", question: "What would you fix first?", mark: "wrench" },
];
