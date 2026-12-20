-- Community: posts (on stock pages and the main feed), replies, likes, follows, reports.
CREATE TABLE IF NOT EXISTS posts (
    id           BIGSERIAL PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES profiles (id),
    symbol       TEXT,                    -- posted on this stock's page (NULL: main feed)
    parent_id    BIGINT REFERENCES posts (id),
    root_id      BIGINT,                  -- top post of the thread (itself for top posts)
    body         TEXT NOT NULL,
    sentiment    TEXT CHECK (sentiment IN ('bullish', 'bearish')),
    rating_id    BIGINT REFERENCES ratings (id),   -- post announcing a rating
    like_count   INTEGER NOT NULL DEFAULT 0,
    reply_count  INTEGER NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    edited_at    TIMESTAMPTZ,
    deleted_at   TIMESTAMPTZ,             -- removed by its author (or account closed)
    hidden_at    TIMESTAMPTZ              -- removed by a moderator
);
CREATE INDEX IF NOT EXISTS posts_feed_idx ON posts (id DESC) WHERE parent_id IS NULL AND deleted_at IS NULL AND hidden_at IS NULL;
CREATE INDEX IF NOT EXISTS posts_user_idx ON posts (user_id, id DESC);
CREATE INDEX IF NOT EXISTS posts_parent_idx ON posts (parent_id, id);

-- Cashtags: a post shows on the page of every stock it mentions ($AAPL), plus its own symbol.
CREATE TABLE IF NOT EXISTS post_symbols (
    post_id  BIGINT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    symbol   TEXT NOT NULL,
    PRIMARY KEY (symbol, post_id)
);

CREATE TABLE IF NOT EXISTS post_likes (
    post_id     BIGINT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS follows (
    follower_id  UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    followee_id  UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (follower_id, followee_id),
    CHECK (follower_id <> followee_id)
);
CREATE INDEX IF NOT EXISTS follows_followee_idx ON follows (followee_id);

CREATE TABLE IF NOT EXISTS post_reports (
    post_id      BIGINT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    reporter_id  UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    reason       TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at  TIMESTAMPTZ,
    PRIMARY KEY (post_id, reporter_id)
);

-- Members a user doesn't want to see (their posts are filtered out of that user's feeds).
CREATE TABLE IF NOT EXISTS blocks (
    user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    blocked_id  UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, blocked_id)
);
