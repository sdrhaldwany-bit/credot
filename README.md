# CREDOT (CR)

CREDOT is a closed-loop digital credits platform for communities and Discord servers. CR is an internal virtual balance only; it is not cash, a cryptocurrency, or redeemable for money.

## Repository
- `index.html`: Arabic RTL responsive premium dashboard preview.
- `database/schema.sql`: D1 schema for global wallets, servers, ledger, products, purchases, and audit log.
- `worker.js`: Cloudflare Worker API health endpoint and D1 binding.

## Infrastructure created
- Cloudflare D1 database: `credot-db`
- Cloudflare Worker: `credot-api`
- Worker endpoint: `https://credot-api.sdrhaldwane.workers.dev`
- Database binding: `CREDOT_DB`

## Important status
The dashboard is currently a preview. Wallet mutations are intentionally disabled until Discord OAuth, verified Discord identity, owner authorization, and the Discord application are configured. Do not expose any endpoint that can grant or transfer credits without authenticated authorization and transactional/idempotent ledger operations.

## Next setup requirements
1. Create a Discord application and bot, configure OAuth redirect URL.
2. Add OAuth client ID/secret and bot token as Cloudflare Worker secrets (never commit secrets).
3. Implement signed session validation, CSRF protection, rate limits, server ownership checks, and audited owner-only minting.
4. Implement transfer and purchase operations using atomic D1 batches and idempotency keys.
5. Connect the GitHub repository to Cloudflare Pages/Workers Builds and verify deployment.
