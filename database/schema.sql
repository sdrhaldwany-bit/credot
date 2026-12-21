PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  discord_id TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  avatar_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wallets (
  discord_id TEXT PRIMARY KEY REFERENCES users(discord_id),
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS servers (
  discord_guild_id TEXT PRIMARY KEY,
  owner_discord_id TEXT NOT NULL REFERENCES users(discord_id),
  guild_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  from_discord_id TEXT,
  to_discord_id TEXT,
  amount INTEGER NOT NULL CHECK(amount > 0),
  kind TEXT NOT NULL CHECK(kind IN ('grant','transfer','purchase','refund','adjustment')),
  reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK(from_discord_id IS NOT NULL OR to_discord_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_ledger_from ON ledger(from_discord_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_to ON ledger(to_discord_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_servers_owner ON servers(owner_discord_id);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES servers(discord_guild_id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK(price >= 0),
  role_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL REFERENCES products(id),
  buyer_discord_id TEXT NOT NULL REFERENCES users(discord_id),
  guild_id TEXT NOT NULL REFERENCES servers(discord_guild_id),
  amount INTEGER NOT NULL CHECK(amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','fulfilled','refunded','failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_discord_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);