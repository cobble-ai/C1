/**
 * Where the browser's speech models come from: a build setting, VITE_COBBLE_MODEL_BASE, the address of a folder laid
 * out as `<model id>/resolve/main/<file>` (Hugging Face's own layout, and what scripts/upload-models.mjs writes to R2).
 * The dev server and the desktop app fall back to Hugging Face. A web build without the setting has no model host, and
 * says so instead of failing quietly.
 */
export const MODELS_NOT_SET_UP = "Speech models aren't set up on this site.";
export const HUGGING_FACE_BASE = "https://huggingface.co/";

export function resolveModelBase(configured: unknown, fallbackToHuggingFace: boolean): string {
  const value = typeof configured === "string" ? configured.trim() : "";
  if (!value) return fallbackToHuggingFace ? HUGGING_FACE_BASE : "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return "";
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}

export const MODEL_BASE = resolveModelBase(
  import.meta.env.VITE_COBBLE_MODEL_BASE,
  import.meta.env.DEV === true || import.meta.env.VITE_COBBLE_DESKTOP_BUILD === "1",
);

export const modelsSetUp = (): boolean => MODEL_BASE !== "";
