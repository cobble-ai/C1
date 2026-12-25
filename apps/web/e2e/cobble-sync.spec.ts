import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mailCatcher } from "../../../packages/sync-server/test/mail-catcher";
import { openBlank } from "./home-doors";

/**
 * Optional login and sync (prompt 9, part 5), against a real sync server on this computer and a mail catcher.
 *
 *   OPENREEL_E2E_PORT=<free port> VITE_COBBLE_SYNC_URL=http://localhost:<another free port> \
 *     npx playwright test -c playwright.audit.config.ts cobble-sync
 *
 * The server runs from packages/sync-server/src/main.ts, as someone would run it, with SQLite in a temp file.
 */
const SYNC_URL = process.env.VITE_COBBLE_SYNC_URL ?? "";
const SYNC_PORT = Number(new URL(SYNC_URL || "http://localhost:1").port);
const EDITOR_ORIGIN = `http://localhost:${process.env.OPENREEL_E2E_PORT ?? 5391}`;
const serverDir = fileURLToPath(new URL("../../../packages/sync-server/", import.meta.url));

test.skip(!SYNC_URL, "needs VITE_COBBLE_SYNC_URL pointing at a free localhost port");

let server: ChildProcess | undefined;
let mail: Awaited<ReturnType<typeof mailCatcher>>;

test.beforeAll(async () => {
  mail = await mailCatcher();
  server = spawn(`${serverDir}node_modules/.bin/tsx`, ["src/main.ts"], {
    cwd: serverDir,
    env: {
      ...process.env,
      PORT: String(SYNC_PORT),
      HOST: "localhost",
      COBBLE_SYNC_PUBLIC_URL: SYNC_URL,
      COBBLE_SYNC_SECRET: "e2e-only-secret-e2e-only-secret-0123456789",
      COBBLE_EDITOR_ORIGINS: EDITOR_ORIGIN,
      DATABASE_URL: `${process.env.TMPDIR ?? "/tmp"}/cobble-sync-e2e-${Date.now()}.sqlite`,
      SMTP_URL: mail.url,
      MAIL_FROM: "Cobble <codes@cobble.test>",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr?.on("data", (chunk: Buffer) => process.stderr.write(`[sync] ${chunk}`));
  await expect.poll(async () => fetch(`${SYNC_URL}/health`).then((r) => r.status, () => 0), { timeout: 30_000 }).toBe(200);
});

test.afterAll(async () => {
  server?.kill();
  await mail?.close();
});

interface Profile {
  context: BrowserContext;
  page: Page;
}

async function profile(browser: Browser): Promise<Profile> {
  const context = await browser.newContext({ baseURL: EDITOR_ORIGIN });
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto("/");
  // The sign-in control lives in the editor's top bar.
  await openBlank(page);
  await expect(page.getByTestId("sync-button")).toBeVisible({ timeout: 30_000 });
  return { context, page };
}

async function signIn({ page }: Profile, email: string) {
  await page.getByTestId("sync-button").click();
  await page.getByTestId("sync-email").fill(email);
  const before = mail.messages.length;
  await page.getByTestId("sync-send-code").click();
  const code = await mail.codeFor(email, before);
  await page.getByTestId("sync-code").fill(code);
  await page.getByTestId("sync-enter-code").click();
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-status", "synced", { timeout: 15_000 });
}

/** The editor's own style store (the dev server serves each module once, so this is the app's instance). */
const styles = (page: Page) =>
  page.evaluate(async () => {
    const store = await import(/* @vite-ignore */ "/src/stores/style-store.ts");
    return store.useStyleStore.getState().styles.map((style: { id: string; name: string }) => ({ id: style.id, name: style.name }));
  });

const syncNow = (page: Page) => page.evaluate(() => (window as unknown as { __cobbleSync: { syncNow(): Promise<void> } }).__cobbleSync.syncNow());

async function exportFor(context: BrowserContext) {
  const cookie = (await context.cookies(SYNC_URL)).map((c) => `${c.name}=${c.value}`).join("; ");
  const res = await fetch(`${SYNC_URL}/v1/export`, { headers: { cookie, origin: EDITOR_ORIGIN, "x-cobble-sync": "1" } });
  return { status: res.status, data: res.status === 200 ? await res.json() : null };
}

test("sync: an edit in one browser shows in the other, last write wins, the old version is kept, and another user sees none of it", async ({ browser }) => {
  test.setTimeout(120_000);
  const laptop = await profile(browser);
  const phone = await profile(browser);
  await signIn(laptop, "same@cobble.test");
  await signIn(phone, "same@cobble.test");

  // The session cookie is httpOnly: the page cannot read it.
  expect(await laptop.page.evaluate(() => document.cookie)).not.toContain("session_token");
  const sessionCookie = (await laptop.context.cookies(SYNC_URL)).find((c) => c.name === "cobble.session_token")!;
  expect(sessionCookie.httpOnly).toBe(true);
  expect(sessionCookie.sameSite).toBe("Lax");

  // Made on the laptop, shown on the phone.
  const id = await laptop.page.evaluate(async () => {
    const store = await import(/* @vite-ignore */ "/src/stores/style-store.ts");
    return store.useStyleStore.getState().create("Punchy").id as string;
  });
  await syncNow(laptop.page);
  await syncNow(phone.page);
  await expect.poll(() => styles(phone.page)).toEqual([{ id, name: "Punchy" }]);

  // Both rename it; the phone's is later, so it wins everywhere.
  const rename = (page: Page, name: string) =>
    page.evaluate(async ([styleId, value]) => {
      const store = await import(/* @vite-ignore */ "/src/stores/style-store.ts");
      store.useStyleStore.getState().rename(styleId, value);
    }, [id, name] as const);
  await rename(laptop.page, "From the laptop");
  await laptop.page.waitForTimeout(20);
  await rename(phone.page, "From the phone");
  await syncNow(phone.page);
  await syncNow(laptop.page);
  await syncNow(phone.page);
  await expect.poll(() => styles(laptop.page)).toEqual([{ id, name: "From the phone" }]);
  await expect.poll(() => styles(phone.page)).toEqual([{ id, name: "From the phone" }]);
  await expect(laptop.page.getByTestId("sync-status")).toHaveAttribute("data-status", "synced");

  // The versions it replaced are kept on the server.
  const mine = await exportFor(laptop.context);
  expect(mine.data.records.map((r: { data: { name: string } }) => r.data.name)).toEqual(["From the phone"]);
  expect(mine.data.history.map((r: { data: { name: string } }) => r.data.name)).toContain("Punchy");

  // Someone else signs in on a third browser and sees nothing of it.
  const other = await profile(browser);
  await signIn(other, "someone-else@cobble.test");
  await syncNow(other.page);
  expect(await styles(other.page)).toEqual([]);
  const theirs = await exportFor(other.context);
  expect(theirs.data.records).toEqual([]);
  expect(JSON.stringify(theirs.data)).not.toContain("From the phone");

  // They delete their account from the menu: signed out, and the server no longer knows the session.
  await other.page.getByTestId("sync-status").click();
  await other.page.getByTestId("sync-delete").click();
  await other.page.getByTestId("sync-delete-confirm").click();
  await expect(other.page.getByTestId("sync-button")).toBeVisible();
  expect((await exportFor(other.context)).status).toBe(401);

  // The first user's data is untouched.
  expect((await exportFor(phone.context)).data.records).toHaveLength(1);

  // Sign out from the menu.
  await laptop.page.getByTestId("sync-status").click();
  await laptop.page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(laptop.page.getByTestId("sync-button")).toBeVisible();
  expect((await exportFor(laptop.context)).status).toBe(401);

  await Promise.all([laptop.context.close(), phone.context.close(), other.context.close()]);
});
