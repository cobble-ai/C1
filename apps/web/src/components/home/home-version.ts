/** The three Homes of prompt 28, at /?home=1, 2 and 3. Without it, the one the judges chose. */
export type HomeVersion = "1" | "2" | "3";
export const HOME_VERSIONS: readonly HomeVersion[] = ["1", "2", "3"];
export const HOME_DEFAULT: HomeVersion = "1";

export function homeAsked(): { version: HomeVersion; asked: boolean } {
  const asked = new URLSearchParams(window.location.search).get("home") as HomeVersion | null;
  return asked && HOME_VERSIONS.includes(asked) ? { version: asked, asked: true } : { version: HOME_DEFAULT, asked: false };
}
export function setHome(version: HomeVersion): void {
  const url = new URL(window.location.href);
  url.searchParams.set("home", version);
  window.history.replaceState(null, "", url);
}
