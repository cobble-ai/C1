// node --test scripts/upload-models.test.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { modelFiles } from "./lib/model-files.mjs";
import { sha256Hex, sign, signingKey } from "./lib/sigv4.mjs";

test("SigV4 matches AWS's published example", () => {
  // https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html (example credentials)
  const secret = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
  assert.equal(signingKey(secret, "20150830", "us-east-1", "iam").toString("hex"), "c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9");
  const headers = sign({
    method: "GET",
    url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
    headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: secret,
    region: "us-east-1",
    service: "iam",
    now: new Date("2015-08-30T12:36:00Z"),
    contentSha256Header: false,
  });
  assert.match(headers.authorization, /Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7$/);
});

function listen(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("mirrors every file, in parts when large, and skips what is already there", async () => {
  const bytes = (path) => Buffer.alloc(path.endsWith(".onnx") ? 12 * 1024 * 1024 + 7 : 300, path.length % 251);
  const source = await listen((req, res) => {
    const body = bytes(decodeURIComponent(req.url));
    res.writeHead(200, { "content-length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  const objects = new Map();
  const uploads = new Map();
  const seen = { multipart: 0, single: 0, unsigned: 0, ranged: 0 };
  // R2's HEAD can answer without a length (prompt 24's fix): the second pass plays that.
  let headWithoutLength = false;
  const s3 = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, "http://x");
    if (!/^AWS4-HMAC-SHA256 Credential=test-key\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(req.headers.authorization ?? "") || req.headers["x-amz-content-sha256"] !== sha256Hex(body)) {
      seen.unsigned += 1;
      res.writeHead(403).end();
      return;
    }
    const key = decodeURIComponent(url.pathname.replace(/^\/test-bucket\//, ""));
    if (req.method === "HEAD") {
      const found = objects.get(key);
      if (found && headWithoutLength) res.writeHead(200, { "transfer-encoding": "chunked" }).end();
      else res.writeHead(found ? 200 : 404, found ? { "content-length": found.body.length } : {}).end();
    } else if (req.method === "GET" && req.headers.range === "bytes=0-0") {
      const found = objects.get(key);
      seen.ranged += 1;
      if (!found) res.writeHead(404).end();
      else res.writeHead(206, { "content-range": `bytes 0-0/${found.body.length}`, "content-length": 1 }).end(found.body.subarray(0, 1));
    } else if (req.method === "POST" && url.searchParams.has("uploads")) {
      const id = `u${uploads.size + 1}`;
      uploads.set(id, { key, parts: new Map(), type: req.headers["content-type"], cache: req.headers["cache-control"] });
      res.end(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    } else if (req.method === "PUT" && url.searchParams.has("partNumber")) {
      uploads.get(url.searchParams.get("uploadId")).parts.set(Number(url.searchParams.get("partNumber")), body);
      res.writeHead(200, { etag: `"p${url.searchParams.get("partNumber")}"` }).end();
    } else if (req.method === "POST" && url.searchParams.has("uploadId")) {
      const upload = uploads.get(url.searchParams.get("uploadId"));
      const numbers = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((m) => Number(m[1]));
      objects.set(upload.key, { body: Buffer.concat(numbers.map((n) => upload.parts.get(n))), type: upload.type, cache: upload.cache });
      seen.multipart += 1;
      res.end("<CompleteMultipartUploadResult/>");
    } else if (req.method === "PUT") {
      objects.set(key, { body, type: req.headers["content-type"], cache: req.headers["cache-control"] });
      seen.single += 1;
      res.end();
    } else res.writeHead(400).end();
  });
  Object.assign(process.env, {
    COBBLE_MODEL_SOURCE: `http://127.0.0.1:${source.address().port}/`,
    R2_ENDPOINT: `http://127.0.0.1:${s3.address().port}`,
    R2_BUCKET: "test-bucket",
    R2_ACCESS_KEY_ID: "test-key",
    R2_SECRET_ACCESS_KEY: "test-secret",
    COBBLE_UPLOAD_PART_BYTES: String(5 * 1024 * 1024),
    COBBLE_UPLOAD_SINGLE_LIMIT: String(1024 * 1024),
  });
  try {
    const { main } = await import("./upload-models.mjs");
    const first = await main([], () => undefined);
    const files = modelFiles();
    assert.equal(first.files, files.length);
    assert.equal(seen.unsigned, 0);
    for (const entry of files) {
      const object = objects.get(`models/${entry.path}`);
      assert.ok(object, entry.path);
      assert.ok(object.body.equals(bytes(`/${entry.path}`)), `${entry.path} arrived whole`);
      assert.equal(object.cache, "public, max-age=31536000, immutable");
      assert.equal(object.type, entry.file.endsWith(".json") ? "application/json" : "application/octet-stream");
    }
    assert.equal(seen.multipart, files.filter((f) => f.file.endsWith(".onnx")).length);
    const again = await main([], () => undefined);
    assert.equal(again.skipped, files.length);
    // HEAD with no length: the size comes from a ranged GET, so everything is still skipped (it was NaN before).
    headWithoutLength = true;
    const third = await main([], () => undefined);
    assert.equal(third.skipped, files.length);
    assert.equal(seen.ranged, files.length);
  } finally {
    source.close();
    s3.close();
  }
});

test("refuses to start without the token, and names what is missing", async () => {
  const { config } = await import("./upload-models.mjs");
  const saved = { ...process.env };
  for (const name of ["R2_ACCOUNT_ID", "R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) delete process.env[name];
  try {
    assert.throws(() => config([]), /Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY/);
    assert.equal(config(["--dry-run"]).dryRun, true);
  } finally {
    Object.assign(process.env, saved);
  }
});
