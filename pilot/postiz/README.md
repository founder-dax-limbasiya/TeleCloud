# Real Postiz isolated rehearsal

A disposable, no-provider test using [Postiz v2.26.1](https://github.com/gitroomhq/postiz-app/releases/tag/v2.26.1) and its [reference Compose stack](https://github.com/gitroomhq/postiz-app/blob/v2.26.1/docker-compose.yaml). The internal network publishes no ports. Only synthetic local accounts and fixture images are created. No OAuth, Telegram, remote publishing, billing, or existing repository secrets are used.

The GitHub workflow creates distinct organizations, verifies their public API keys resolve to distinct IDs, uploads one PNG under each, and checks that media listings and bytes survive service recreation with the volumes retained. A direct anonymous-upload URL probe is diagnostic: **API list isolation does not prove asset URL access control**. If anonymous URLs are accessible, never put private customer media there without an independently verified authenticated serving layer. This is neither a SocialOrbit-to-Postiz integration nor a full backup/restore; both remain separate gates.

`NOT_SECURED` and registration are enabled only inside the ephemeral isolated fixture. Never copy this file unchanged into a real deployment. The Postiz image uses the upstream version tag, not an immutable digest; all supporting images should also be digest-pinned before production. Send no actual account credentials to this fixture.
