# CREDOT — Discord setup checklist

This document prepares the Discord integration. The current deployed Worker is still in setup mode; do not assume OAuth, wallet transfers, or bot commands are active until the backend update is deployed and the health endpoint reports Discord configuration as enabled.

## 1. Create the Discord application

1. Open https://discord.com/developers/applications while signed in to the account that will own the CREDOT bot.
2. Select **New Application** and name it **CREDOT**.
3. Open **OAuth2** and add this exact redirect URL:

   `https://credot-api.sdrhaldwane.workers.dev/api/auth/callback`

4. Keep the application ID and client secret private. Never post the client secret or bot token in a chat, screenshot, GitHub file, or public message.

## 2. Values that will be needed in Cloudflare

Worker: `credot-api`  
Cloudflare account: `Primary`

The OAuth backend will require these settings:

| Setting | Where it comes from | Storage |
|---|---|---|
| `DISCORD_CLIENT_ID` | Discord Developer Portal → General Information → Application ID | Worker variable |
| `DISCORD_CLIENT_SECRET` | Discord Developer Portal → OAuth2 → Client Secret | Worker secret |
| `DISCORD_REDIRECT_URI` | Exact callback URL above | Worker variable |
| `SESSION_SECRET` | A newly generated random secret, at least 32 bytes | Worker secret |
| `OWNER_DISCORD_ID` | The owner's Discord user ID | Worker variable |

Set secrets only in Cloudflare's Worker settings. Do not commit them to this repository.

## 3. Bot integration — later stage

The bot will be used for guild commands and role fulfillment. It will need its own bot token stored as a Worker secret, plus carefully limited permissions. Do not grant Administrator permission. The bot should only receive the permissions needed for the configured commands and roles.

## Current implementation status

- D1 database and the eight application tables exist.
- Wallet records are designed to be global per Discord user ID.
- The deployed website is a static preview.
- Discord OAuth, authenticated sessions, real transfers, owner issuance, shop purchases, and Discord role delivery are not active yet.
- CR is an internal virtual credit for participating communities, not cash, a bank balance, or a tradable cryptocurrency.
