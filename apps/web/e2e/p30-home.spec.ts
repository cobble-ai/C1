import { expect, test, type Page } from "@playwright/test";
import { connect, jsonLines, type Setup } from "./buddy-kit";
import { CARL, DAY, IDEA, STUDIED, VIDEOS, seedHome, type Video } from "./p30-kit";

/**
 * Prompt 30: one slot asks, one box answers. A stand-in agent with the real connector and tools; nothing goes on the
 * network.
 */
const ANGLES = `call offer_angles ${JSON.stringify({ cards: [{ title: "Hand it over first", why: "a" }, { title: "Build it in one shot", why: "b" }] })}`;
const PLAYBOOK = [
  { match: "^Today is .*They asked for new questions on Home", commands: ["sleep 600", `call ideas ${JSON.stringify({ action: "add", ideas: [
    { idea: "Read Carl's bugs out loud, one card each", name: "Carl's bugs", sources: [{ kind: "memory", id: CARL.id }], ask: { question: "What did Carl write this week?" } },
    { idea: "Film the login bug", sources: [{ kind: "memory", id: CARL.id }], ask: { question: "Film Carl's login bug" } },
  ] })}`, "say Done."] },
  { match: "Now:\\nPlan this idea: ", commands: [ANGLES, "say Two ways in."] },
  { match: "Now:\\nWhat broke this week\\?", commands: [ANGLES, "say Two ways in."] },
];
const question = (page: Page) => page.getByTestId("home-question");
const box = (page: Page) => page.getByTestId("home-words");
const questions = (page: Page) => page.getByTestId("row-question").allInnerTexts();
const row = (page: Page, words: string) => page.getByTestId("home-row").filter({ hasText: words });
const brief = (page: Page) => page.evaluate(async () => { const { project } = (await import("/src/stores/project-store.ts" as string)).useProjectStore.getState(); return { name: project.name as string, stage: project.videoPlan?.plan.brief?.stage as string, story: project.videoPlan?.plan.brief?.story?.text as string, lines: (project.videoPlan?.plan.lines ?? []).map((line: { text: string }) => line.text) as string[] }; });
const ready = (page: Page) => expect(page.getByTestId("home-agent")).toHaveAttribute("data-state", "connected", { timeout: 20_000 });
async function withAgent(page: Page, port: number, work: (setup: Setup) => Promise<void>): Promise<void> {
  const setup = await connect(page, port, [], PLAYBOOK);
  try { await ready(page); await work(setup); } finally { await setup.companion.close(); }
}

test("1. tap a row, answer it, and Plan opens at the angle stage with the idea and the answer in it", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await seedHome(page, { memory: [CARL], ideas: [IDEA], studied: [STUDIED], videos: VIDEOS });
  await withAgent(page, port, async (setup) => {
    expect(await questions(page)).toEqual(["Who could you build something tiny for?", "What did Carl say this time?", "What broke this week?"]);
    const at = async () => ({ box: await page.getByTestId("home-start").boundingBox(), videos: await page.getByTestId("project-card").first().boundingBox() });
    const before = await at();
    await row(page, "Who could you").getByTestId("row-ask").click();
    await expect(question(page)).toHaveText("Who could you build something tiny for?");
    await expect(box(page)).toBeFocused();
    await expect(page.getByTestId("mascot")).toHaveAttribute("data-state", "asking");
    // Nothing moved.
    expect(await at()).toEqual(before);
    await expect(page.getByTestId("slot-tap")).toHaveText(["A friend", "Family", "A customer"]);
    await expect(page.getByTestId("reel-beat")).toHaveText(["Their problem", "You build it", "Their face"]);
    await box(page).fill("My flatmate, for the washing-up");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "angle", { timeout: 60_000 });
    await expect(page.getByTestId("angle-card")).toHaveCount(2, { timeout: 60_000 });
    const plan = await brief(page);
    expect(plan.story).toContain("Build something tiny for one person");
    expect(plan.story).toContain("Who could you build something tiny for? My flatmate, for the washing-up");
    expect(plan.name).toBe("Something tiny for one person");
    const prompt = jsonLines(setup.log).at(-1)!.prompt;
    expect(prompt).toContain("Who could you build something tiny for? My flatmate, for the washing-up");
    expect(prompt).toContain("Never ask it again.");
    expect(prompt).not.toContain("First ask this with ask_tiny_question");
    // Home doesn't ask it again either.
    await page.evaluate(() => { location.hash = "#/home"; });
    await expect(page.getByTestId("home-row")).toHaveCount(3);
    expect(await questions(page)).not.toContain("Who could you build something tiny for?");
  });
});

test("1b. an open question, answered without a connection: the words are kept and Plan opens", async ({ page }) => {
  await seedHome(page);
  await row(page, "What broke this week?").getByTestId("row-ask").click();
  await box(page).fill("The export button ate my captions");
  await box(page).press("Enter");
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await brief(page)).story).toBe("What broke this week? The export button ate my captions");
  expect(await brief(page)).toMatchObject({ stage: "angle" });
  expect((await brief(page)).name.split(" ").length).toBeLessThanOrEqual(5);
  expect((await brief(page)).name).not.toMatch(/untitled/i);
  expect(await page.evaluate(() => localStorage.getItem("cobble-memory"))).toContain("The export button ate my captions");
});

test("2. Escape goes back to the start, and “Ask me something else” goes on", async ({ page }) => {
  await seedHome(page, { memory: [CARL] });
  await box(page).fill("Half a thought");
  const [first, second] = await questions(page);
  await row(page, first).getByTestId("row-ask").click();
  await expect(box(page)).toHaveValue("");
  await page.getByTestId("slot-else").click();
  await expect(question(page)).toHaveText(second);
  const seen = new Set([first, second]);
  for (let i = 0; i < 6; i++) { await page.getByTestId("slot-else").click(); seen.add(await question(page).innerText()); }
  expect(seen.size).toBe(8);
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveText("What are we making?");
  await expect(box(page)).toHaveValue("Half a thought");
  await expect(page.getByTestId("home-row")).toHaveCount(3);
  // “I don't know” is not a story: another question, no video.
  await page.getByTestId("row-ask").first().click();
  const asked = await question(page).innerText();
  await box(page).fill("not sure");
  await box(page).press("Enter");
  await expect(question(page)).not.toHaveText(asked);
  await expect(page.getByTestId("projects-page")).toBeVisible();
});

test("3. ✕ takes a row away for good, and a double click takes one", async ({ page }) => {
  await seedHome(page, { memory: [CARL], ideas: [IDEA], studied: [STUDIED] });
  const [first, second, third] = await questions(page);
  await row(page, first).hover();
  await row(page, first).getByTestId("row-no").dblclick();
  await expect(row(page, first)).toHaveCount(0);
  const after = await questions(page);
  expect(after).toHaveLength(3);
  expect(after.slice(1)).toEqual([second, third]);
  const preference = await page.evaluate(() => localStorage.getItem("cobble-memory"));
  expect(preference).toContain("Not for you");
  const seen = new Set(after);
  for (let i = 0; i < 8; i++) { await page.getByTestId("rows-new").click(); for (const one of await questions(page)) seen.add(one); }
  await page.reload();
  await expect(page.getByTestId("home-row").first()).toBeVisible({ timeout: 60_000 });
  for (const one of await questions(page)) seen.add(one);
  expect([...seen]).not.toContain(first);
  expect(seen.size).toBeGreaterThan(9);
});

test("4. “New ones” swaps them at once; what Cobble thinks of waits until it is asked for, and a command never gets through", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await seedHome(page, { memory: [CARL] });
  await withAgent(page, port, async (setup) => {
    const before = await questions(page);
    await page.getByTestId("rows-new").click();
    const now = await questions(page);
    expect(now.filter((one) => before.includes(one))).toEqual([]);
    await expect(page.getByTestId("mascot")).toHaveAttribute("data-state", /thinking|working/);
    await expect(page.getByTestId("rows-new")).toHaveAttribute("data-fresh", "true", { timeout: 60_000 });
    // Nothing changed while it was thinking.
    expect(await questions(page)).toEqual(now);
    await page.getByTestId("rows-new").click();
    await expect(row(page, "What did Carl write this week?")).toHaveCount(1);
    expect(await questions(page)).not.toContain("Film Carl's login bug");
    expect(jsonLines(setup.results).at(-1)!.text).toContain("Not kept");
  });
});

test("5. “I've filmed it” opens New video", async ({ page }) => {
  await seedHome(page);
  await page.getByRole("button", { name: "I've filmed it" }).click();
  await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
});

test("6. + takes a pasted link: a reel opens in Plan, a profile is saved and Home stays", async ({ page }) => {
  test.setTimeout(120_000);
  await seedHome(page);
  await page.getByTestId("home-more").click();
  await page.getByTestId("home-link").click();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveAttribute("placeholder", "Paste a link");
  await box(page).fill("https://www.instagram.com/reefcity/");
  await box(page).press("Enter");
  await expect(page.getByTestId("home-note")).toHaveText("Saved. I'll look for their new reels.");
  expect(await page.evaluate(() => localStorage.getItem("cobble-buddy"))).toContain("reefcity");
  await expect(box(page)).toHaveValue("");
  await box(page).fill("https://www.instagram.com/reel/p30reel0001/");
  await box(page).press("Enter");
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("insp-panel").or(page.getByTestId("inspiration-panel")).or(page.getByTestId("link-card")).or(page.getByText(/p30reel0001|Instagram/).first()).first()).toBeVisible({ timeout: 30_000 });
});

test("6b. a pasted script goes in as the script, line by line", async ({ page }) => {
  const script = ["My app got banned from the store on a Tuesday.", "The email had one sentence and no name on it.", "So I read every rule, twice, with a highlighter.", "It was the word free, in one screenshot.", "I changed one word and it was back by lunch.", "Read the rules before you read the reviews."];
  await seedHome(page);
  await page.getByTestId("home-more").click();
  await page.getByTestId("home-script").click();
  await box(page).fill(script.join("\n"));
  await box(page).press("Enter");
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await brief(page)).lines, { timeout: 20_000 }).toEqual(script);
});

test("6c. pictures from + are attached, and are never clips", async ({ page }) => {
  await seedHome(page);
  await page.getByTestId("home-more").click();
  await page.getByTestId("home-picture-files").setInputFiles({ name: "bug.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("home-attached")).toContainText("bug.png");
  await box(page).fill("This is what I saw on Monday");
  await box(page).press("Enter");
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await brief(page)).story).toBe("This is what I saw on Monday");
  expect(await page.evaluate(async () => (await import("/src/stores/project-store.ts" as string)).useProjectStore.getState().project.mediaLibrary.items.length)).toBe(0);
  expect(await page.evaluate(async () => (await import("/src/stores/plan-refs-store.ts" as string)).usePlanRefs.getState().draft.length)).toBe(1);
});

test("7. old videos with no name get one from what is in them; a typed name and the dates stay", async ({ page }) => {
  const old: Video[] = [
    { id: "v-hook", name: "Untitled video", ago: 3 * DAY, hook: "My app got banned on a Tuesday, and here is why.", plan: { lines: 5, clips: 0 } },
    { id: "v-story", name: "Untitled video", ago: 4 * DAY, story: "I spent four days fixing one export bug", plan: { lines: 0, clips: 0 } },
    { id: "v-said", name: "New video", ago: 5 * DAY, said: "Nobody told me coral grows this slowly.", seconds: 12, picture: 1, plan: { lines: 0, clips: 2, timelineClips: 2 } },
    { id: "v-typed", name: "asdf", ago: 6 * DAY, hook: "Another hook entirely.", plan: { lines: 4, clips: 0 } },
    { id: "v-nothing", name: "Untitled video", ago: 7 * DAY, plan: { lines: 0, clips: 0 } },
    { id: "v-dark", name: "Untitled video", ago: 8 * DAY, seconds: 9, plan: { lines: 0, clips: 1, timelineClips: 1 } },
  ];
  await seedHome(page, { videos: old });
  const names = page.getByTestId("project-name");
  await expect(names).toHaveCount(5);
  await expect.poll(async () => (await names.allInnerTexts()).slice(0, 3).join(" | ")).not.toMatch(/Untitled|New video|from/);
  const shown = await names.allInnerTexts();
  expect(shown[3]).toBe("asdf");
  for (const name of shown) expect(name.split(/\s+/).length, name).toBeLessThanOrEqual(5);
  await expect(page.locator("body")).not.toContainText("Untitled video");
  // Nothing filmed yet: the hook is the picture.
  await expect(page.getByTestId("project-card").first().getByTestId("project-hook")).toContainText("My app got banned");
  await expect(page.getByTestId("videos-empty")).toHaveText("1 empty draft");
  // Kept in the save, and not an edit.
  const saves = await page.evaluate(async () => (await (await import("/src/services/projects.ts" as string)).listProjects()).map((one: { id: string; name: string; editedAt: number }) => [one.id, one.name, one.editedAt]));
  const hook = saves.find(([id]: string[]) => id === "v-hook")!;
  expect(hook[1]).toBe(shown[0]);
  expect(Date.now() - hook[2]).toBeGreaterThan(2.9 * DAY);
});

test("8. the connection is a button only when something needs doing", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await seedHome(page);
  await expect(page.getByTestId("home-connect")).toHaveText("Connect Claude", { timeout: 20_000 });
  await withAgent(page, port, async () => {
    await expect(page.getByTestId("home-connect")).toHaveCount(0);
    await expect(page.locator(".cb-home-bar")).toHaveText(/^Cobble.*P$/s);
    await page.getByTestId("profile-menu").click();
    await expect(page.getByTestId("menu-agent")).toHaveText("Claude connected");
    await page.keyboard.press("Escape");
  });
  await expect(page.getByTestId("home-connect")).toBeVisible({ timeout: 45_000 });
});

test("9. an account with their name is asked about once, as a row", async ({ page }) => {
  await page.addInitScript(() => { if (window === window.top && !localStorage.getItem("cobble-buddy")) localStorage.setItem("cobble-buddy", JSON.stringify({ creators: [{ handle: "pip.makes", name: "Pip Makes", savedAt: 1 }], reels: [], pending: [] })); });
  await seedHome(page);
  await row(page, "Is @pip.makes you?").getByTestId("row-ask").click();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByTestId("home-note")).toContainText("Then those are your videos.");
  await expect(question(page)).toHaveText("What are we making?");
  await page.reload();
  await expect(page.getByTestId("home-row")).toHaveCount(3, { timeout: 60_000 });
  expect(await questions(page)).not.toContain("Is @pip.makes you?");
});
