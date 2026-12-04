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

Store backups outside the working database directory, and keep a protected backup on separate hardware. The README describes backups, restore into a new file, and optional Linux daily scheduling. A backup is not automatically copied anywhere, and its contents are not app-encrypted. Keep authentication secrets outside the distribution. No credentials, test accounts, keys, databases, or user content are included in this archive.

The Linux tests and Android emulator use synthetic data. Physical handset reliability, public traffic, production capacity, and full SocialOrbit hosting are not verified by those tests. Do not move real customer data here yet.
