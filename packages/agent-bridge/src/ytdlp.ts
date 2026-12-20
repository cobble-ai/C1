import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * yt-dlp, the fallback for single reels when Cobble's own reader can't read Instagram's page (prompt 19, step 0).
 * Never bundled: downloaded the first time it's needed, after the person says yes, checked against the SHA-256 below,
 * and kept in the bridge's data folder. yt-dlp is released under the Unlicense (see LICENSES.md).
 */

export const YTDLP_VERSION = "2026.12.12";

interface Build {
  file: string;
  sha256: string;
  /** About how big, for the question. */
  mb: number;
}

/** The standalone builds of yt-dlp 2026.12.12 (from its SHA2-256SUMS), one per system. No Python needed. */
export const YTDLP_BUILDS: Record<string, Build> = {
  "darwin-arm64": { file: "yt-dlp_macos", sha256: "1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619", mb: 36 },
  "darwin-x64": { file: "yt-dlp_macos", sha256: "1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619", mb: 36 },
  "win32-x64": { file: "yt-dlp.exe", sha256: "4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6", mb: 24 },
  "linux-x64": { file: "yt-dlp_linux", sha256: "57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a", mb: 35 },
  "linux-arm64": { file: "yt-dlp_linux_aarch64", sha256: "13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a", mb: 35 },
};

export interface YtdlpStatus {
  installed: boolean;
  version: string | null;
  /** About how big the download is, for "Download it?". */
  mb: number | null;
  supported: boolean;
}

export class Ytdlp {
  private readonly build: Build | undefined;
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly dir: string,
    options: { platform?: string; arch?: string; fetch?: typeof fetch } = {},
  ) {
    this.build = YTDLP_BUILDS[`${options.platform ?? process.platform}-${options.arch ?? process.arch}`];
    this.fetcher = options.fetch ?? fetch;
  }

  get path(): string {
    return join(this.dir, "tools", this.build?.file ?? "yt-dlp");
  }

  async status(): Promise<YtdlpStatus> {
    let installed = false;
    try {
      installed = (await stat(this.path)).isFile();
    } catch {
      installed = false;
    }
    return { installed, version: installed ? await this.version() : null, mb: this.build?.mb ?? null, supported: Boolean(this.build) };
  }

  private version(): Promise<string | null> {
    return new Promise((resolve) => execFile(this.path, ["--version"], { timeout: 30_000 }, (error, stdout) => resolve(error ? null : stdout.trim() || null)));
  }

  /**
   * Downloads a release and checks it. With no tag, the pinned version and its known hash; "latest" (the Update
   * button) checks the file against that release's own SHA2-256SUMS.
   */
  async install(tag: string = YTDLP_VERSION): Promise<YtdlpStatus> {
    if (!this.build) throw new Error("yt-dlp has no build for this computer.");
    const base = tag === "latest" ? "https://github.com/yt-dlp/yt-dlp/releases/latest/download" : `https://github.com/yt-dlp/yt-dlp/releases/download/${tag}`;
    let expected = this.build.sha256;
    if (tag !== YTDLP_VERSION) {
      const sums = await (await this.fetcher(`${base}/SHA2-256SUMS`, { redirect: "follow" })).text();
      const line = sums.split("\n").find((row) => row.trim().endsWith(`  ${this.build?.file}`));
      if (!line) throw new Error("Couldn't check the yt-dlp download. Try again later.");
      expected = line.split(/\s+/)[0];
    }
    const response = await this.fetcher(`${base}/${this.build.file}`, { redirect: "follow" });
    if (!response.ok) throw new Error("Couldn't download yt-dlp. Check your internet connection and try again.");
    const bytes = Buffer.from(await response.arrayBuffer());
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (actual !== expected) throw new Error("The yt-dlp download didn't match its checksum, so Cobble threw it away.");
    await mkdir(join(this.dir, "tools"), { recursive: true });
    const temp = `${this.path}.part`;
    await writeFile(temp, bytes);
    await chmod(temp, 0o755);
    await rename(temp, this.path);
    return this.status();
  }

  async remove(): Promise<void> {
    await rm(this.path, { force: true });
  }

  /** Runs yt-dlp with arguments (never a shell). */
  run(args: string[], timeoutMs = 120_000): Promise<string> {
    return new Promise((resolve, reject) =>
      execFile(this.path, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) reject(new Error(/429|rate.?limit/i.test(stderr) ? "rate_limited" : /login|cookies/i.test(stderr) ? "login_needed" : "failed"));
        else resolve(stdout);
      }),
    );
  }
}
