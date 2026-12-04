# Swayam

Formerly TeleCloud. The Android package IDs and server compatibility names stay unchanged.

A personal/internal backend that runs on hardware you control. One HTTPS address serves a browser workspace, a SQLite database, and a small automation runner. No Oracle, Cloudflare, hosted Supabase, mail service, Telegram, or GitHub account is needed for core use. No npm runtime dependencies. This is a pilot, not a full Supabase or n8n clone.

| Included | Boundary |
| --- | --- |
| Email/password sign-in from phone, tablet or computer | The browser must reach the running host on a trusted private network. No public access is enabled. |
| Continue on another device | Sign in to the same reachable host. It opens the last saved company, menu section, record or workflow for your account; unsaved edits and login sessions are not copied. |
| Single-use password recovery | Recovery code, not an email. The old sessions and old code are invalidated. |
| Company-specific records, read/write membership, activity log | JSON objects up to 16 KiB; 256 records and 32 workflows per company. This isn't PostgreSQL, object storage, HA, or per-row billing data access. |
| Manual and scheduled workflows, run history, atomic changes | Allowlisted set/copy steps. Scheduled intervals start at 15 minutes and do not catch up missed runs in a burst. |
| Company files and live changes | Members see same-company file and record updates. 8 MiB per file, 64 MiB and 128 files per company. Files download as attachments; uploads require write access. This is private storage, not a CDN. |
| Optional GitHub repository check | Get repository name, branch and visibility using the read-only API. Never updates the connected repo. No token saved by Swayam. |
| Verified SQLite backups and safe restore | An owner must keep external protected copies and practice restoring. No automatic offsite backup or uptime SLA. |

## Local development

Use Node.js 24+, SQLite bundled with Node, and the OpenSSL command-line tool on an existing PC or Linux machine. Stay on loopback for the first pilot. The [Android emulator test](https://github.com/founder-dax-limbasiya/TeleCloud/actions/runs/47387415259) ran the HTTPS service in Termux and verified record and file persistence across a process restart from a separate client over an ADB-only tunnel. This isn't evidence of a physical phone’s uptime or internet reachability.

```sh
npm test
sh scripts/local-certificate.sh
read -r -s PASSWORD
printf '%s' "$PASSWORD" | npm run add-user -- owner@example.test studio write
unset PASSWORD
npm start
```

The temporary development certificate is valid only for localhost/loopback. For a browser, trust this specific development certificate on your test device; do not turn off HTTPS checks. For LAN use, obtain a certificate trusted by your devices from your existing private CA, set `TC_KEY`, `TC_CERT`, `TC_BIND`, `TC_PORT`, the exact HTTPS `TC_ORIGIN`, and explicitly set `TC_ALLOW_LAN=yes`. Bind to your private interface and firewall the port to trusted devices. Do not expose it to the public internet. The host must remain reachable and running. There is an optional [Linux service example](deploy/telecloud.service.example); adapt paths and use a dedicated non-root account.

Use `TC_DB` for the database location (default `data/telecloud.sqlite`). Database rows and backups are not encrypted at the application layer: use full-disk encryption, OS permissions and protected backup storage if the data is sensitive. Start with low-risk project data, not secrets, payments or production personal data.

## Accounts and backups

- Account creation is local operator only. Store the one-time recovery code securely, separately from the password. Without it the owner must reset the account locally. Running `add-user` again replaces that account's password and recovery code and revokes its sessions.
- `node operator.mjs revoke-access EMAIL COMPANY` removes a membership, resets sessions and pauses the owner's schedules for that company.
- `npm run backup -- snapshots/studio.sqlite` takes a consistent snapshot and checks integrity. Copy it to trusted offline storage. A snapshot contains all companies and account hashes, so only the operator should see it.
- `node operator.mjs daily-backup /var/lib/telecloud-snapshots 7` takes at most one verified snapshot per UTC date. Use a separate, dedicated private directory, not the database directory. It retains the latest seven by default and removes only older regular files with the managed snapshot name, after a fresh backup succeeds. It does not overwrite a snapshot. Keep an independently protected copy outside this host.
- On Linux, install the optional [backup service](deploy/telecloud-backup.service) and [timer](deploy/telecloud-backup.timer) alongside your private Swayam service. Both use the same `/etc/telecloud/private.env` with an absolute `TC_DB` path under `/var/lib/telecloud`. The timer runs daily at 02:00 UTC, catches up an elapsed run after reboot, and does not send backups or data anywhere. These units do not apply to Android.
- `npm run restore -- snapshots/studio.sqlite data/restored.sqlite` verifies a copy, clears sessions, and refuses to overwrite existing files. Stop the service and point `TC_DB` at the restored file after validation. No account is signed back in automatically.

## Automation and open-source integrations

Built-in workflow steps can set a JSON record or copy one to another name inside the same company. Failure rolls back the whole run and is recorded. The runner does not execute arbitrary app code or shell commands received from the network. Retrying the same manual request ID returns the previous run result while it remains in the run history.

For a fuller drag-and-drop tool, import the [Node-RED example](examples/node-red-flow.json) into a local [Node-RED editor](https://nodered.org/docs/user-guide/editor/workspace/import-export) (Apache 2.0 [license](https://nodered.org/about/license/)). The example has no third-party nodes, network endpoints, or secrets. Edit its constant absolute path and configure the local process environment with `TC_DB`, `TC_AUTOMATION_ACTOR`, `TC_AUTOMATION_COMPANY`, and `TC_AUTOMATION_FLOW`. It calls `node operator.mjs run-approved` on the same host and refuses accounts without write access. Treat that Node-RED process as a trusted local operator, because it can access the database. Keep its editor loopback-only, enable [admin authentication](https://nodered.org/docs/user-guide/runtime/securing-node-red), and do not append messages to the command.

The optional GitHub check uses GitHub's official [Get a repository](https://docs.github.com/en/rest/repos/repos#get-a-repository) endpoint. Public repositories can be checked without a token. Use a narrowly scoped fine-grained token with Metadata read access for a private repository. Enter it only in your own trusted HTTPS Swayam workspace, never in a chat or a Git repository. The connector calls only GET on `api.github.com`. GitHub credentials are distinct from Swayam login.

## API outline

- `POST /api/login`, `POST /api/logout`, `POST /api/recover`; `GET /api/me` includes the current account’s resume point. `PUT /api/me/resume` saves a company, existing record or existing workflow that the account can access.
- `GET /api/companies/:company/records` lists record names; `GET /api/companies/:company/records/:key` returns data and ETag. Write with `PUT` or `DELETE`, using the current `If-Match` ETag, or `If-None-Match: *` for creation.
- `GET /api/companies/:company/workflows`, `GET /api/companies/:company/runs`; `PUT /api/companies/:company/workflows/:key` saves an allowed configuration. `POST /api/companies/:company/workflows/:key/run` requires an Idempotency-Key.
- `GET /api/companies/:company/files` lists files; `GET /files/:key` downloads, `PUT /files/:key` uploads an octet stream with a revision precondition, and `DELETE /files/:key` requires the current revision. The full route starts with the company prefix.
- `GET /api/companies/:company/events` streams same-company change metadata. On reconnection reload the latest records and files; the feed is not an unbounded ledger.
- Workspace mutations require the configured same-origin value and valid session cookie. This pilot is designed for first-party browser clients, not a public auth SDK.

The test suite starts and stops the actual HTTPS service, verifies a due workflow resumes once, makes a live snapshot, and boots a restored copy before verifying sign-in and a new run.

The [private pilot checks](../pilot/README.md) cover a SocialOrbit draft and thumbnail handoff plus three-company crash and restore testing. Before moving real data, verify a continuously reachable owner-controlled host, private network access, capacity, off-host protected backups and an actual restore drill. No public deployment is performed by this project.
