-- Dekho D1 schema (Phase 1)
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  photo TEXT,
  handle TEXT UNIQUE,
  about TEXT DEFAULT '',
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'video',      -- video | short
  media_key TEXT NOT NULL,
  thumb_key TEXT,
  mime TEXT,
  size INTEGER DEFAULT 0,
  duration INTEGER DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'public', -- public | unlisted | private
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_videos_created ON videos(created DESC);
CREATE INDEX IF NOT EXISTS idx_videos_uid ON videos(uid, created DESC);
CREATE TABLE IF NOT EXISTS likes (
  uid TEXT NOT NULL,
  vid TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (uid, vid)
);
CREATE TABLE IF NOT EXISTS subs (
  uid TEXT NOT NULL,
  channel TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (uid, channel)
);
CREATE INDEX IF NOT EXISTS idx_subs_channel ON subs(channel);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  media_key TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  mime TEXT,
  created INTEGER NOT NULL
);
