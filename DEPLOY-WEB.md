# Deploying the private web editor (Cloudflare Pages)

This puts the Cobble editor on a private web address that only the people you list can open. Each person runs the
bridge on their own computer, with their own Claude Code. Nothing here is deployed for you: you run every command
below with your own Cloudflare account. Allow about 45 minutes the first time.

What you get:

- the editor at `https://cobble.pages.dev`, behind a Cloudflare Access sign-in by email code;
- the speech models in your own R2 bucket;
- the bridge download at `/bridge/cobble-bridge.mjs`.

There is no sync server and no login inside Cobble. Styles stay in each browser.

All commands run from the repo folder. `pnpm wrangler …` runs the repo's own copy of Wrangler (3.114).

Docs checked on 2026-12-19:

- [R2 public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/)
- [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Wrangler commands for Pages](https://developers.cloudflare.com/workers/wrangler/commands/pages/)
- [Pages headers](https://developers.cloudflare.com/pages/configuration/headers/)
- [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- [Preview deployments](https://developers.cloudflare.com/pages/configuration/preview-deployments/)
- [Access on pages.dev](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain)
- [One-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)
- [Rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/)

## 1. Account and command line

1. Make an account at <https://dash.cloudflare.com/sign-up>. Confirm your email.
2. In a terminal, in the repo folder: `pnpm install`, then sign Wrangler in:

   ```sh
   pnpm wrangler login
   ```

   A browser window opens. Click **Allow**. Check it worked: `pnpm wrangler whoami`.

## 2. R2: the speech models

1. In the dashboard, open **Storage & databases → R2 object storage** (shown as **R2** in older layouts).

   The first time, Cloudflare asks you to turn R2 on. It may ask for a card even though our use stays inside the free
   allowance (see "What it costs").

2. Create the bucket:

   ```sh
   pnpm wrangler r2 bucket create cobble-models
   ```

3. Give it a public address. Use the free r2.dev address:

   ```sh
   pnpm wrangler r2 bucket dev-url enable cobble-models
   pnpm wrangler r2 bucket dev-url get cobble-models   # prints https://pub-<id>.r2.dev
   ```

   In the dashboard this is **R2 → cobble-models → Settings → Public Development URL → Enable**. Type `allow`, then
   **Allow**.

   The trade-off: an r2.dev address needs no domain, but Cloudflare rate-limits it and calls it "for development". A
   custom domain needs a domain on Cloudflare, but has caching and no rate limit. For a few people r2.dev is enough.
   If you add a domain later: **Settings → Custom Domains → Add**, then use that address below.

4. Allow the editor's address to read the models (CORS). The rules are in
   `infra/cloudflare/cobble-models-cors.json`, with `https://cobble.pages.dev` as the only allowed origin. If step 3.1
   gives you a different address, put that address in the file first.

   ```sh
   pnpm wrangler r2 bucket cors set cobble-models --file "$PWD/infra/cloudflare/cobble-models-cors.json"
   pnpm wrangler r2 bucket cors list cobble-models
   ```

   The editor is cross-origin isolated (COEP `require-corp`). It fetches the models in CORS mode, so CORS is all the
   bucket needs. `Cross-Origin-Resource-Policy` is not needed; this was tested locally.

5. Make an API token for the upload: **R2 → Manage API tokens → Create API token**.
   - Permission: **Object Read & Write**.
   - Scope: **Apply to specific buckets only → cobble-models**.
   - Copy the **Access Key ID** and the **Secret Access Key**. The secret is shown once.
   - Your **Account ID** is on the R2 overview page.

   Keep these out of the repo.

6. Upload the models: 15 files, 2.13 GB, streamed from Hugging Face. It takes a few minutes, and running it again
   skips files already there.

   ```sh
   node scripts/upload-models.mjs --dry-run        # lists what it will copy
   R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=cobble-models node scripts/upload-models.mjs
   ```

   It uses R2's S3 API because three files are bigger than Wrangler's 315 MB upload limit. Afterwards you can delete
   the token (R2 → Manage API tokens).

7. Your model address is `https://pub-<id>.r2.dev/models/`, the r2.dev address plus `/models/`. You need it in step 3.

## 3. Pages: the editor

1. Create the project once:

   ```sh
   pnpm wrangler pages project create cobble --production-branch main
   ```

   If the name is taken, Cloudflare gives a different address such as `cobble-abc.pages.dev`. The project is still
   called `cobble`; only its address changed. Then:
   - leave `COBBLE_PAGES_PROJECT` unset. It is the project's **name** (`cobble`), never its address (`cobble-abc`).
     `pnpm deploy:cobble` refuses a name that isn't one of your projects, because Wrangler would offer to create it and
     a new project isn't behind Access;
   - put the new address in the CORS file and run step 2.4 again.

2. Build and upload. This is the one command you run each time:

   ```sh
   VITE_COBBLE_MODEL_BASE=https://pub-<id>.r2.dev/models/ pnpm deploy:cobble
   ```

   It does four things:
   - builds the editor with your model address;
   - builds the bridge file and its SHA-256;
   - checks the build has the headers and the bridge;
   - checks the Pages project exists (it never makes one);
   - runs `wrangler pages deploy` to the `main` (production) branch, then prints the address it deployed to.

   `pnpm deploy:cobble --dry-run` does everything except the upload.

   The model address is a build-time setting, so it goes on the command line, not in the dashboard: this is a direct
   upload, not a Git-connected build. Leave `VITE_COBBLE_SYNC_URL` and `VITE_COBBLE_CLOUD_URL` unset. Without them the
   editor shows nothing about sync, collaboration or share links.

3. The site is now at `https://cobble.pages.dev`. Do not send the link yet: the next step makes it private.

## 4. Access: only the people you list

1. Turn on Zero Trust: in the dashboard open **Zero Trust**, choose a team name (it becomes
   `<team>.cloudflareaccess.com`) and pick the **Free** plan (up to 50 users). It may ask for a card; Free costs $0.
2. Email codes as the sign-in: **Zero Trust → Integrations → Identity providers → Add new identity provider →
   One-time PIN**. A code lasts 10 minutes.
3. Protect the previews and the production address. Cloudflare's own steps, in order:
   1. **Workers & Pages → cobble → Settings → General → Enable access policy**. On its own this protects only the
      preview addresses (`<hash>.cobble.pages.dev`).
   2. Next to it, select **Manage**. In the Access application that opens, choose **Configure**. Under **Public
      hostname**, delete the `*` in the **Subdomain** field so the hostname is `cobble.pages.dev`. **Save**.
   3. Back in **Pages → Settings → General**, select **Enable access policy** again. Now there are two Access
      applications: `cobble.pages.dev` and `*.cobble.pages.dev`.
4. In each of the two applications, set the policy: **Policies → (the policy) → Edit**.
   - **Action: Allow**.
   - **Include → Emails**: your email and Sid's (`sid@example.com`, a placeholder: use his real address).
   - Remove any other include rule, such as "everyone in the account". **Save**.

   To add someone later, add their email here, in both applications.
5. Search engines can't index the site:
   - Access answers before any page loads;
   - every response sends `X-Robots-Tag: noindex, nofollow`;
   - `robots.txt` disallows everything;
   - Pages previews add `noindex` themselves.

## 5. Check it after each deploy

Run the script, then the checklist.

```sh
node scripts/check-deploy.mjs https://cobble.pages.dev --models https://pub-<id>.r2.dev/models/
```

Without a token it checks four things:
- the Access sign-in appears for an unsigned request;
- the bridge file is not public;
- the model host answers the site with CORS.

For the signed-in checks (headers, noindex, the bridge hash), make an Access service token:
1. **Zero Trust → Access controls → Service credentials → Create service token**.
2. Add a policy with **Action: Service Auth** that includes that token.
3. Run the script with `COBBLE_ACCESS_CLIENT_ID=… COBBLE_ACCESS_CLIENT_SECRET=…` in front.

Or paste your browser's `CF_Authorization` cookie value in `COBBLE_ACCESS_COOKIE`.

By hand, in Chrome:

- [ ] A private window on `https://cobble.pages.dev` shows the Cloudflare Access screen, not Cobble.
- [ ] Your email gets a code; after entering it, Home loads.
- [ ] The setup screen shows four steps. **Download cobble-bridge.mjs** gives a file whose SHA-256 matches the one on
      screen (`shasum -a 256 ~/Downloads/cobble-bridge.mjs`).
- [ ] The command from the screen, in Terminal, prints "Cobble's bridge is running".
- [ ] Press **Connect** and allow Chrome's prompt. All steps tick.
- [ ] Home → **Open the sample shoot** opens the editor with the sample clips.
- [ ] The generated plan shoot (`node eval/make-plan-shoot.mjs` writes `eval/runs/plan-shoot/`): Home → New video,
      drop its clips, paste `plan.txt`, **Continue**. Transcription shows "Speech model: …" and DevTools → Network
      shows the model files coming from your r2.dev address.
- [ ] **Make the cut**, then **Check against plan**.

## 6. Updating and rolling back

- **New commits:** `git pull`, then the same `VITE_COBBLE_MODEL_BASE=… pnpm deploy:cobble`, then step 5.
- **The bridge:** it changes with the build. Each person downloads it again from the setup screen. The SHA-256 on
  screen tells you which one you have.
- **Previews:** `COBBLE_PAGES_BRANCH=preview VITE_COBBLE_MODEL_BASE=… pnpm deploy:cobble` gives a
  `<hash>.cobble.pages.dev` address behind the same Access. The models load only on the production address, because
  the CORS file lists only that origin.
- **Back to the last good deployment:**
  1. **Workers & Pages → cobble → Deployments → All deployments**.
  2. On the good one: **⋯ → Rollback to this deployment**, then confirm.

  It is instant. Wrangler has no rollback command, and a preview deployment can't be a rollback target.
- **A custom domain later:** add the domain to Cloudflare, then **Workers & Pages → cobble → Custom domains → Set up a
  custom domain**. Then:
  1. In Zero Trust, add an Access application for that hostname, with the same email policy. Without one, its sign-in
     page shows but does not work.
  2. Add the new origin to the CORS file and run step 2.4 again.
  3. Each person runs the bridge command again from the setup screen, because the origin in it changes.

## What it costs

At our scale, nothing. Free allowances as of 2026-12-19:

- **R2:** 10 GB-month of storage, 1 million Class A and 10 million Class B operations a month, and egress is free.
  - Storage: the models are 2.13 GB.
  - Upload: about 150 Class A operations (parts included), once.
  - Reads: about 7 to 8 Class B reads per model, the first time each browser opens it. After that the browser keeps
    it.
  - Five people loading both models a few times is under 1,000 reads a month.
  - Above the allowance, standard storage costs $0.0185 per GB-month.
- **Pages:** the free plan serves static files without a bandwidth charge.
  - Limits: 25 MiB per file (our largest is the 21.6 MB onnxruntime WASM) and 20,000 files (we ship about 890).
  - Deploys are direct uploads, so the 500 builds a month do not apply.
- **Zero Trust Free:** up to 50 users, and logs kept for 24 hours.
