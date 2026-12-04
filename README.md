# Swayam

Formerly TeleCloud. The Android package IDs and server compatibility names stay unchanged.

## Telegram-only Android 1.0

This build is the single-phone version. It combines local projects, private bot commands, one optional private status channel per project, and on-device settings. The Android app does not connect to a third-party hosting service. The GitHub Actions integration is not exposed in this build.

The Telegram screen verifies the bot and its private chat before starting the worker, shows actual worker state, and keeps its connection secret encrypted on the phone. The worker ignores stale, forwarded-by-other-account, group, and channel commands. It saves the command cursor before running side effects and honors Telegram retry responses. Enable background work only when you need remote commands; Android limits still apply.

The signed test APK is side-by-side with the previous preview packages; previous app data is left untouched. This is not a Play Store release. Its CI signing key is disposable; future APKs need a stable owner-managed signing key for upgrade continuity. Tests use simulated Telegram responses and do not log into anyone's bot.

## Earlier previews

**Android-first, Telegram-first multi-project control and worker prototype.**

Swayam is an open-source experiment for managing multiple project workspaces from one Android app, with Telegram as its primary remote command channel. GitHub Actions support is an optional add-on; connecting GitHub is not required to use Telegram features.

## What is included in this first APK milestone

- Local project registry: create and manage separate project records.
- Per-project API credential generator: creates random `tc_live_` secrets, displays each secret once, and stores only its SHA-256 hash and prefix locally.
- Credential revocation: remove a locally stored key record.
- Telegram Bot API connection test using `getMe`.
- Encrypted bot-token and allow-listed chat ID storage using Android Keystore (AES-GCM).
- Optional Android foreground worker that polls Telegram and accepts commands only from the configured chat ID.
- Telegram commands:
  - `/tc help`
  - `/tc status`
  - `/tc projects`
  - `/tc create <name>` — create a project from Telegram
  - `/tc project <name>` — view one project's description and API-key count
  - `/tc ping`
- GitHub Actions workflow that builds a debug APK and uploads it as a workflow artifact. No app deployment is configured.
- Optional GitHub Actions control screen: connect a repository with a fine-grained token, list workflows, inspect recent runs, and trigger workflows on a selected branch. Skip this entirely if you only want Telegram control.

## Per-project Telegram channels (Android 0.5 preview)

Use one bot for this phone worker. Keep the bot's **Allowed chat ID** set to your private conversation with the bot, not a channel. In each project's details add its private channel ID and give the same bot permission to post there. Tap **Send test update** to verify a specific destination before using it. A public channel or group is rejected. **Test bot connection** only checks the bot identity.

Once the worker is online, send `/tc notify <project name>` in your private bot conversation to request one short status update in that project's saved channel. The worker does not accept commands from channels. Only the project name and a generic status are posted. Send one command at a time. A replayed Telegram update ID within the recent log does not post again; after a network timeout, check the destination before issuing a new command.

No additional hosting service is used. Telegram still requires a bot token and enforces its API limits. The phone must be online and its Android worker must be running for remote commands. This is not an always-on app backend. The Channels Preview installs separately from the original app and the 0.4 Local Preview. You must set up its own project and bot settings.

## On-device settings API (0.4 preview)

Apps installed on the same Android phone can read and write one encrypted settings document per project. The project owner must link the app's exact Android package and issue a project key. This works in airplane mode and does not require Telegram, GitHub, or a running foreground worker. See [the integration guide](docs/LOCAL-CONFIG.md).

## Important boundaries

This is an early device-worker prototype, **not a drop-in Oracle Cloud replacement yet**.

- Telegram is used for remote commands and coordination. Telegram does not execute arbitrary Node.js/Python backend projects.
- Project keys authenticate the on-device settings API. They are not accepted over HTTP and are not attached to a hosted endpoint.
- GitHub integration currently uses a user-supplied fine-grained personal access token stored encrypted on this device. It is suitable for an owner-operated prototype, not yet a multi-user OAuth integration.
- The Android worker currently supports the listed safe built-in commands. It does not execute arbitrary scripts, containers, or application servers.
- Telegram update offsets are persisted per bot token so restarting the worker does not normally replay already handled updates. Project creation and inspection are local-device operations.
- The phone must be online and the worker service must remain allowed by Android. Battery optimisation, OS background limits, reboots, and connectivity can interrupt it.
- Because this prototype declares a `dataSync` foreground service and targets API 35, Android 15+ limits that service type to a total of 6 hours per app per rolling 24-hour period. Swayam now stops cleanly when Android reports that timeout; it cannot promise a continuously running 24/7 phone worker.
- This cannot promise unlimited storage, unlimited compute, or 24/7 availability. Free/open-source software does not remove hardware and platform limits.

These boundaries are intentional: the first milestone proves project isolation, local credential handling, and Telegram command transport without pretending a phone or Telegram is an always-on VPS.

## Optional GitHub Actions setup

GitHub is not required for Swayam's Telegram bot or phone-worker features. Connect it only if you want to trigger and inspect GitHub Actions workflows from the app.

1. Create a fine-grained personal access token in GitHub and restrict it to the repository you want to control.
2. Grant **Actions: Read and write**. GitHub includes repository Metadata read access automatically.
3. In Swayam, open **GitHub**, paste the token, enter `owner/repo`, and set the branch used for manual workflow runs.
4. Tap **Connect** to list workflows and recent runs.
5. Tap **Run on branch** beside a workflow to send a `workflow_dispatch` event.

The selected workflow YAML must declare the `workflow_dispatch` trigger. GitHub accepting the dispatch request does not guarantee that the workflow will complete successfully. The token is encrypted with Android Keystore and can be removed with **Forget**.

## Telegram setup

1. Create a bot with [@BotFather](https://t.me/BotFather).
2. Send the bot a message such as `/start`.
3. Get your numeric chat ID using a trusted Telegram chat-ID helper, or from the bot update payload.
4. In Swayam, open **Telegram**, enter the bot token and your chat ID, then save.
5. Tap **Test bot connection**. A successful response should show the bot username.
6. Tap **Start worker**.
7. Send `/tc help` to the bot from the allowed chat.

Only the configured chat ID is allowed to issue commands. Keep the bot token private. Do not commit it to GitHub or share it in screenshots.

**Important:** Telegram's `getUpdates` long-polling mode cannot be used while the same bot has an active webhook or another process is consuming its updates. Use this bot for this worker, or remove its webhook before starting.

## Build the APK

The repository contains `.github/workflows/build-apk.yml`.

- Push to `main` or manually run **Build Android APK** in the GitHub Actions tab.
- Download the `telecloud-debug-apk` artifact from the completed workflow run.
- Extract `app-debug.apk` from the ZIP and install it on Android.

The APK is a debug-signed development build. Android may show a standard install warning for apps installed outside the Play Store. This is not a Play Store release.

## Tech stack

- Kotlin + Jetpack Compose
- Android Keystore (AES-GCM)
- GitHub REST API for workflow discovery, recent run history, and workflow dispatch
- Telegram Bot API (HTTPS)
- OkHttp
- GitHub Actions for APK builds

## Roadmap

1. Validate the Android APK and Telegram worker on a real device.
2. Add durable Telegram task records and safer task dispatch.
3. Integrate the on-device API into one Android app for non-sensitive preferences; keep the app usable if Swayam is missing.
4. Add optional PC/Android worker pairing and worker health reporting.
5. Add supported runtimes for specific project workloads, with explicit resource and security limits.

## License

MIT. See [LICENSE](LICENSE).
