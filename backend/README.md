# TeleCloud Online 0.5

An owner console and real HTTP/WebSocket backend for small projects. Operate it from your browser; you do not maintain a VM or a database process. This is a separate backend from the on-device Android provider. The earlier APK is unchanged.

## What works

- Connect multiple projects in one dashboard using separate scoped tokens. Switch projects, read or edit records, see updates without polling, and download a JSON snapshot.
- Store up to **32 JSON records per project**, **8 KiB per record**, in SQLite. The API isolates project data and backs off at the limits.
- Apps can use the HTTPS endpoints; WebSocket subscribers receive the changed key and revision, not record contents. Revision checks prevent accidental overwrites.

This is an **owner pilot** for data such as presets, feature flags and job status. It does not run arbitrary applications, AI models, uploads, video rendering, unattended jobs, or end-user login. Do not store passwords, account tokens, chat histories, payment data or large files. The first app still needs an integration. No project tokens belong in a shipped APK or a Git commit.

## Zero-bill policy

Use only an account on **Workers Free**. No paid add-ons, cards, paid upgrades, or automatic deployments are needed. SQLite-backed Durable Objects are available on that plan, with quotas shared across the account. When a free quota is exhausted, the platform can reject requests. The service does not automatically change plans. Free plans are not a lifetime or uptime guarantee. Keep snapshots you control. The tests run locally without a Cloudflare account.

- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## Run locally

Requires Node 22 or newer. From this directory:

```sh
npm ci
npm test
npm run check:deploy
```

To start a local demo, generate a development key and add it to a gitignored file:

```sh
export TELECLOUD_ROOT_KEY="$(openssl rand -hex 32)"
printf 'TELECLOUD_ROOT_KEY=%s\n' "$TELECLOUD_ROOT_KEY" > .dev.vars
npm run dev
```

In another terminal, load that local development key and mint temporary credentials:

```sh
set -a; . ./.dev.vars; set +a
node scripts/issue-token.mjs frameflow write 3600
```

Open the URL printed by Wrangler. Enter project ID `frameflow` and paste the project token, not the owner key. In the editor enter a record name such as `export-presets`, select **Load record**, and save a JSON object such as `{"quality":720}`. Open a second tab with a `read` token for the same project and observe the update. Open **Live activity** to see revisions. A read token cannot write. Use **Sign out** to forget tokens held in that tab.

## Enable public HTTPS on a verified Free account

1. Sign in using `npx wrangler login`, verify that the selected account is explicitly on **Workers Free**, and select the intended account if there are multiple. Do not enable any paid storage or compute.
2. Run `npm run deploy`. It prints a URL under `workers.dev` (enable a free `workers.dev` subdomain in the dashboard if prompted). Until a root key is configured, the API returns **503** rather than accepting operations.
3. Generate a separate production key, keep it in an owner password vault, and use `npx wrangler secret put TELECLOUD_ROOT_KEY` to set it. Enter it in the secret prompt, not a chat, repository, or source file. Use that same key locally to issue project tokens. Rotating it invalidates all new requests for old tokens; close existing sessions as part of emergency rotation.
4. Confirm `/health` reports `{"service":"telecloud","api":1}`. Connect two clients to a pilot project, write one non-sensitive record, and verify one live update and export before connecting a real app.

The supplied CI only builds and tests. It does not deploy, create an account, or enable billing. A production URL is not created by local tests.

## API

Paths below are relative to `/v1/projects/<project>`. Use `Authorization: Bearer <project token>`. Tokens are scoped to the project and read/write role and can expire in at most 30 days. Owner-controlled clients must obtain fresh tokens separately. This pilot has no per-user provisioning or revocation console.

| Request | Use |
| --- | --- |
| `GET /documents/<key>` | Record, revision and ETag; 404 if missing |
| `PUT /documents/<key>` | JSON object; create with `If-None-Match: *`, edit with `If-Match: "<revision>"` |
| `DELETE /documents/<key>` | Remove one record; pass its current ETag in `If-Match` |
| `GET /export` | Portable JSON snapshot of the project |
| `GET /events` (WebSocket) | `ready`, `put`, `delete` messages with revisions; optional text `ping` returns `pong` |

Clients should reconnect with backoff after disconnection and reload state rather than assuming events are replayed. Browser live connections use a same-origin WebSocket subprotocol; native and server clients use the bearer header. Never send a token in a URL. The public API requires auth on all project routes.

## Design and open source

The interface uses the [Unslop](https://github.com/heydamir/unslop) design method by Damir Sokolovsky ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)): restrained forest-and-paper palette, clear hierarchy, simple labels and one primary action per task. No third-party UI code or scripts run in the browser. Wrangler, Miniflare/workerd, and SQLite are open-source tooling; the hosted Cloudflare service is not a self-hosted open-source server.
