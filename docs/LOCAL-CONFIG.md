# TeleCloud on-device settings (v1)

This is an Android IPC API, not a web server. It works between apps installed on the same phone, even when TeleCloud is not open. A budget of ₹0 in recurring server fees does **not** mean shared online storage, public HTTP endpoints, a reliable 24/7 device worker, AI inference, or cross-device sync.

## Link a project

1. In TeleCloud, create and open a project. Copy the project ID.
2. Enter the exact Android application ID of the app you are linking (not the display name). Select **Link app**. Access is off by default.
3. Generate a key. Configure the client with that key at runtime. Use Android Keystore-backed storage for keys in a real client. Never put a project key in source code, a shipped APK, logs, or Telegram.
4. In the client manifest, add package visibility for the provider:

```xml
<queries>
    <provider android:authorities="com.telecloud.core.localpreview.localconfig" />
</queries>
```

Use `com.telecloud.core.localconfig` for the normal installation instead of the preview. The test APK has a separate package; it does not replace the old app or share its project registry.

See the [client example](../examples/android/TeleCloudConfigClient.kt). Call it on an I/O dispatcher. Use a built-in default if TeleCloud is absent, access is disabled or the settings file is empty. Test once with airplane mode on.

## API

Call `ContentResolver.call(uri, method, projectId, extras)`. All methods require the Android-verified caller package and a valid project key. The `key` extra is the complete secret, not the prefix or saved hash.

| Method | Extras | Result |
| --- | --- | --- |
| `get.v1` | `key` | `ok` and `json`, or `not_found` |
| `put.v1` | `key`, `json` | `ok`, `invalid_json`, or `too_large` |
| `delete.v1` | `key` | `ok` (idempotent) |

All responses have a `status` string. Invalid scope, an unlinked app, a revoked key, or a missing credential returns `unauthorized`. An unknown method returns `unsupported` after authorization. Storage failures may return `storage_error`. Store one JSON object up to 8,192 UTF-8 bytes per project. A successful put replaces the previous document (last write wins). Do not use the API for files, chat histories, secrets, or for synchronization. The settings are encrypted on the phone and are lost when TeleCloud app data is removed. Revoking a key or turning off app access does not delete the document.

First pilots: low-risk preferences in a TeleCloud-aware build of an existing app, such as FrameFlow's default export options. Leave chats, model weights, credentials and media in their own apps. No existing app is wired up by this preview.
