-- PostgreSQL Schema for @mygwagentbot Giveaway Bot & Mini App

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY,
  default_template_body TEXT NOT NULL,
  default_theme_id TEXT NOT NULL DEFAULT 'cyber_neon',
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  filename TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS host_channels (
  id SERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  title TEXT NOT NULL,
  username TEXT,
  chat_type TEXT NOT NULL DEFAULT 'channel',
  invite_link TEXT,
  bot_is_admin BOOLEAN NOT NULL DEFAULT TRUE,
  added_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(owner_id, chat_id)
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  title TEXT NOT NULL DEFAULT '',
  prize TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  body_template TEXT NOT NULL,
  theme_id TEXT NOT NULL DEFAULT 'cyber_neon',
  media_id TEXT,
  custom_image_url TEXT,
  required_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  bonus_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  base_entries INTEGER NOT NULL DEFAULT 1,
  referral_bonus INTEGER NOT NULL DEFAULT 1,
  max_referral_entries INTEGER NOT NULL DEFAULT 10,
  winners_count INTEGER NOT NULL DEFAULT 1,
  reverify_on_draw BOOLEAN NOT NULL DEFAULT TRUE,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS giveaways (
  id TEXT PRIMARY KEY,
  host_id TEXT NOT NULL,
  host_username TEXT,
  host_name TEXT NOT NULL DEFAULT 'Host',
  title TEXT NOT NULL,
  prize TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body_template TEXT NOT NULL,
  theme_id TEXT NOT NULL DEFAULT 'cyber_neon',
  media_id TEXT,
  custom_image_url TEXT,
  target_chat_id TEXT,
  target_chat_title TEXT,
  posted_message_id BIGINT,
  posted_has_photo BOOLEAN NOT NULL DEFAULT TRUE,
  required_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  bonus_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  base_entries INTEGER NOT NULL DEFAULT 1,
  referral_bonus INTEGER NOT NULL DEFAULT 1,
  max_referral_entries INTEGER NOT NULL DEFAULT 10,
  winners_count INTEGER NOT NULL DEFAULT 1,
  reverify_on_draw BOOLEAN NOT NULL DEFAULT TRUE,
  auto_draw_on_end BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'draft',
  ends_at_utc TIMESTAMPTZ NOT NULL,
  ended_at_utc TIMESTAMPTZ,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS participants (
  id SERIAL PRIMARY KEY,
  giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  username TEXT,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  base_entries INTEGER NOT NULL DEFAULT 1,
  bonus_entries INTEGER NOT NULL DEFAULT 0,
  referral_entries INTEGER NOT NULL DEFAULT 0,
  total_entries INTEGER NOT NULL DEFAULT 1,
  claimed_bonus_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  referred_by TEXT,
  joined_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(giveaway_id, user_id)
);

CREATE TABLE IF NOT EXISTS draw_logs (
  id SERIAL PRIMARY KEY,
  giveaway_id TEXT NOT NULL REFERENCES giveaways(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL DEFAULT 1,
  slot_number INTEGER NOT NULL DEFAULT 1,
  draw_type TEXT NOT NULL DEFAULT 'initial',
  winner_user_id TEXT NOT NULL,
  winner_username TEXT,
  winner_name TEXT NOT NULL,
  winner_entries INTEGER NOT NULL,
  winning_ticket INTEGER NOT NULL,
  total_entries_pool INTEGER NOT NULL,
  total_participants_pool INTEGER NOT NULL,
  is_active_winner BOOLEAN NOT NULL DEFAULT TRUE,
  drawn_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_giveaways_host ON giveaways(host_id);
CREATE INDEX IF NOT EXISTS idx_giveaways_status_end ON giveaways(status, ends_at_utc);
CREATE INDEX IF NOT EXISTS idx_participants_gw ON participants(giveaway_id);
CREATE INDEX IF NOT EXISTS idx_draw_logs_gw ON draw_logs(giveaway_id);
