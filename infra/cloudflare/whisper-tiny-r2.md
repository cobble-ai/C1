# Browser caption models

The web editor loads its speech models through Transformers.js from the address in the build setting
`VITE_COBBLE_MODEL_BASE` (see `apps/web/src/workers/model-base.ts`). For the hosted editor that is our own R2 bucket,
`cobble-models`; upstream OpenReel's `openreel` bucket is not used. With no setting, a web build says
"Speech models aren't set up on this site"; the dev server and the desktop app use Hugging Face.

`scripts/upload-models.mjs` mirrors the files (the list is `scripts/lib/model-files.mjs`) to
`models/<model id>/resolve/main/<file>`, so `VITE_COBBLE_MODEL_BASE` is `<bucket's public address>/models/`:

- Fast: `models/onnx-community/whisper-tiny/resolve/main/` (~96 MB)
- Accurate: `models/onnx-community/whisper-large-v3-turbo_timestamped/resolve/main/` (~2.04 GB: q4 encoder and
  merged decoder, and the 16-bit encoder WebGPU uses when the GPU has 16-bit shaders)

Only tokenizer/config files and those ONNX weights are mirrored. Both upstream Whisper models are Apache-2.0 licensed.
Model binaries must not be committed to this repository.

Objects get `Cache-Control: public, max-age=31536000, immutable`. Publish a new revision path and update
`scripts/lib/model-files.mjs` when replacing the weights.

## CORS and COEP

The editor is cross-origin isolated (`Cross-Origin-Embedder-Policy: require-corp`). Transformers.js fetches models
with `fetch()` in CORS mode, so the bucket must answer with `Access-Control-Allow-Origin` for the editor's origin:
`cobble-models-cors.json`, applied with `npx wrangler r2 bucket cors set cobble-models --file infra/cloudflare/cobble-models-cors.json`.
`Cross-Origin-Resource-Policy` is not needed for CORS-mode requests (it is only checked for no-cors loads), and R2
cannot set it per object anyway. This was checked locally against a stand-in model host that sends CORS and no CORP
(`apps/web/e2e/cobble-web-models.spec.ts`).
