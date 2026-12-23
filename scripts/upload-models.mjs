#!/usr/bin/env node
// Mirrors the web editor's speech models from Hugging Face into your own R2 bucket, through R2's S3-compatible API.
// You run this with your own R2 API token (DEPLOY-WEB.md, step 2). Nothing is stored on disk: each file streams
// from Hugging Face to R2 in parts (several files are larger than wrangler's 315 MB upload limit).
//
//   R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=cobble-models node scripts/upload-models.mjs
//   node scripts/upload-models.mjs --dry-run      # lists the files and sizes, needs no token
//
// Files already in the bucket with the same size are skipped, so running it again is safe and quick.
import { CACHE_CONTROL, MODEL_SOURCE, PREFIX, contentType, modelFiles } from "./lib/model-files.mjs";
import { EMPTY_SHA256, encode, sha256Hex, sign } from "./lib/sigv4.mjs";

// Part sizes can be made small for tests; R2 needs every part but the last to be the same size, at least 5 MiB.
const PART = Number(process.env.COBBLE_UPLOAD_PART_BYTES) || 64 * 1024 * 1024;
const SINGLE_LIMIT = Number(process.env.COBBLE_UPLOAD_SINGLE_LIMIT) || 100 * 1024 * 1024;
const RETRIES = 4;

function env(name) {
  return (process.env[name] ?? "").trim();
}

export function config(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const source = env("COBBLE_MODEL_SOURCE") || MODEL_SOURCE;
  if (dryRun) return { dryRun, source };
  const missing = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"].filter((name) => !env(name));
  if (!env("R2_ACCOUNT_ID") && !env("R2_ENDPOINT")) missing.unshift("R2_ACCOUNT_ID");
  if (missing.length) {
    throw new Error(`Set ${missing.join(", ")} first (DEPLOY-WEB.md, step 2). Make an R2 API token with "Object Read & Write" on this bucket only.`);
  }
  return {
    dryRun,
    source,
    // R2_ENDPOINT is for tests against a local stand-in; normally the account's own S3 endpoint.
    endpoint: (env("R2_ENDPOINT") || `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`).replace(/\/+$/, ""),
    bucket: env("R2_BUCKET"),
    accessKeyId: env("R2_ACCESS_KEY_ID"),
    secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
  };
}

async function s3(cfg, method, key, { query = "", body, headers = {} } = {}) {
  const url = `${cfg.endpoint}/${cfg.bucket}/${encode(key, true)}${query ? `?${query}` : ""}`;
  const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256;
  const signed = sign({ method, url, headers, payloadHash, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey });
  delete signed.host;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { method, headers: signed, body });
      if (response.status >= 500 && attempt < RETRIES) throw new Error(`R2 answered ${response.status}`);
      return response;
    } catch (error) {
      if (attempt >= RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

async function sourceSize(url) {
  const response = await fetch(url, { method: "HEAD", redirect: "follow" });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(length)) return length;
  // Small text files come compressed, with no length on HEAD: count them.
  const whole = await fetch(url, { redirect: "follow", headers: { "accept-encoding": "identity" } });
  if (!whole.ok) throw new Error(`${url}: ${whole.status}`);
  return (await whole.arrayBuffer()).byteLength;
}

async function bucketSize(cfg, key) {
  const response = await s3(cfg, "HEAD", key);
  if (!response.ok) return null;
  const length = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(length)) return length;
  // R2's HEAD can come back without a length: ask for the first byte and read the total from Content-Range.
  const ranged = await s3(cfg, "GET", key, { headers: { range: "bytes=0-0" } });
  const total = /\/(\d+)\s*$/.exec(ranged.headers.get("content-range") ?? "")?.[1];
  if (total) return Number(total);
  // A plain 200 means the whole (small) file came back: count it.
  if (ranged.status === 200) return (await ranged.arrayBuffer()).byteLength;
  return null;
}

/** Reads a fetch body in fixed-size parts. */
async function* parts(body, size) {
  const reader = body.getReader();
  let chunks = [];
  let held = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) {
      chunks.push(value);
      held += value.byteLength;
      while (held >= size) {
        const all = Buffer.concat(chunks);
        yield all.subarray(0, size);
        const rest = all.subarray(size);
        chunks = rest.byteLength ? [rest] : [];
        held = rest.byteLength;
      }
    }
    if (done) break;
  }
  if (held) yield Buffer.concat(chunks);
}

async function upload(cfg, key, url, size, file, log) {
  const headers = { "content-type": contentType(file), "cache-control": CACHE_CONTROL };
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
  if (size <= SINGLE_LIMIT) {
    const body = Buffer.from(await response.arrayBuffer());
    const put = await s3(cfg, "PUT", key, { body, headers });
    if (!put.ok) throw new Error(`Upload of ${key} failed: ${put.status} ${await put.text()}`);
    return;
  }
  const created = await s3(cfg, "POST", key, { query: "uploads=", headers });
  const createdText = await created.text();
  const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(createdText)?.[1];
  if (!created.ok || !uploadId) throw new Error(`Could not start the upload of ${key}: ${created.status} ${createdText}`);
  const etags = [];
  let sent = 0;
  try {
    for await (const part of parts(response.body, PART)) {
      const number = etags.length + 1;
      const put = await s3(cfg, "PUT", key, { query: `partNumber=${number}&uploadId=${encode(uploadId)}`, body: part });
      if (!put.ok) throw new Error(`Part ${number} of ${key} failed: ${put.status} ${await put.text()}`);
      etags.push(put.headers.get("etag"));
      sent += part.byteLength;
      log(`  ${key}: ${Math.round((sent / size) * 100)}%`);
    }
    const xml = `<CompleteMultipartUpload>${etags.map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
    const done = await s3(cfg, "POST", key, { query: `uploadId=${encode(uploadId)}`, body: Buffer.from(xml), headers: { "content-type": "application/xml" } });
    if (!done.ok) throw new Error(`Could not finish ${key}: ${done.status} ${await done.text()}`);
  } catch (error) {
    await s3(cfg, "DELETE", key, { query: `uploadId=${encode(uploadId)}` }).catch(() => undefined);
    throw error;
  }
}

export async function main(argv = process.argv.slice(2), log = console.log) {
  const cfg = config(argv);
  const files = modelFiles();
  let total = 0;
  let skipped = 0;
  for (const entry of files) {
    const url = `${cfg.source.replace(/\/?$/, "/")}${entry.path}`;
    const key = `${PREFIX}${entry.path}`;
    const size = await sourceSize(url);
    total += size;
    if (cfg.dryRun) {
      log(`${(size / 1e6).toFixed(1).padStart(8)} MB  ${key}`);
      continue;
    }
    if ((await bucketSize(cfg, key)) === size) {
      skipped += 1;
      log(`already there: ${key}`);
      continue;
    }
    log(`uploading ${key} (${(size / 1e6).toFixed(1)} MB)`);
    await upload(cfg, key, url, size, entry.file, log);
    const after = await bucketSize(cfg, key);
    if (after !== size) throw new Error(`${key} is ${after} bytes in the bucket, expected ${size}.`);
  }
  log(`${files.length} files, ${(total / 1e9).toFixed(2)} GB${cfg.dryRun ? " (dry run, nothing uploaded)" : `, ${skipped} already there`}.`);
  return { files: files.length, total, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
