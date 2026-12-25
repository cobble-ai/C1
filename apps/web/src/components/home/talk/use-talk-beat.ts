/** What Cobble says on Home now, worked out in one place for all three Home versions. */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { bridgeBehind, usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import type { CobbleFacts } from "../../../services/cobble-state";
import { creatorReels, useBuddy } from "../../../services/buddy/buddy-api";
import { installBuddy } from "../../../services/buddy/buddy-run";
import { useIdeas, waitingIdeas } from "../../../services/buddy/ideas";
import { lastVideoMade, readKnown } from "../../../services/buddy/knows";
import { subscribeMemory } from "../../../services/buddy/memory";
import { nudgeFor, readNudge, writeNudge, type Nudge } from "../../../services/buddy/nudge";
import { beatFor, ENOUGH, useTalk, type Beat } from "../../../services/buddy/talk";
import { allExports } from "../../../services/journey";
import { useInstagramStore } from "../../../stores/instagram-store";
import { useProfileStore } from "../../../stores/profile-store";
import { useJourneys } from "../../../video-plan/stage-facts";

export interface TalkBeat {
  beat: Beat;
  reply: string;
  /** Cobble was updated, so its bridge needs a restart first. */
  behind: boolean;
  /** For the mascot: what only Home knows. */
  here: Partial<CobbleFacts>;
}

export function useTalkBeat(now: number): TalkBeat {
  const ideas = useIdeas();
  const talk = useTalk();
  const buddy = useBuddy();
  const name = useProfileStore((state) => state.name);
  const myHandle = useInstagramStore((state) => state.myHandle);
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const running = usePanel((state) => Boolean(state.running()));
  const journeys = useJourneys();
  const [known, setKnown] = useState<number | null>(null);
  const [nudge, setNudge] = useState<Nudge | null>(null);
  useEffect(() => installBuddy(), []);
  useEffect(() => {
    let live = true;
    const read = () => void readKnown().then((lines) => { if (live) setKnown(lines.filter((line) => line.kind === "life" || line.kind === "video").length); }, () => { if (live) setKnown(0); });
    read();
    const off = subscribeMemory(read);
    return () => { live = false; off(); };
  }, [journeys, buddy.reels]);
  useEffect(() => {
    const before = readNudge();
    const next = nudgeFor({ now, reels: creatorReels(buddy), lastVideo: allExports().length ? lastVideoMade() : undefined, state: before });
    if (next.state !== before) writeNudge(next.state);
    setNudge(next.nudge);
  }, [now, buddy.reels, buddy.creators, journeys, talk.turns.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const behind = bridge.status === "paired" && bridgeBehind();
  const agent = bridge.status === "paired" && !behind && cli?.state === "ready" && cli.kind !== "codex" ? (running ? "busy" as const : "ready" as const) : "away" as const;
  return useMemo(() => {
    const beat = beatFor({
      thinking: talk.thinking, creators: buddy.creators, name, myHandle, ideas: waitingIdeas(ideas, now), asking: talk.asking,
      // Not read yet: treated as known, so the first question never flashes past someone Cobble knows.
      known: known ?? 1, opened: talk.opened, askMe: talk.askMe, nudge, agent, failed: Boolean(talk.failed), enough: talk.noes >= ENOUGH,
    });
    return {
      // "This one?" goes with the idea it was about (they may have made Cobble forget what it came from).
      beat, reply: beat.kind !== "idea" && /(This one|How about this)\?$/.test(talk.reply) ? "" : talk.reply, behind,
      here: { asking: beat.kind === "ask" || beat.kind === "is-you", stuck: beat.kind === "again", ...(talk.thinking ? { thinking: true } : {}) },
    };
  }, [talk, buddy.creators, name, myHandle, ideas, now, known, nudge, agent, behind]);
}
