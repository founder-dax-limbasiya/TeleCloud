# Swayam Private

Swayam is a private self-hosted backend with browser sign-in, company-scoped records and files, simple automation, and verified backups. Runtime does not need a cloud account or npm packages. It is not a native Android APK, managed cloud subscription, or public hosting service.

## Private start

Use an owner-controlled Linux machine or Android with Termux. The host needs Node.js 24+ and the OpenSSL command-line tool (`openssl-tool` in Termux). Keep the data directory in private local storage, never Android shared storage. Use a path that does not already exist. Set your own password and keep the one-use recovery code separate. This is an operator setup, not a user testing request.

```sh
read -r -s SWAYAM_FIRST_PASSWORD
printf '%s\n' "$SWAYAM_FIRST_PASSWORD" | node host.mjs setup "$HOME/swayam-data" owner@example.test studio
unset SWAYAM_FIRST_PASSWORD
node host.mjs start "$HOME/swayam-data"
```

The development certificate lasts 30 days and is for localhost only. Trust the specific certificate on the client; never turn off certificate checks. From another terminal on the same host, `node host.mjs probe "$HOME/swayam-data"` verifies the connection. Port 8443 is default; set `SWAYAM_PORT` for both commands if it is in use. The host command restarts an unexpectedly terminated server process with bounded backoff, while the host command itself remains running. It does not start after Android force-stops Termux or reboots the phone. The host command listens only on loopback, even if inherited environment variables try to override it. For an already managed trusted LAN with a private CA, see the README; do not expose this build to the public internet.

## Data safety

Store backups outside the working database directory, and keep a protected backup on separate hardware. The README describes backups, restore into a new file, and optional Linux daily scheduling. Ordinary SQLite snapshots are not encrypted; use the separate encrypted backup command below. Keep authentication secrets outside the distribution. No credentials, test accounts, keys, databases, or user content are included in this archive.

The Linux tests and Android emulator use synthetic data. Physical handset reliability, public traffic, production capacity, and full SocialOrbit hosting are not verified by those tests. Do not move real customer data here yet.

## Move the service to another host

Swayam is tied to a server address, not your phone or a Telegram login. Install this same release on the replacement machine, transfer a verified backup using protected storage, then create a new private profile:

```sh
chmod 600 /path/to/protected-snapshot.sqlite
node host.mjs recover "$HOME/swayam-recovered" /path/to/protected-snapshot.sqlite
node host.mjs start "$HOME/swayam-recovered"
```

Recovery preserves accounts, records, files and workflow definitions, clears old sessions, and generates a fresh localhost certificate. Never copy the old private key or put live data in a public location. Keep the old server isolated once you switch so writes cannot split between two hosts. In a managed network, keep your private service address under owner control and verify the new TLS certificate before switching clients. This is a manual move, not automatic failover.

For continuity, use an owner-controlled always-on host, independent power and internet where needed, and a protected off-host copy. Name a trusted backup operator and make sure they can obtain the account recovery material, backup, source package and instructions via your own secure process. Do not put credentials in this document. If all connections to the host are down, remote access stops until a connection returns.

## Copy an encrypted backup to a second location

An encrypted backup contains saved accounts, records, files, workflows and run history, but no valid old sessions. Generate one dedicated key into a private file and keep a separate protected copy of the key. A lost key cannot be reset and a changed archive is rejected. Do not send the key in chat, attach it with the archive, or check it into Git.

```sh
umask 077
mkdir -m 700 "$HOME/swayam-vault"
(set -C; openssl rand -hex 32 > "$HOME/swayam-backup.key")
node vault.mjs seal "$HOME/swayam-data" "$HOME/swayam-vault/backup.swayam" < "$HOME/swayam-backup.key"
node vault.mjs recover "$HOME/swayam-restored" "$HOME/swayam-vault/backup.swayam" < "$HOME/swayam-backup.key"
```

Use a new archive name and a new recovery directory every time. The two commands use a temporary plaintext copy inside a private directory. Protect the disks on both machines, particularly against loss during a power failure. This feature creates a backup to move, not a running standby. Protect separate off-host copies, test recovery, and do not delete the old instance until the new one has been verified.

## Phone browser workspace

The menu includes separate Server, Backend, Database, Automations and AI Training views. Server checks only the host currently answering this browser. Backend checks the signed-in company's records API without editing records. Automations run on the host, not on the browser, while the host is online.

AI Training is a small text classifier, not a chatbot or a GPU training service. Choose Fill sample data to try it. Use at least two different example lines per label, train under a new model name, then classify a new message or download the model as JSON. The server stores learned word counts in the company's database, which is included in backups. Don't use personal or confidential text: trained models can reveal words seen during training. The training request is short and bounded, with no external provider. It does not support unattended long-running jobs or LLM fine tuning.

Save a backup before upgrading. The database updates from version 4 to 5 without dropping saved workspace state. Do not open a version 5 database with Swayam Private 0.3 or copy it over the original machine's last known-good backup.
