# SocialOrbit draft and media handoff

This test uses SocialOrbit v0.55 source from its staging package and the Swayam source in this branch. It creates two temporary local databases, uses synthetic accounts only, and does not publish, import production data, or expose a network port outside loopback.

Run on a private Linux test machine with Python, the SocialOrbit runtime dependencies, Node 24+, and the OpenSSL CLI:

```sh
python3 pilot/socialorbit-draft.py /path/to/socialorbit-v0.55 ./private-server
```

A real SocialOrbit HTTP client creates a draft and uploads a PNG. It reads both after restarting the SocialOrbit process. The harness copies only that draft and thumbnail into Swayam over certificate-verified HTTPS, takes an online backup, then opens a fresh process using the restored database. It confirms the bytes match, the previous session is invalid, and a separate company cannot read either item. This is a one-draft staging handoff, not automatic SocialOrbit-to-Swayam sync or production deployment.

## Three-company crash and recovery rehearsal

From the repository root, run `node pilot/swayam-crash-recovery.mjs`. Uses synthetic accounts and temporary files, binds only to localhost, and sends real HTTPS requests. It writes 24 records concurrently, uploads one binary file per company, takes an online snapshot, acknowledges three more records, then kills the process without a graceful shutdown. Restart must return all 27 committed records and the three files. Starting from the snapshot must return the original 24 and three files, exclude later writes, and reject old logins. Each company must be unable to read the other company’s records and files. This tests process failure, not power loss, uptime or production capacity.
