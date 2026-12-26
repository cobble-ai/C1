/**
 * Prompt 26: sensitive things (health, money, relationships, anything about another person beyond a first name) are
 * saved only when the person says "remember that". This is the check in code; the agent is told the same and can also
 * mark a line sensitive itself. It leans towards asking for those words: a line wrongly held back costs nothing.
 */
import { fold } from "./words";

export type Sensitive = "health" | "money" | "relationships" | "someone-else";

const HEALTH = /\b(sick|ill|illness|health|doctor|hospital|surgery|cancer|tumou?r|diabet\w*|disease|diagnos\w*|therap\w+|therapist|depress\w*|anxi\w+|adhd|autis\w+|bipolar|panic attacks?|burn(ed|t)? ?out|medication|meds|pills|pregnan\w*|miscarr\w*|injur\w*|disab\w+|addict\w*|alcohol\w*|sober|rehab|eating disorder|chronic|insomnia|suicid\w*|covid)\b/;
const MONEY = /([$€£¥₹]\s?\d|\b\d[\d,.]*\s?(k|m)?\s?(dollars?|euros?|pounds?|bucks|usd|eur|gbp|nzd|aud)\b|\b(salary|wages?|debts?|loans?|mortgage|rent|savings|(am|was|were|went|i'm|you're|we're|are|be|totally|completely) broke|bankrupt\w*|income|paycheck|payslip|owe[sd]?|overdraft|credit cards?|inherit\w*|net worth|runway|lost all my money|tax(es)?)\b)/;
const RELATIONSHIPS = /\b(girlfriend|boyfriend|wife|husband|fianc\w+|spouse|divorc\w*|separated|broke up|break ?up|dating|married|marriage|engaged to|wedding|affair|my ex|my partner|mum|mom|mother|dad|father|parents?|brother|sister|sibling|son|daughter|kids?|child|children|family|grand(ma|pa|mother|father|parents))\b/;
const CONTACT = /([\w.+-]+@[\w-]+\.\w+|\+?\d[\d\s().-]{7,}\d|(^|\s)@[\w.]{3,}|\b\d+\s+\w+\s+(street|st|road|rd|avenue|ave|lane)\b)/i;
const FIRST_NAMES = new Set(("aaron adam alex alexander alice amy ana andrea andrew angela anna anne anthony ben benjamin brian carl carlos carol caroline catherine charles charlie chris christian christina christopher claire daniel dave david diana diego dylan ed edward elena eli elizabeth emily emma eric erik ethan eva evan felix frank fred gabriel george grace greg hannah harry helen henry hugo ian isaac isabel jack jacob jake james jamie jane jason jean jen jennifer jenny jeremy jess jessica jim joe joel john jon jonathan jordan jose joseph josh joshua juan julia julian julie justin karen kate katherine kathy keith kelly ken kevin kim kyle lara laura lauren leo liam lily linda lisa louis lucas lucy luis luke marc marco marcus maria marie mario mark martha martin mary matt matthew max megan mia michael michelle miguel mike molly nancy natalie nathan nick nicole nina noah oliver olivia omar oscar pablo pat patricia patrick paul pedro peter phil philip rachel ray rebecca richard rob robert rosa rose ruth ryan sam samuel sandra sara sarah scott sean simon sofia sophia sophie stephanie stephen steve steven susan tim thomas tina tom tony victor victoria vincent wei will william yan yuki zach zoe").split(" "));

/** "Carl Jensen": a first name with a surname. "Cheesy Carl" and "Hacker News" are not. */
export function fullName(text: string): string | null {
  for (const match of text.matchAll(/(?<![\p{L}])(\p{Lu}[\p{Ll}]+)\s+(\p{Lu}[\p{Ll}'’-]+)/gu)) {
    if (FIRST_NAMES.has(match[1].toLowerCase()) && !/^(And|But|From|On|At|In|The|Keeps?|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/.test(match[2])) return `${match[1]} ${match[2]}`;
  }
  return null;
}

/** Somebody they named, as they wrote it: “Carl”. Never a word that is only sometimes a name. */
export function firstNameIn(text: string): string | null {
  for (const [name] of text.matchAll(/(?<![\p{L}])\p{Lu}[\p{Ll}]+(?![\p{L}])/gu)) {
    if (FIRST_NAMES.has(name.toLowerCase()) && !["Will", "Mark", "Rose", "Grace", "Max", "Ray", "Pat", "Frank", "Jordan", "Paris", "Sydney"].includes(name)) return name;
  }
  return null;
}

/** What kind of sensitive thing the words hold, or null. */
export function sensitiveKind(text: string): Sensitive | null {
  const plain = fold(text);
  if (HEALTH.test(plain)) return "health";
  if (MONEY.test(plain)) return "money";
  if (RELATIONSHIPS.test(plain)) return "relationships";
  if (CONTACT.test(text) || fullName(text)) return "someone-else";
  // About someone else and not about them at all: "Carl got fired", "she moved to Berlin".
  const aboutThem = /\b(i|i'm|i've|im|ive|me|my|mine|we|us|our|you|you're|you've|your)\b/.test(plain);
  const names = plain.split(/[^\p{L}]+/u).some((word) => FIRST_NAMES.has(word) && !["will", "mark", "rose", "grace", "max", "ray", "pat", "frank", "will"].includes(word));
  if (!aboutThem && (names || /\b(he|she|his|her|hers|him|their|they)\b/.test(plain))) return "someone-else";
  return null;
}

/** "Remember that", said to Cobble: "remember that I…", "please remember this". Not "I can't remember that". */
export function askedToRemember(message: string): boolean {
  return /(^|[.!?,;:\n–—-]\s*|\b(please|and|so|ok|okay|also|just|cobble|claude|can you|could you|you should|you can)\s+)remember\s+(that|this|it)\b(?!\s+(time|day|one time|when|night)\b)/i.test(message);
}
