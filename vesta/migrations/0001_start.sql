-- owner is a one-way hash of the visitor's cookie, never the cookie itself
CREATE TABLE fit (owner TEXT PRIMARY KEY, profile TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE chats (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, turns TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX chats_owner ON chats (owner, updated_at DESC);
CREATE TABLE saved (owner TEXT NOT NULL, item_id TEXT NOT NULL, item TEXT NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY (owner, item_id));
CREATE TABLE wardrobe (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, photo_key TEXT NOT NULL, added_at INTEGER NOT NULL);
CREATE INDEX wardrobe_owner ON wardrobe (owner, added_at DESC);
CREATE TABLE counters (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, name));
CREATE TABLE kept (name TEXT PRIMARY KEY, value TEXT NOT NULL, kept_at INTEGER NOT NULL);
