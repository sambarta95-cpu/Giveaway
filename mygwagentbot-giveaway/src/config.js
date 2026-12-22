require('dotenv').config();
const crypto = require('crypto');

const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
const BOT_USERNAME = (process.env.BOT_USERNAME || 'mygwagentbot').replace(/^@/, '').trim();
const MINI_APP_SHORT_NAME = (process.env.MINI_APP_SHORT_NAME || 'giveaway').replace(/^\/+|\/+$/g, '').trim();
const WEBAPP_URL = (process.env.WEBAPP_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '').trim();

function normalizeBaseUrl(raw) {
  if (!raw) return '';
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    return raw.replace(/\/+$/, '');
  }
  return `https://${raw.replace(/\/+$/, '')}`;
}

const PUBLIC_URL = normalizeBaseUrl(WEBAPP_URL);
const PORT = parseInt(process.env.PORT || '3000', 10);
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();

const BOT_MODE = (process.env.BOT_MODE || '').toLowerCase() ||
  (PUBLIC_URL.startsWith('https://') ? 'webhook' : 'polling');

const WEBHOOK_SECRET = (process.env.WEBHOOK_SECRET || '').trim() ||
  crypto.createHash('sha256').update(BOT_TOKEN || 'mygwagentbot-secret').digest('hex').slice(0, 32);

const ADMIN_IDS = (process.env.ADMIN_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const ALLOW_DEV_AUTH = process.env.ALLOW_DEV_AUTH === 'true';

const THEMES = [
  { id: 'cyber_neon', name: 'Cyber Neon', accent: '#00F0FF', file: 'cyber_neon.png' },
  { id: 'royal_gold', name: 'Royal Gold', accent: '#FFCC4D', file: 'royal_gold.png' },
  { id: 'emerald_drop', name: 'Emerald Drop', accent: '#2EF2A4', file: 'emerald_drop.png' },
  { id: 'sunset_pulse', name: 'Sunset Pulse', accent: '#FF7A45', file: 'sunset_pulse.png' },
  { id: 'midnight_dark', name: 'Midnight Verified', accent: '#6366F1', file: 'midnight_dark.png' },
  { id: 'party_pop', name: 'Celebration Pop', accent: '#FACC15', file: 'party_pop.png' },
];

function miniAppDeepLink(startParam = '') {
  const base = `https://t.me/${BOT_USERNAME}/${MINI_APP_SHORT_NAME}`;
  return startParam ? `${base}?startapp=${encodeURIComponent(startParam)}` : base;
}

module.exports = {
  BOT_TOKEN,
  BOT_USERNAME,
  MINI_APP_SHORT_NAME,
  PUBLIC_URL,
  PORT,
  DATABASE_URL,
  BOT_MODE,
  WEBHOOK_SECRET,
  ADMIN_IDS,
  ALLOW_DEV_AUTH,
  THEMES,
  miniAppDeepLink,
};
