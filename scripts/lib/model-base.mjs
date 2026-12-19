// The same rule as apps/web/src/workers/model-base.ts, for the deploy script: an https address (http only for a local
// stand-in), with one trailing slash. Empty when it is not one.
export function resolveModelBase(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  let url;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return "";
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}
