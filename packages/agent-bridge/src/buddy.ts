import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { IgError, type IgClient, type IgPost } from "./ig-client";
import { parseInstagramLink } from "./ig-links";
import {
  BLOCK_KINDS, BUDDY_EVERY_MS, BUDDY_FRESH_MS, BUDDY_LIMITS, FIRST_CHECK_DAYS, FIRST_CHECK_REELS, MAX_CREATORS, ONE_CREATOR_REELS, USUAL_REELS,
  type BuddyDay, type BuddyReel, type BuddyRun, type BuddyStatus, type SavedCreator,
} from "./buddy-types";

/**
 * The buddy's own research (prompt 26): it looks at the creators the person saved, on this computer, politely.
 *
 *  - Only saved creators. Logged out, always: nothing here can ask for a login.
 *  - At most 10 profile checks and 5 reel studies a day in total. Opening one reel's page is one study, whether it is
 *    a new reel or an older one read for its numbers (the profile page shows none, logged out).
 *  - The Instagram client's one-at-a-time queue and pauses, with a longer pause between creators.
 *  - The first block, login wall or rate limit ends the day. So does a page Cobble can't read any more.
 *  - It starts with the bridge, then at most every 6 hours while an editor is open, and never while the agent works:
 *    a run that starts in the middle makes it wait, and it carries on after.
 *  - What it keeps is one file, buddy.json, in the bridge's own folder. forget() deletes it and every video.
 */
export interface BuddyOptions {
  dir: string;
  client: IgClient;
  /** A chat or edit run is going. */
  busy?: () => boolean;
  /** An editor is open. The six-hour checks need one; the check at the start does not. */
  open?: () => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** The pause between two creators and two reels, on top of the client's own. */
  pauseMs?: number;
  limits?: { profileChecks: number; reelStudies: number };
}

interface Kept {
  creators: SavedCreator[];
  reels: BuddyReel[];
  day: BuddyDay;
  lastRun?: BuddyRun;
}

/** The date on this computer, so a day ends at the person's midnight. */
export function localDate(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const newDay = (at: number): BuddyDay => ({ date: localDate(at), profileChecks: 0, reelStudies: 0, requests: 0 });
/** The most reels remembered for one creator: their last 12 and a few new ones. */
const KEEP_REELS = 24;

class Interrupted extends Error {}

export class Buddy {
  private kept: Kept;
  private loaded: Promise<void> | null = null;
  private current: Promise<BuddyRun> | null = null;
  private waiting = false;
  /** Since this bridge started. */
  private startedRun = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly limits: { profileChecks: number; reelStudies: number };
  private saving: Promise<void> = Promise.resolve();
  /** Forget everything happened during a run: what it still holds is not written back. */
  private epoch = 0;

  constructor(private readonly options: BuddyOptions) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.limits = options.limits ?? BUDDY_LIMITS;
    this.kept = { creators: [], reels: [], day: newDay(this.now()) };
  }

  private get file(): string {
    return join(this.options.dir, "buddy.json");
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const kept = JSON.parse(await readFile(this.file, "utf8")) as Partial<Kept>;
        this.kept = {
          creators: Array.isArray(kept.creators) ? kept.creators : [],
          reels: Array.isArray(kept.reels) ? kept.reels : [],
          day: kept.day && typeof kept.day.date === "string" ? kept.day : newDay(this.now()),
          ...(kept.lastRun ? { lastRun: kept.lastRun } : {}),
        };
      } catch {
        // Nothing kept yet.
      }
    })();
    return this.loaded;
  }

  /** Written whole, then moved into place, so a crash never leaves half a file (and never resets the day's count). */
  private save(): Promise<void> {
    const text = JSON.stringify(this.kept, null, 1);
    this.saving = this.saving.catch(() => undefined).then(async () => {
      await mkdir(this.options.dir, { recursive: true });
      await writeFile(`${this.file}.new`, text, { mode: 0o600 });
      await rename(`${this.file}.new`, this.file);
    });
    return this.saving;
  }

  private today(): BuddyDay {
    if (this.kept.day.date !== localDate(this.now())) this.kept.day = newDay(this.now());
    return this.kept.day;
  }

  async status(): Promise<BuddyStatus> {
    await this.load();
    const day = this.today();
    const nextAt = this.kept.creators.length && !day.stopped && this.kept.lastRun ? this.kept.lastRun.at + BUDDY_EVERY_MS : undefined;
    return {
      creators: this.kept.creators, reels: this.kept.reels, day, limits: this.limits,
      running: this.current !== null, waiting: this.waiting,
      ...(this.kept.lastRun ? { lastRun: this.kept.lastRun } : {}),
      ...(nextAt ? { nextAt } : {}),
    };
  }

  /** Save a creator from a profile link or @handle. No request is made. */
  async addCreator(input: string, name = ""): Promise<{ creator: SavedCreator } | { error: string }> {
    await this.load();
    const link = parseInstagramLink(input) ?? parseInstagramLink(`@${input.trim().replace(/^@/, "")}`);
    if (!link || link.kind !== "profile") return { error: "That isn't an Instagram profile. Paste a profile link, or a name like @natgeo." };
    const handle = link.handle.toLowerCase();
    const known = this.kept.creators.find((creator) => creator.handle === handle);
    if (known) return { creator: known };
    if (this.kept.creators.length >= MAX_CREATORS) return { error: `You can save ${MAX_CREATORS} creators. Remove one first.` };
    const creator: SavedCreator = { handle, name: name.trim().slice(0, 80) || `@${handle}`, savedAt: this.now() };
    this.kept.creators = [...this.kept.creators, creator];
    await this.save();
    return { creator };
  }

  /** "Is this you?": the person's own account, or not. Only one account is theirs. */
  async markOwn(input: string, own: boolean): Promise<boolean> {
    await this.load();
    const handle = input.trim().replace(/^@/, "").toLowerCase();
    const creator = this.kept.creators.find((one) => one.handle === handle);
    if (!creator) return false;
    if (own) for (const other of this.kept.creators) if (other.own) other.own = false;
    creator.own = own;
    await this.save();
    return true;
  }

  /** Removes the creator and everything the buddy kept about them, videos included. */
  async removeCreator(input: string): Promise<boolean> {
    await this.load();
    const handle = input.trim().replace(/^@/, "").toLowerCase();
    if (!this.kept.creators.some((creator) => creator.handle === handle)) return false;
    const gone = this.kept.reels.filter((reel) => reel.handle === handle);
    this.kept.creators = this.kept.creators.filter((creator) => creator.handle !== handle);
    this.kept.reels = this.kept.reels.filter((reel) => reel.handle !== handle);
    if (this.kept.day.studied) delete this.kept.day.studied[handle];
    await this.save();
    for (const reel of gone) if (reel.downloaded) await this.options.client.cacheDelete(reel.code, false).catch(() => undefined);
    return true;
  }

  /** The editor read these reels and asked for ideas: the videos go, the numbers stay. */
  async markUsed(codes: readonly string[]): Promise<void> {
    await this.load();
    for (const reel of this.kept.reels) {
      if (!codes.includes(reel.code)) continue;
      reel.used = true;
      if (reel.downloaded) await this.options.client.cacheDelete(reel.code, true).catch(() => undefined);
      reel.downloaded = false;
    }
    await this.save();
  }

  /** Forget everything: creators, reels, numbers and videos. Today's count stays, or it would reset the limits. */
  async forget(): Promise<void> {
    await this.load();
    this.epoch += 1;
    const gone = this.kept.reels;
    // The day's counts stay, without whose reels they were.
    const { studied: _studied, ...day } = this.today();
    this.kept = { creators: [], reels: [], day };
    await this.saving.catch(() => undefined);
    await rm(`${this.file}.new`, { force: true });
    await this.save();
    for (const reel of gone) if (reel.opened) await this.options.client.cacheDelete(reel.code, false).catch(() => undefined);
  }

  /** Keep the schedule: a look once a minute at whether a check is due. */
  start(everyMs = 60_000): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** What is due now, if anything. */
  async due(): Promise<BuddyRun["why"] | null> {
    await this.load();
    if (this.current || !this.kept.creators.length || this.today().stopped) return null;
    if (!this.startedRun || this.waiting) return "start";
    const last = this.kept.lastRun?.at ?? 0;
    if (this.now() - last < BUDDY_EVERY_MS) return null;
    return this.options.open && !this.options.open() ? null : "schedule";
  }

  async tick(): Promise<BuddyRun | null> {
    const why = await this.due();
    if (!why) return null;
    if (this.options.busy?.()) { this.waiting = true; return null; }
    return this.run(why);
  }

  /** One check, now. Never two at once: a second caller gets the one that is running. */
  run(why: BuddyRun["why"]): Promise<BuddyRun> {
    this.current ??= this.check(why).finally(() => { this.current = null; });
    return this.current;
  }

  private guard(): void {
    if (this.options.busy?.()) throw new Interrupted();
  }

  private async check(why: BuddyRun["why"]): Promise<BuddyRun> {
    await this.load();
    const epoch = this.epoch;
    const { client } = this.options;
    const before = client.requests;
    const run: BuddyRun = { at: this.now(), why, checked: [], found: [], requests: 0 };
    this.startedRun = true;
    this.waiting = false;
    const pause = this.options.pauseMs ?? 4_000;
    let counted = before;
    const count = () => { this.today().requests += client.requests - counted; counted = client.requests; };
    try {
      if (!this.kept.creators.length) run.note = "No creators are saved yet.";
      else if (this.today().stopped) run.note = this.today().stopped!.message;
      else {
        // The ones waiting longest first, so ten checks a day go round everyone.
        const list = [...this.kept.creators].sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0));
        for (const creator of list) {
          if (why !== "asked" && creator.checkedAt && this.now() - creator.checkedAt < BUDDY_FRESH_MS) continue;
          if (this.today().profileChecks >= this.limits.profileChecks) { run.note = "That's today's limit for looking at profiles. It carries on tomorrow."; break; }
          this.guard();
          if (run.checked.length) await this.sleep(pause);
          this.today().profileChecks += 1;
          try {
            const profile = await client.profile(`@${creator.handle}`);
            if (epoch !== this.epoch) return run;
            creator.checkedAt = this.now();
            delete creator.problem;
            if ("name" in profile && profile.name) creator.name = profile.name;
            run.checked.push(creator.handle);
            run.found.push(...this.notePosts(creator, profile.items));
          } catch (error) {
            if (!(error instanceof IgError) || BLOCK_KINDS.includes(error.kind) || error.kind === "network") throw error;
            creator.checkedAt = this.now();
            creator.problem = error.message;
          } finally {
            count();
            if (epoch === this.epoch) await this.save();
          }
        }
        await this.study(run, epoch, pause, count);
      }
    } catch (error) {
      if (error instanceof Interrupted) {
        this.waiting = true;
        run.note = "It stopped to let Cobble work, and carries on after.";
      } else if (error instanceof IgError && BLOCK_KINDS.includes(error.kind)) {
        const message = error.kind === "rate_limited" ? "Instagram asked Cobble to slow down, so it stopped looking for today."
          : error.kind === "login_needed" ? "Instagram asked for a login, so Cobble stopped looking for today. It never logs in."
          : "Instagram's page looked different from what Cobble can read, so it stopped looking for today.";
        this.today().stopped = { at: this.now(), kind: error.kind, message };
        run.note = message;
      } else {
        run.note = "Cobble couldn't reach Instagram. It tries again later.";
      }
    }
    count();
    run.requests = client.requests - before;
    if (epoch !== this.epoch) return run;
    this.kept.lastRun = run;
    await this.save();
    return run;
  }

  /** A profile's newest posts: which reels are new, and the rest as the creator's usual. Returns the new codes. */
  private notePosts(creator: SavedCreator, posts: readonly IgPost[]): string[] {
    const known = new Set(this.kept.reels.filter((reel) => reel.handle === creator.handle).map((reel) => reel.code));
    const first = known.size === 0;
    const reels = posts.filter((post) => post.kind === "reel" || post.kind === "video").sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0));
    const recent = this.now() / 1000 - FIRST_CHECK_DAYS * 86_400;
    const newest = reels.reduce((max, post) => Math.max(max, known.has(post.code) ? post.postedAt ?? 0 : 0), 0);
    const added: BuddyReel[] = reels.filter((post) => !known.has(post.code)).map((post, index) => ({
      code: post.code, handle: creator.handle, url: post.url, postedAt: post.postedAt, foundAt: this.now(),
      // The first look finds a whole page of reels: only the last two weeks' newest few are news. After that, one that
      // is older than what is known already (an old reel moved up by a delete or a pin) is not news either.
      fresh: first ? index < FIRST_CHECK_REELS && (post.postedAt ?? 0) >= recent : (post.postedAt ?? 0) > newest,
      likes: post.likes, comments: null, views: post.views, caption: post.caption, questions: [], commentsRead: 0,
    }));
    const mine = [...this.kept.reels.filter((reel) => reel.handle === creator.handle), ...added].sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).slice(0, KEEP_REELS);
    this.kept.reels = [...this.kept.reels.filter((reel) => reel.handle !== creator.handle), ...mine];
    return added.filter((reel) => reel.fresh).map((reel) => reel.code);
  }

  /**
   * The reel to open next: the new ones, then older ones of the creators with something new, for their usual numbers.
   * Creators take turns, the one with the fewest opened today first; one that has had its share waits until no other
   * saved creator has a reel left to open.
   */
  private next(): BuddyReel | undefined {
    const studied = this.today().studied ?? {};
    const had = (reel: BuddyReel) => studied[reel.handle] ?? 0;
    const waiting = this.queue();
    const over = (reel: BuddyReel) => had(reel) >= ONE_CREATOR_REELS && waiting.some((other) => other.handle !== reel.handle);
    return waiting.map((reel, index) => ({ reel, index }))
      .sort((a, b) => Number(over(a.reel)) - Number(over(b.reel)) || Number(b.reel.fresh) - Number(a.reel.fresh) || had(a.reel) - had(b.reel) || a.index - b.index)[0]?.reel;
  }

  private queue(): BuddyReel[] {
    const newestFirst = [...this.kept.reels].sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0));
    const fresh = newestFirst.filter((reel) => reel.fresh && !reel.opened);
    const older = this.kept.creators.flatMap((creator) => {
      const mine = newestFirst.filter((reel) => reel.handle === creator.handle);
      return mine.slice(0, USUAL_REELS + 1).filter((reel) => !reel.fresh && !reel.opened).map((reel, index) => ({ reel, index, any: mine.some((one) => one.fresh) }));
    }).sort((a, b) => Number(b.any) - Number(a.any) || a.index - b.index).map((entry) => entry.reel);
    return [...fresh, ...older];
  }

  private async study(run: BuddyRun, epoch: number, pause: number, count: () => void): Promise<void> {
    for (let reel = this.next(); reel; reel = this.next()) {
      if (this.today().reelStudies >= this.limits.reelStudies) { run.note ??= "That's today's limit for opening reels. It carries on tomorrow."; return; }
      this.guard();
      await this.sleep(pause);
      const day = this.today();
      day.reelStudies += 1;
      day.studied = { ...day.studied, [reel.handle]: (day.studied?.[reel.handle] ?? 0) + 1 };
      try {
        // Their own account's videos are read for their numbers only: there is nothing in them to learn from.
        const video = reel.fresh && !this.kept.creators.some((creator) => creator.handle === reel.handle && creator.own);
        const opened = video ? (await this.options.client.download(reel.url)).reel : await this.options.client.reel(reel.url);
        if (epoch !== this.epoch) { await this.options.client.cacheDelete(reel.code, false).catch(() => undefined); return; }
        Object.assign(reel, {
          opened: true, readAt: this.now(), downloaded: video, likes: opened.likes, comments: opened.comments, views: opened.views,
          postedAt: opened.postedAt ?? reel.postedAt, caption: opened.caption.slice(0, 600), questions: opened.questions ?? [], commentsRead: opened.commentsRead ?? 0,
        });
      } catch (error) {
        if (!(error instanceof IgError) || BLOCK_KINDS.includes(error.kind) || error.kind === "network") throw error;
        // Gone, private or a photo: not one to try again.
        Object.assign(reel, { opened: true, readAt: this.now(), fresh: false });
      } finally {
        count();
        if (epoch === this.epoch) await this.save();
      }
    }
  }
}
