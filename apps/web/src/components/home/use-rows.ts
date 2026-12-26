/** Which rows stand under Home's box, and when they may change: only when the person asks, comes back, or isn't looking. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@openreel/i18n/react";
import { useBuddy } from "../../services/buddy/buddy-api";
import { installBuddy } from "../../services/buddy/buddy-run";
import { allIdeas, useIdeas } from "../../services/buddy/ideas";
import { readKnown, type KnownLine } from "../../services/buddy/knows";
import { subscribeMemory } from "../../services/buddy/memory";
import { dealRows, moreRows, noteDealt, noteShown, notThisOne, pool, readRows, ROWS, useRowRun, type DealFacts, type Row } from "../../services/buddy/rows";
import { useInstagramStore } from "../../stores/instagram-store";
import { useProfileStore } from "../../stores/profile-store";
import { useJourneys } from "../../video-plan/stage-facts";

export interface HomeRows {
  /** Empty until what Cobble knows is read, so the first rows are the right ones. */
  rows: Row[];
  /** Others have been thought of and wait for “New ones”. */
  fresh: boolean;
  thinking: boolean;
  problem: string;
  newOnes: () => void;
  /** ✕: gone for good, and another takes its place. */
  no: (row: Row) => void;
  /** It was answered: another takes its place. */
  used: (row: Row) => void;
  /** Another one to ask, after these. */
  another: (asked: readonly string[]) => Row | undefined;
}

export function useRows(): HomeRows {
  const t = useT();
  const ideas = useIdeas();
  const journeys = useJourneys();
  const { thinking, problem } = useRowRun();
  const [lines, setLines] = useState<KnownLine[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const known = useRef<KnownLine[]>([]);
  known.current = lines ?? [];
  const on = useRef(rows);
  on.current = rows;

  useEffect(() => installBuddy(), []);
  useEffect(() => {
    let live = true;
    const read = () => void readKnown().catch(() => []).then((found) => { if (live) setLines(found); });
    read();
    const off = subscribeMemory(read);
    return () => { live = false; off(); };
  }, [journeys]);

  const facts = useCallback((): DealFacts => {
    const { gone, shown, answered } = readRows();
    return { ideas: allIdeas(), lines: known.current, creators: useBuddy.getState().creators, name: useProfileStore.getState().name, myHandle: useInstagramStore.getState().myHandle, gone, shown, answered, now: Date.now(), t };
  }, [t]);
  const put = useCallback((next: Row[]) => { on.current = next; noteDealt(next); setRows(next); }, []);
  const waiting = useCallback(() => {
    const now = facts();
    return pool(now).filter((row) => row.idea && !now.shown[row.key] && !on.current.some((other) => other.key === row.key));
  }, [facts]);
  /** The ones from last time, unless one is no longer good or there is something newer. */
  const settle = useCallback(() => {
    const now = facts();
    const all = pool(now);
    const last = readRows().dealt;
    const same = last.flatMap((key) => all.find((row) => row.key === key) ?? []);
    on.current = same;
    if (same.length === ROWS && !waiting().length && (same.some((row) => row.life) || !all.some((row) => row.life))) return put(same);
    noteShown(same);
    put(dealRows(facts()));
  }, [facts, put, waiting]);

  const ready = lines !== null;
  useEffect(() => {
    if (!ready) return;
    settle();
    // Away in another tab: nobody can be about to tap one.
    const away = () => { if (document.hidden && !document.querySelector("[data-slot]")) settle(); };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, [ready, settle]);

  const swap = useCallback((row: Row) => {
    const beside = on.current.filter((other) => other.key !== row.key);
    const [next] = dealRows(facts(), 1, beside);
    put(on.current.flatMap((other) => (other.key === row.key ? next ?? [] : other)));
  }, [facts, put]);

  return useMemo(() => ({
    rows, thinking, problem,
    fresh: ready && waiting().length > 0,
    newOnes: () => { void moreRows(on.current); put(dealRows(facts())); },
    no: (row: Row) => { notThisOne(row); swap(row); },
    used: swap,
    another: (asked: readonly string[]) => on.current.find((row) => !asked.includes(row.key) && !row.you)
      ?? pool(facts()).filter((row) => !row.you).sort((a, b) => Number(asked.includes(a.key)) - Number(asked.includes(b.key)) || asked.indexOf(a.key) - asked.indexOf(b.key))[0],
  }), [rows, thinking, problem, ready, ideas, waiting, facts, put, swap]); // eslint-disable-line react-hooks/exhaustive-deps
}
