/**
 * Centralized API endpoint configuration.
 *
 * All external service URLs should be defined here so they can be
 * swapped for different environments or self-hosted instances.
 */

const isDev = import.meta.env.DEV;

/**
 * Cloud services (collaboration, cloud templates, share links). Cobble runs none, so a production build has none unless
 * VITE_COBBLE_CLOUD_URL names one at build time. Upstream OpenReel's hosts are never used.
 */
const configuredCloud = String(import.meta.env.VITE_COBBLE_CLOUD_URL ?? "").trim().replace(/\/+$/, "");
export const OPENREEL_CLOUD_URL = isDev ? "http://localhost:8787" : configuredCloud;

/** Media share links, on the same cloud service. Empty: share links are not offered. */
export const SHARE_API_URL = OPENREEL_CLOUD_URL;

/** False when this build has no cloud service, so nothing that needs one is shown. */
export const CLOUD_SERVICES = OPENREEL_CLOUD_URL !== "";

/**
 * Third-party API base URLs.
 * These are used by the api-proxy service in dev mode (direct calls)
 * and by the Cloudflare Pages Function proxy in production.
 * Application code should use apiFetch() from services/api-proxy.ts
 * instead of importing these directly.
 */
