-- Comments belong to an analysis article (posts.thesis_id, on replies too, so an article's count is one lookup),
-- no longer to a stock. Older posts stay as they are.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS thesis_id BIGINT REFERENCES theses (id);
CREATE INDEX IF NOT EXISTS posts_thesis_idx ON posts (thesis_id, id) WHERE thesis_id IS NOT NULL;

-- Pictures in an article. The body refers to them as ![caption](/api/images/<id>); the first one is the article's cover.
-- thesis_id is set when the article is published. Until then a picture belongs to a draft and can be cleaned up.
CREATE TABLE IF NOT EXISTS article_images (
    id          TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{32}$'),     -- random: the address is the only way to a draft's picture
    user_id     UUID NOT NULL REFERENCES profiles (id),
    thesis_id   BIGINT REFERENCES theses (id),
    mime        TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    data        BYTEA NOT NULL CHECK (octet_length(data) <= 1572864),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS article_images_unused_idx ON article_images (user_id, created_at) WHERE thesis_id IS NULL;
