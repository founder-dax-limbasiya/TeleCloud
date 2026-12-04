# SocialOrbit continuity on an independent host

This is a repeatable Swayam staging rehearsal against the SocialOrbit v0.85 app, not a public deployment, an automatic failover system, or a production reverse proxy.

Run on a private Linux test machine with Python, the SocialOrbit runtime dependencies and the OpenSSL CLI. From the repository root:

```sh
python3 pilot/socialorbit-private-cutover.py /path/to/extracted/socialorbit-v0.85
```

The tool uses synthetic data only, loopback sockets, a temporary pinned HTTPS certificate, two separate host profiles, and a third emergency recovery profile. Each app process gets a fresh home directory and no Telegram, Google, GitHub or provider credentials. External posting is blocked. The fixture gateway preserves one HTTPS address, rejects mismatched write origins, sets Secure on session cookies and accepts only the specific test routes. Never expose it publicly.

1. An existing account signs up on the primary profile and saves a draft and thumbnail.
2. Close ingress, drain requests, then shut down the primary. The gateway returns retryable 503 during the maintenance gap and does not silently accept writes to a retired host.
3. Transfer a verified cold SQLite copy into the replacement profile. Resume the same HTTPS origin. Validate the existing session, draft and bytes, then register a new account and verify it cannot read the other user’s image.
4. Rehearse emergency recovery on a fresh profile. Revoke existing sessions and verify both accounts can sign in and get their own data back.

For a real deployment, choose a stable service address under organizational control, a private running host, protected off-host backups, a second authorized operator and a separate recovery target. A live cutover must coordinate credential/key rotation, data fencing, verified backups and provider-side scheduled jobs. Keeping sessions across a planned move is only appropriate when both hosts and the transfer are trusted; revoke them after a suspected compromise. This fixture does not supply public availability, automatic replica promotion, DNS changes, uninterrupted writes or an available second physical host.
