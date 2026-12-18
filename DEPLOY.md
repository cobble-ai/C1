# Deploying the sync server

Cobble works on one computer with no account. The sync server is optional: run it yourself if you want your **styles, trial sets and inspiration cards** on more than one browser or computer. It never receives footage, projects or exports, and it is not your Claude, ChatGPT or Cursor login: a Cobble account is separate from your agent.

This guide is for doing it by hand. Nothing here is deployed for you.

## What you need

- A server or container host that runs **Node.js 22.13 or newer** (24 recommended). The server uses `node:sqlite`, built into Node.
- A domain you control, with HTTPS (see step 6).
- At least one way to sign in: an SMTP account for email codes, a Google OAuth app, or a GitHub OAuth app.

Pick addresses on **the same site** as the editor, for example the editor at `https://cobble.example.com` and the sync server at `https://sync.example.com`. The session cookie is `SameSite=Lax`, so a sync server on an unrelated domain will not receive it.

## 1. Get the code and install

```sh
git clone <your fork of this repo> cobble && cd cobble
pnpm install --frozen-lockfile
cd packages/sync-server
```

## 2. Set the environment

Copy the sync-server part of the root `.env.example` into your host's environment (or a `.env` file your process manager loads; never commit it).

| Variable | Required | What it is |
| --- | --- | --- |
| `COBBLE_SYNC_PUBLIC_URL` | yes | The address people reach the server at, e.g. `https://sync.example.com`. OAuth callbacks hang off it. |
| `COBBLE_SYNC_SECRET` | yes | Signs sessions. `openssl rand -base64 32`. Changing it signs everyone out. |
| `COBBLE_EDITOR_ORIGINS` | yes | The editor's address(es), comma-separated, e.g. `https://cobble.example.com`. Only these may call the server (CORS with credentials, and the Origin check). |
| `PORT`, `HOST` | no | Where to listen. Default `8787` on `127.0.0.1`; keep it local and put HTTPS in front. |
| `DATABASE_URL` | no | Empty: SQLite at `./data/cobble-sync.sqlite`. A file path for SQLite elsewhere, or `postgres://user:password@host:5432/cobble`. |
| `TRUST_PROXY` | no | `1` when behind your own reverse proxy, so rate limits use the visitor's address from `X-Forwarded-For`. Leave it off otherwise. |
| `SMTP_URL`, `MAIL_FROM` | for email codes | e.g. `smtps://user:password@smtp.example.com:465` and `Cobble <codes@example.com>`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Google | From step 3. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | for GitHub | From step 4. |
| `RATE_LIMIT_*` | no | Override the limits; defaults are in `.env.example`. |

Each sign-in method is on only when both of its variables are set. The server tells the editor which are on, and the editor shows only those.

## 3. Google sign-in (optional)

1. Open the Google Cloud console, create (or pick) a project, and go to **APIs & Services → OAuth consent screen**. Choose *External*, fill in the app name and your support email, and add the scopes `openid`, `email` and `profile`.
2. Go to **Credentials → Create credentials → OAuth client ID**, type *Web application*.
3. **Authorised redirect URI:** `https://sync.example.com/api/auth/callback/google` (your `COBBLE_SYNC_PUBLIC_URL` followed by `/api/auth/callback/google`).
4. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. While the consent screen is in *Testing*, only test users you add can sign in. Publish it when you are ready.

## 4. GitHub sign-in (optional)

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. **Homepage URL:** your editor's address. **Authorization callback URL:** `https://sync.example.com/api/auth/callback/github`.
3. Create it, then **Generate a new client secret**. Copy both into `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
4. Cobble asks for `read:user` and `user:email` so it can read the account's email. (If you use a GitHub App instead, give it *Email addresses: read-only*.)

## 5. Email codes (optional)

Any SMTP provider works (for example Postmark, Amazon SES, Mailgun, Resend's SMTP, or your own mail server).

1. Create SMTP credentials with your provider and verify the sending domain (SPF and DKIM), or codes will land in spam.
2. Set `SMTP_URL` (`smtps://` on port 465, or `smtp://` on 587 with STARTTLS) and `MAIL_FROM`.
3. A code is six digits, works once, lasts 10 minutes and allows 5 tries.

## 6. Database

- **SQLite (default).** Nothing to set up. Keep the `data/` folder on a persistent disk and back it up (copy the `.sqlite` file while the server is stopped, or use `sqlite3 data/cobble-sync.sqlite ".backup backup.sqlite"`).
- **Postgres.** Create a database and a user that owns it, then set `DATABASE_URL=postgres://user:password@host:5432/cobble` (add `?sslmode=require` if your host needs TLS). Tables are created on start.

To create the tables without starting the server: `pnpm migrate` (in `packages/sync-server`).

## 7. HTTPS

Run the server on `127.0.0.1` and put a reverse proxy with a certificate in front of it. For example, with Caddy (certificates are automatic):

```
sync.example.com {
	reverse_proxy 127.0.0.1:8787
}
```

With nginx, proxy to `http://127.0.0.1:8787`, pass `X-Forwarded-For`, and get a certificate with certbot. Set `TRUST_PROXY=1` in either case.

Outside `localhost` the session cookie is marked `Secure`, so it is only sent over HTTPS. Plain HTTP will not keep anyone signed in.

## 8. Start it

```sh
cd packages/sync-server
pnpm start
```

It prints which sign-in methods are on. Keep it running with your host's process manager (systemd, a container, pm2). `GET /health` answers `{"ok":true}`.

Every hour it deletes replaced versions older than 30 days.

## 9. Point the editor at it

Build the editor with the server's address:

```sh
VITE_COBBLE_SYNC_URL=https://sync.example.com pnpm build
```

and serve `apps/web/dist` at an address listed in `COBBLE_EDITOR_ORIGINS`. Without `VITE_COBBLE_SYNC_URL` the editor shows nothing about sync and makes no request to any server.

## What people can do

From the sync menu in the editor: **Sign out**, **Export my data** (everything the server keeps for them, as JSON), and **Delete my account** (removes their account, every session, every record and every kept version; what is on their computer stays).

## What the server protects

- Sessions in httpOnly cookies, `SameSite=Lax`, `Secure` outside localhost.
- Every change must come from a listed editor origin (strict Origin check) and carry the `X-Cobble-Sync` header, which a cross-site page cannot send without passing CORS.
- Rate limits on asking for a code or starting OAuth, on entering a code, and on everything else.
- Each request sees only the signed-in user's records; there is no way to name another user.
- Only three kinds of record are kept, each with a size cap; anything else, or anything that looks like a file, is refused.
- OAuth may only return to the editor's origins.
