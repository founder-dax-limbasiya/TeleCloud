# TeleCloud Android design

TeleCloud is an on-device project switchboard. The tone is quiet, practical, and direct. The workspace is a paper ledger: warm neutrals, forest green for actions, thin rules. Real project names and connection state carry the content. One mark, an open folder and a send arrow, represents project updates without suggesting a hosted cloud.

The redesign applies [Unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) to native Compose. Removed gradients, stat cards, decoration, and jargon. Home, Projects, Telegram, project details, and dialogs share the same type, spacing, colors, and controls. Important actions are labeled; advanced local settings are collapsed until needed. No UI dependency was added.

The preview installs under its own Android package without replacing TeleCloud Telegram 1.0. Telegram behavior and hosting requirements are unchanged.
