import { expect, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";

/**
 * Prompt 30: Home as the mockups draw it, with made-up people and drawn pictures. Nothing here came from anybody's
 * footage or account, and nothing goes on the network.
 */
export const DAY = 86_400_000;
const REEL = "p30reel0001";
const now = Date.now();

export const CARL = { id: "m-p30-carl", kind: "life", text: "a user called Carl keeps writing to you about bugs", said: "Carl keeps writing to me about bugs", from: { where: "chat", project: "160 downloads" }, at: now - 8 * DAY };
export const IDEA = {
  id: "idea-p30-1", idea: "Build something tiny for one person and film them opening it", name: "Something tiny for one person",
  sources: [{ kind: "reel", id: REEL, handle: "ddennishan", url: `https://www.instagram.com/reel/${REEL}/`, postedAt: now - 2 * DAY, likes: 4000, known: 8 }],
  ask: { question: "Who could you build something tiny for?", answers: ["A friend", "Family", "A customer"] }, at: now - DAY / 12, state: "open",
};
export const STUDIED = {
  id: "insp-p30", kind: "video", name: "Something tiny", note: "", addedAt: 1, status: "ready", notes: [], edited: [], url: `https://www.instagram.com/reel/${REEL}/`,
  source: { platform: "instagram", code: REEL, url: `https://www.instagram.com/reel/${REEL}/`, handle: "ddennishan", name: "", views: null, likes: 4000, comments: 90, postedAt: now - 2 * DAY, thumb: "https://scontent.cdninstagram.com/p30.jpg", cutTimes: [3, 12] },
  breakdown: { hook: "A problem, shown first", format: "Show it working", pace: "Three parts", captions: "Small", roll: "Mostly the thing", length: "30 s", payoff: "Their face", numbers: "", whyItWorked: "" },
  beats: [{ at: 0, what: "Their problem" }, { at: 6, what: "You build it" }, { at: 21, what: "Their face" }],
};

export interface Video { id: string; name: string; ago: number; seconds?: number; hook?: string; story?: string; picture?: number; plan: { lines: number; clips: number; matched?: number; tagged?: number; timelineClips?: number }; exported?: boolean; done?: boolean; said?: string }
/** The three in the mockups. */
export const VIDEOS: Video[] = [
  { id: "p30-carl", name: "Cheesy Carl vs my app", ago: DAY, hook: "Carl says my app is boring.", picture: 0, plan: { lines: 6, clips: 0 }, done: true },
  { id: "p30-downloads", name: "160 downloads", ago: 2 * DAY, seconds: 34, hook: "160 people downloaded it.", picture: 1, plan: { lines: 5, clips: 3, matched: 5, tagged: 5, timelineClips: 7 } },
  { id: "p30-boring", name: "Never boring", ago: 6 * DAY, seconds: 41, hook: "Nobody wants a boring app.", picture: 2, plan: { lines: 6, clips: 4, matched: 6, tagged: 6, timelineClips: 9 }, exported: true },
];

export interface Seed { name?: string; memory?: unknown[]; ideas?: unknown[]; studied?: unknown[]; rows?: unknown; videos?: Video[] }

/** Before the page's first script, once a tab, so a reload keeps what changed. */
export async function seedHome(page: Page, seed: Seed = {}): Promise<number> {
  const entries: Record<string, unknown> = {
    "openreel-onboarding-complete": "true", "openreel-mograph-tour-complete": "true",
    "cobble-profile": { state: { name: seed.name ?? "Pip", makes: [], cadence: null, firstRunDone: true, firstRunStep: "welcome", connectSkipped: true, updatedAt: 1 }, version: 1 },
    ...(seed.memory ? { "cobble-memory": { lines: seed.memory, gone: [], videos: {} } } : {}),
    ...(seed.ideas ? { "cobble-ideas": seed.ideas } : {}),
    ...(seed.studied ? { "cobble-inspiration": { state: { items: seed.studied }, version: 1 } } : {}),
    ...(seed.rows ? { "cobble-rows": seed.rows } : {}),
    "cobble-journey": Object.fromEntries((seed.videos ?? []).filter((video) => video.exported || video.done).map((video) => [video.id, { start: "plan", newVideoAt: now - video.ago - DAY, ...(video.done ? { scriptDoneAt: now - video.ago } : {}), exports: video.exported ? [{ at: now - video.ago, file: "out.mp4", delivery: "download", seconds: video.seconds ?? 30 }] : [] }])),
  };
  await page.addInitScript((seeds) => {
    if (window !== window.top || sessionStorage.getItem("p30-seeded")) return;
    sessionStorage.setItem("p30-seeded", "1");
    for (const [key, value] of Object.entries(seeds)) localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  }, entries);
  const port = await freePort();
  await page.goto(`/?bridgePort=${port}`);
  await expect(page.getByTestId("home-question")).toBeVisible({ timeout: 60_000 });
  if (seed.videos?.length) {
    await seedVideos(page, seed.videos);
    await page.reload();
    await expect(page.getByTestId("home-question")).toBeVisible({ timeout: 60_000 });
  }
  await expect(page.getByTestId("home-row").first()).toBeVisible();
  return port;
}

async function seedVideos(page: Page, videos: Video[]): Promise<void> {
  await page.evaluate(async (list) => {
    const { autoSaveManager } = await import("/src/services/auto-save.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const blank = useProjectStore.getState().project;
    const draw = (kind: number) => {
      const canvas = document.createElement("canvas");
      canvas.width = 180; canvas.height = 240;
      const pen = canvas.getContext("2d")!;
      const [top, bottom, line] = [["#8A6B52", "#3B2C25", 0.55], ["#54705F", "#26302A", 0.6], ["#5E5A78", "#2A2836", 0.5]][kind % 3] as [string, string, number];
      pen.fillStyle = top; pen.fillRect(0, 0, 180, 240); pen.fillStyle = bottom; pen.fillRect(0, 240 * line, 180, 240);
      return canvas.toDataURL("image/jpeg", 0.9);
    };
    for (const video of list) {
      const lines = Array.from({ length: video.plan.lines }, (_, i) => ({ id: `l${i}`, role: i === 0 ? "hook" : "line", text: i === 0 && video.hook ? video.hook : `Line ${i + 1} of a made-up script.`, layout: "face-close", editedByPerson: false }));
      const brief = video.story ? { story: { text: video.story, by: "person" }, stage: "angle" } : undefined;
      const data = { ...blank, id: video.id, name: video.name, ...(video.said ? { timeline: { ...blank.timeline, subtitles: [{ id: "s1", text: video.said, startTime: 0, endTime: 3 }] } } : {}), ...(lines.length || brief ? { videoPlan: { schemaVersion: 1, plan: { id: `plan-${video.id}`, version: 1, source: "written", updatedAt: 1, lines, ...(brief ? { brief } : {}) }, matches: [], decisions: [], autoChanges: [] } } : {}) };
      await autoSaveManager.replaceSaves(video.id, video.name, JSON.stringify(data), Date.now() - video.ago, { ...(video.picture !== undefined ? { thumbnailUrl: draw(video.picture) } : {}), ...(video.seconds ? { duration: video.seconds } : {}) }, { matched: 0, tagged: 0, timelineClips: 0, ...video.plan });
    }
  }, videos);
}
