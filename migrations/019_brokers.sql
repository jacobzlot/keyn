-- Brokerage linking (SnapTrade). Read-only: KEYN never places trades.
-- Each KEYN user who links a brokerage gets one SnapTrade user; its secret is stored encrypted
-- (Fernet, BROKER_SECRET_KEY) and never leaves the server. Holdings are copied here on every sync
-- and then written into the user's synced portfolio (user_state 'keyn_portfolio') as entries
-- marked "source": "broker".

CREATE TABLE IF NOT EXISTS broker_users (
    user_id          UUID PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
    snap_user_id     TEXT NOT NULL UNIQUE,      -- the userId registered at SnapTrade (random, not the KEYN id)
    secret_enc       TEXT NOT NULL,             -- SnapTrade userSecret, Fernet-encrypted
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    synced_at        TIMESTAMPTZ,               -- last sync that reached SnapTrade
    sync_error       TEXT,                      -- last sync problem shown to the user (NULL when fine)
    sync_started_at  TIMESTAMPTZ                -- a sync is running (lease, so two never overlap)
);

-- A connection (SnapTrade "brokerage authorization") is one login at one brokerage.
CREATE TABLE IF NOT EXISTS broker_connections (
    id           TEXT PRIMARY KEY,              -- SnapTrade connection id
    user_id      UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    broker_slug  TEXT,
    broker_name  TEXT NOT NULL,
    logo_url     TEXT,
    disabled     BOOLEAN NOT NULL DEFAULT false, -- needs the user to reconnect at the broker
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS broker_connections_user_idx ON broker_connections (user_id);

CREATE TABLE IF NOT EXISTS broker_accounts (
    id               TEXT PRIMARY KEY,          -- SnapTrade account id
    user_id          UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    connection_id    TEXT NOT NULL REFERENCES broker_connections (id) ON DELETE CASCADE,
    name             TEXT,
    number_masked    TEXT,                      -- e.g. ****8443
    currency         TEXT,
    total_value      NUMERIC,
    cash             NUMERIC,                   -- cash in the account's currency (all cash lines summed)
    positions_as_of  TIMESTAMPTZ,               -- when SnapTrade last read the positions from the broker
    synced_at        TIMESTAMPTZ,               -- when KEYN last stored this account's positions
    sync_error       TEXT
);
CREATE INDEX IF NOT EXISTS broker_accounts_user_idx ON broker_accounts (user_id);

CREATE TABLE IF NOT EXISTS broker_positions (
    account_id  TEXT NOT NULL REFERENCES broker_accounts (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    ticker      TEXT NOT NULL,                  -- KEYN (Yahoo-style) ticker, e.g. BRK-B
    symbol      TEXT,                           -- as the broker reports it, e.g. BRK.B
    name        TEXT,
    kind        TEXT,                           -- stock, etf, adr, mutualfund, crypto ...
    units       NUMERIC NOT NULL,
    avg_cost    NUMERIC,                        -- per share; NULL when the broker doesn't report it
    price       NUMERIC,                        -- last price the broker reported
    currency    TEXT,
    PRIMARY KEY (account_id, ticker)
);
CREATE INDEX IF NOT EXISTS broker_positions_user_idx ON broker_positions (user_id);
