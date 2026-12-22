const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const config = require('../config');
const { DEFAULT_TEMPLATE_BODY } = require('../services/template');

let pool = null;
let usePg = false;

const LOCAL_DB_PATH = path.join(process.cwd(), 'data', 'local-db.json');
let localState = {
  user_settings: {},
  media: {},
  host_channels: [],
  templates: [],
  giveaways: [],
  participants: [],
  draw_logs: [],
  seq: { host_channels: 1, participants: 1, draw_logs: 1 },
};

function loadLocalDb() {
  try {
    if (fs.existsSync(LOCAL_DB_PATH)) {
      const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      localState = { ...localState, ...parsed };
    }
  } catch (err) {
    console.warn('[DB] Could not load local JSON store, starting fresh:', err.message);
  }
}

function saveLocalDb() {
  try {
    fs.mkdirSync(path.dirname(LOCAL_DB_PATH), { recursive: true });
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(localState, null, 2), 'utf8');
  } catch (err) {
    console.error('[DB] Failed writing local JSON store:', err.message);
  }
}

function makeId(prefix = 'gw') {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function parseJsonField(val, fallback = []) {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object') return val;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeGiveawayRow(row) {
  if (!row) return null;
  return {
    ...row,
    required_channels: parseJsonField(row.required_channels, []),
    bonus_channels: parseJsonField(row.bonus_channels, []),
    base_entries: Number(row.base_entries ?? 1),
    referral_bonus: Number(row.referral_bonus ?? 0),
    max_referral_entries: Number(row.max_referral_entries ?? 10),
    winners_count: Number(row.winners_count ?? 1),
    reverify_on_draw: Boolean(row.reverify_on_draw),
    auto_draw_on_end: row.auto_draw_on_end !== false,
    posted_has_photo: row.posted_has_photo !== false,
    posted_message_id: row.posted_message_id ? Number(row.posted_message_id) : null,
  };
}

function normalizeTemplateRow(row) {
  if (!row) return null;
  return {
    ...row,
    is_default: Boolean(row.is_default),
    required_channels: parseJsonField(row.required_channels, []),
    bonus_channels: parseJsonField(row.bonus_channels, []),
    base_entries: Number(row.base_entries ?? 1),
    referral_bonus: Number(row.referral_bonus ?? 0),
    max_referral_entries: Number(row.max_referral_entries ?? 10),
    winners_count: Number(row.winners_count ?? 1),
    reverify_on_draw: Boolean(row.reverify_on_draw),
  };
}

function normalizeParticipantRow(row) {
  if (!row) return null;
  return {
    ...row,
    base_entries: Number(row.base_entries ?? 1),
    bonus_entries: Number(row.bonus_entries ?? 0),
    referral_entries: Number(row.referral_entries ?? 0),
    total_entries: Number(row.total_entries ?? 1),
    claimed_bonus_channels: parseJsonField(row.claimed_bonus_channels, []),
  };
}

async function initDb() {
  if (config.DATABASE_URL) {
    const useSSL =
      process.env.PGSSLMODE === 'require' ||
      (!config.DATABASE_URL.includes('localhost') &&
        !config.DATABASE_URL.includes('127.0.0.1') &&
        !config.DATABASE_URL.includes('.railway.internal'));

    pool = new Pool({
      connectionString: config.DATABASE_URL,
      ssl: useSSL ? { rejectUnauthorized: false } : false,
      max: 15,
      idleTimeoutMillis: 30000,
    });

    const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await pool.query(schemaSql);
    usePg = true;
    console.log('[DB] Connected to PostgreSQL and verified schema.');
  } else {
    usePg = false;
    loadLocalDb();
    console.warn('[DB] DATABASE_URL not set — running with local JSON fallback (data/local-db.json). Attach Railway Postgres for persistent production storage.');
  }
}

async function closeDb() {
  if (pool) {
    await pool.end();
  }
}

// ==================== USER SETTINGS (DEFAULT TEMPLATE) ====================
async function getUserSettings(userId) {
  const uid = String(userId);
  if (usePg) {
    const { rows } = await pool.query('SELECT * FROM user_settings WHERE user_id = $1', [uid]);
    if (rows[0]) return rows[0];
  } else if (localState.user_settings[uid]) {
    return localState.user_settings[uid];
  }
  return {
    user_id: uid,
    default_template_body: DEFAULT_TEMPLATE_BODY,
    default_theme_id: 'cyber_neon',
    updated_at_utc: new Date().toISOString(),
  };
}

async function saveUserSettings(userId, { default_template_body, default_theme_id }) {
  const uid = String(userId);
  const body = (default_template_body || DEFAULT_TEMPLATE_BODY).trim();
  const theme = default_theme_id || 'cyber_neon';
  const now = new Date().toISOString();

  if (usePg) {
    const { rows } = await pool.query(
      `INSERT INTO user_settings (user_id, default_template_body, default_theme_id, updated_at_utc)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_id) DO UPDATE
       SET default_template_body = EXCLUDED.default_template_body,
           default_theme_id = EXCLUDED.default_theme_id,
           updated_at_utc = NOW()
       RETURNING *`,
      [uid, body, theme]
    );
    return rows[0];
  }
  localState.user_settings[uid] = {
    user_id: uid,
    default_template_body: body,
    default_theme_id: theme,
    updated_at_utc: now,
  };
  saveLocalDb();
  return localState.user_settings[uid];
}

// ==================== MEDIA ====================
async function saveMedia({ owner_id, mime_type, filename, data_base64 }) {
  const id = makeId('img');
  const now = new Date().toISOString();
  if (usePg) {
    const { rows } = await pool.query(
      `INSERT INTO media (id, owner_id, mime_type, filename, data_base64)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, owner_id, mime_type, filename, created_at_utc`,
      [id, String(owner_id), mime_type, filename, data_base64]
    );
    return rows[0];
  }
  localState.media[id] = { id, owner_id: String(owner_id), mime_type, filename, data_base64, created_at_utc: now };
  saveLocalDb();
  return { id, owner_id: String(owner_id), mime_type, filename, created_at_utc: now };
}

async function getMedia(id) {
  if (!id) return null;
  if (usePg) {
    const { rows } = await pool.query('SELECT * FROM media WHERE id = $1', [id]);
    return rows[0] || null;
  }
  return localState.media[id] || null;
}

// ==================== HOST CHANNELS ====================
async function upsertHostChannel({ owner_id, chat_id, title, username, chat_type, invite_link, bot_is_admin = true }) {
  const oid = String(owner_id);
  const cid = String(chat_id);
  const cleanUser = username ? String(username).replace(/^@/, '') : null;

  if (usePg) {
    const { rows } = await pool.query(
      `INSERT INTO host_channels (owner_id, chat_id, title, username, chat_type, invite_link, bot_is_admin)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (owner_id, chat_id) DO UPDATE
       SET title = EXCLUDED.title,
           username = COALESCE(EXCLUDED.username, host_channels.username),
           chat_type = EXCLUDED.chat_type,
           invite_link = COALESCE(EXCLUDED.invite_link, host_channels.invite_link),
           bot_is_admin = EXCLUDED.bot_is_admin
       RETURNING *`,
      [oid, cid, title || cid, cleanUser, chat_type || 'channel', invite_link || null, Boolean(bot_is_admin)]
    );
    return rows[0];
  }

  let existing = localState.host_channels.find((c) => c.owner_id === oid && c.chat_id === cid);
  if (existing) {
    existing.title = title || existing.title;
    if (cleanUser) existing.username = cleanUser;
    if (invite_link) existing.invite_link = invite_link;
    existing.bot_is_admin = Boolean(bot_is_admin);
  } else {
    existing = {
      id: localState.seq.host_channels++,
      owner_id: oid,
      chat_id: cid,
      title: title || cid,
      username: cleanUser,
      chat_type: chat_type || 'channel',
      invite_link: invite_link || null,
      bot_is_admin: Boolean(bot_is_admin),
      added_at_utc: new Date().toISOString(),
    };
    localState.host_channels.push(existing);
  }
  saveLocalDb();
  return existing;
}

async function listHostChannels(ownerId) {
  const oid = String(ownerId);
  if (usePg) {
    const { rows } = await pool.query(
      'SELECT * FROM host_channels WHERE owner_id = $1 AND bot_is_admin = TRUE ORDER BY added_at_utc DESC',
      [oid]
    );
    return rows;
  }
  return localState.host_channels.filter((c) => c.owner_id === oid && c.bot_is_admin !== false);
}

async function removeHostChannel(ownerId, chatId) {
  const oid = String(ownerId);
  const cid = String(chatId);
  if (usePg) {
    await pool.query('DELETE FROM host_channels WHERE owner_id = $1 AND chat_id = $2', [oid, cid]);
    return;
  }
  localState.host_channels = localState.host_channels.filter((c) => !(c.owner_id === oid && c.chat_id === cid));
  saveLocalDb();
}

// ==================== TEMPLATES ====================
async function listTemplates(ownerId) {
  const oid = String(ownerId);
  if (usePg) {
    const { rows } = await pool.query(
      'SELECT * FROM templates WHERE owner_id = $1 ORDER BY is_default DESC, updated_at_utc DESC',
      [oid]
    );
    return rows.map(normalizeTemplateRow);
  }
  return localState.templates
    .filter((t) => t.owner_id === oid)
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || new Date(b.updated_at_utc) - new Date(a.updated_at_utc))
    .map(normalizeTemplateRow);
}

async function saveTemplate(ownerId, data) {
  const oid = String(ownerId);
  const id = data.id || makeId('tpl');
  const now = new Date().toISOString();
  const payload = {
    id,
    owner_id: oid,
    name: (data.name || 'Untitled Template').trim(),
    is_default: Boolean(data.is_default),
    title: data.title || '',
    prize: data.prize || '',
    description: data.description || '',
    body_template: (data.body_template || DEFAULT_TEMPLATE_BODY).trim(),
    theme_id: data.theme_id || 'cyber_neon',
    media_id: data.media_id || null,
    custom_image_url: data.custom_image_url || null,
    required_channels: Array.isArray(data.required_channels) ? data.required_channels : [],
    bonus_channels: Array.isArray(data.bonus_channels) ? data.bonus_channels : [],
    base_entries: Math.max(1, Number(data.base_entries || 1)),
    referral_bonus: Math.max(0, Number(data.referral_bonus || 0)),
    max_referral_entries: Math.max(0, Number(data.max_referral_entries ?? 10)),
    winners_count: Math.max(1, Number(data.winners_count || 1)),
    reverify_on_draw: data.reverify_on_draw !== false,
    created_at_utc: now,
    updated_at_utc: now,
  };

  if (usePg) {
    if (payload.is_default) {
      await pool.query('UPDATE templates SET is_default = FALSE WHERE owner_id = $1', [oid]);
    }
    const { rows } = await pool.query(
      `INSERT INTO templates (
         id, owner_id, name, is_default, title, prize, description, body_template,
         theme_id, media_id, custom_image_url, required_channels, bonus_channels,
         base_entries, referral_bonus, max_referral_entries, winners_count, reverify_on_draw
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         is_default = EXCLUDED.is_default,
         title = EXCLUDED.title,
         prize = EXCLUDED.prize,
         description = EXCLUDED.description,
         body_template = EXCLUDED.body_template,
         theme_id = EXCLUDED.theme_id,
         media_id = EXCLUDED.media_id,
         custom_image_url = EXCLUDED.custom_image_url,
         required_channels = EXCLUDED.required_channels,
         bonus_channels = EXCLUDED.bonus_channels,
         base_entries = EXCLUDED.base_entries,
         referral_bonus = EXCLUDED.referral_bonus,
         max_referral_entries = EXCLUDED.max_referral_entries,
         winners_count = EXCLUDED.winners_count,
         reverify_on_draw = EXCLUDED.reverify_on_draw,
         updated_at_utc = NOW()
       RETURNING *`,
      [
        payload.id, payload.owner_id, payload.name, payload.is_default, payload.title,
        payload.prize, payload.description, payload.body_template, payload.theme_id,
        payload.media_id, payload.custom_image_url, JSON.stringify(payload.required_channels),
        JSON.stringify(payload.bonus_channels), payload.base_entries, payload.referral_bonus,
        payload.max_referral_entries, payload.winners_count, payload.reverify_on_draw,
      ]
    );
    return normalizeTemplateRow(rows[0]);
  }

  if (payload.is_default) {
    localState.templates.forEach((t) => {
      if (t.owner_id === oid) t.is_default = false;
    });
  }
  const idx = localState.templates.findIndex((t) => t.id === id && t.owner_id === oid);
  if (idx >= 0) {
    payload.created_at_utc = localState.templates[idx].created_at_utc;
    localState.templates[idx] = payload;
  } else {
    localState.templates.push(payload);
  }
  saveLocalDb();
  return normalizeTemplateRow(payload);
}

async function deleteTemplate(ownerId, templateId) {
  const oid = String(ownerId);
  if (usePg) {
    await pool.query('DELETE FROM templates WHERE id = $1 AND owner_id = $2', [templateId, oid]);
    return;
  }
  localState.templates = localState.templates.filter((t) => !(t.id === templateId && t.owner_id === oid));
  saveLocalDb();
}

// ==================== GIVEAWAYS ====================
async function createGiveaway(data) {
  const id = makeId('gw');
  const now = new Date().toISOString();
  const row = {
    id,
    host_id: String(data.host_id),
    host_username: data.host_username || '',
    host_name: data.host_name || 'Host',
    title: data.title,
    prize: data.prize,
    description: data.description || '',
    body_template: (data.body_template || DEFAULT_TEMPLATE_BODY).trim(),
    theme_id: data.theme_id || 'cyber_neon',
    media_id: data.media_id || null,
    custom_image_url: data.custom_image_url || null,
    target_chat_id: data.target_chat_id ? String(data.target_chat_id) : null,
    target_chat_title: data.target_chat_title || null,
    posted_message_id: data.posted_message_id || null,
    posted_has_photo: data.posted_has_photo !== false,
    required_channels: Array.isArray(data.required_channels) ? data.required_channels : [],
    bonus_channels: Array.isArray(data.bonus_channels) ? data.bonus_channels : [],
    base_entries: Math.max(1, Number(data.base_entries || 1)),
    referral_bonus: Math.max(0, Number(data.referral_bonus || 0)),
    max_referral_entries: Math.max(0, Number(data.max_referral_entries ?? 10)),
    winners_count: Math.max(1, Number(data.winners_count || 1)),
    reverify_on_draw: data.reverify_on_draw !== false,
    auto_draw_on_end: data.auto_draw_on_end !== false,
    status: data.status || 'draft',
    ends_at_utc: new Date(data.ends_at_utc).toISOString(),
    ended_at_utc: null,
    created_at_utc: now,
    updated_at_utc: now,
  };

  if (usePg) {
    const { rows } = await pool.query(
      `INSERT INTO giveaways (
         id, host_id, host_username, host_name, title, prize, description, body_template,
         theme_id, media_id, custom_image_url, target_chat_id, target_chat_title,
         posted_message_id, posted_has_photo, required_channels, bonus_channels,
         base_entries, referral_bonus, max_referral_entries, winners_count,
         reverify_on_draw, auto_draw_on_end, status, ends_at_utc
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18,$19,$20,$21,$22,$23,$24,$25)
       RETURNING *`,
      [
        row.id, row.host_id, row.host_username, row.host_name, row.title, row.prize,
        row.description, row.body_template, row.theme_id, row.media_id, row.custom_image_url,
        row.target_chat_id, row.target_chat_title, row.posted_message_id, row.posted_has_photo,
        JSON.stringify(row.required_channels), JSON.stringify(row.bonus_channels),
        row.base_entries, row.referral_bonus, row.max_referral_entries, row.winners_count,
        row.reverify_on_draw, row.auto_draw_on_end, row.status, row.ends_at_utc,
      ]
    );
    return normalizeGiveawayRow(rows[0]);
  }

  localState.giveaways.push(row);
  saveLocalDb();
  return normalizeGiveawayRow(row);
}

async function getGiveaway(id) {
  if (usePg) {
    const { rows } = await pool.query('SELECT * FROM giveaways WHERE id = $1', [id]);
    return normalizeGiveawayRow(rows[0]);
  }
  const found = localState.giveaways.find((g) => g.id === id);
  return normalizeGiveawayRow(found);
}

async function updateGiveaway(id, patch) {
  const allowed = [
    'title', 'prize', 'description', 'body_template', 'theme_id', 'media_id', 'custom_image_url',
    'target_chat_id', 'target_chat_title', 'posted_message_id', 'posted_has_photo',
    'required_channels', 'bonus_channels', 'base_entries', 'referral_bonus',
    'max_referral_entries', 'winners_count', 'reverify_on_draw', 'auto_draw_on_end',
    'status', 'ends_at_utc', 'ended_at_utc',
  ];

  if (usePg) {
    const sets = [];
    const vals = [];
    let idx = 1;
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        if (key === 'required_channels' || key === 'bonus_channels') {
          sets.push(`${key} = $${idx++}::jsonb`);
          vals.push(JSON.stringify(patch[key]));
        } else {
          sets.push(`${key} = $${idx++}`);
          vals.push(patch[key]);
        }
      }
    }
    if (sets.length === 0) return getGiveaway(id);
    sets.push('updated_at_utc = NOW()');
    vals.push(id);
    const { rows } = await pool.query(
      `UPDATE giveaways SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
      vals
    );
    return normalizeGiveawayRow(rows[0]);
  }

  const g = localState.giveaways.find((x) => x.id === id);
  if (!g) return null;
  for (const key of allowed) {
    if (patch[key] !== undefined) g[key] = patch[key];
  }
  g.updated_at_utc = new Date().toISOString();
  saveLocalDb();
  return normalizeGiveawayRow(g);
}

async function listGiveawaysByHost(hostId) {
  const hid = String(hostId);
  if (usePg) {
    const { rows } = await pool.query(
      `SELECT g.*,
              COALESCE(p.cnt, 0)::int AS participants_count,
              COALESCE(p.tot, 0)::int AS entries_count
       FROM giveaways g
       LEFT JOIN (
         SELECT giveaway_id, COUNT(*) AS cnt, SUM(total_entries) AS tot
         FROM participants GROUP BY giveaway_id
       ) p ON p.giveaway_id = g.id
       WHERE g.host_id = $1
       ORDER BY g.created_at_utc DESC`,
      [hid]
    );
    return rows.map((r) => ({
      ...normalizeGiveawayRow(r),
      participants_count: Number(r.participants_count || 0),
      entries_count: Number(r.entries_count || 0),
    }));
  }

  return localState.giveaways
    .filter((g) => g.host_id === hid)
    .sort((a, b) => new Date(b.created_at_utc) - new Date(a.created_at_utc))
    .map((g) => {
      const ps = localState.participants.filter((p) => p.giveaway_id === g.id);
      return {
        ...normalizeGiveawayRow(g),
        participants_count: ps.length,
        entries_count: ps.reduce((s, p) => s + Number(p.total_entries || 0), 0),
      };
    });
}

async function listActiveGiveaways(limit = 30) {
  if (usePg) {
    const { rows } = await pool.query(
      `SELECT g.*,
              COALESCE(p.cnt, 0)::int AS participants_count,
              COALESCE(p.tot, 0)::int AS entries_count
       FROM giveaways g
       LEFT JOIN (
         SELECT giveaway_id, COUNT(*) AS cnt, SUM(total_entries) AS tot
         FROM participants GROUP BY giveaway_id
       ) p ON p.giveaway_id = g.id
       WHERE g.status IN ('active', 'ended')
       ORDER BY CASE WHEN g.status = 'active' THEN 0 ELSE 1 END, g.created_at_utc DESC
       LIMIT $1`,
      [limit]
    );
    return rows.map((r) => ({
      ...normalizeGiveawayRow(r),
      participants_count: Number(r.participants_count || 0),
      entries_count: Number(r.entries_count || 0),
    }));
  }

  return localState.giveaways
    .filter((g) => g.status === 'active' || g.status === 'ended')
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return new Date(b.created_at_utc) - new Date(a.created_at_utc);
    })
    .slice(0, limit)
    .map((g) => {
      const ps = localState.participants.filter((p) => p.giveaway_id === g.id);
      return {
        ...normalizeGiveawayRow(g),
        participants_count: ps.length,
        entries_count: ps.reduce((s, p) => s + Number(p.total_entries || 0), 0),
      };
    });
}

async function listDueGiveaways() {
  if (usePg) {
    const { rows } = await pool.query(
      `SELECT * FROM giveaways WHERE status = 'active' AND ends_at_utc <= NOW()`
    );
    return rows.map(normalizeGiveawayRow);
  }
  const now = Date.now();
  return localState.giveaways
    .filter((g) => g.status === 'active' && new Date(g.ends_at_utc).getTime() <= now)
    .map(normalizeGiveawayRow);
}

// ==================== PARTICIPANTS ====================
async function getParticipant(giveawayId, userId) {
  const uid = String(userId);
  if (usePg) {
    const { rows } = await pool.query(
      'SELECT * FROM participants WHERE giveaway_id = $1 AND user_id = $2',
      [giveawayId, uid]
    );
    return normalizeParticipantRow(rows[0]);
  }
  return normalizeParticipantRow(
    localState.participants.find((p) => p.giveaway_id === giveawayId && p.user_id === uid)
  );
}

async function listParticipants(giveawayId) {
  if (usePg) {
    const { rows } = await pool.query(
      'SELECT * FROM participants WHERE giveaway_id = $1 ORDER BY joined_at_utc ASC, id ASC',
      [giveawayId]
    );
    return rows.map(normalizeParticipantRow);
  }
  return localState.participants
    .filter((p) => p.giveaway_id === giveawayId)
    .sort((a, b) => new Date(a.joined_at_utc) - new Date(b.joined_at_utc) || a.id - b.id)
    .map(normalizeParticipantRow);
}

async function getGiveawayStats(giveawayId) {
  if (usePg) {
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS cnt, COALESCE(SUM(total_entries), 0)::int AS tot FROM participants WHERE giveaway_id = $1',
      [giveawayId]
    );
    return {
      participantsCount: Number(rows[0]?.cnt || 0),
      entriesCount: Number(rows[0]?.tot || 0),
    };
  }
  const ps = localState.participants.filter((p) => p.giveaway_id === giveawayId);
  return {
    participantsCount: ps.length,
    entriesCount: ps.reduce((s, p) => s + Number(p.total_entries || 0), 0),
  };
}

async function upsertParticipant(data) {
  const uid = String(data.user_id);
  const base = Math.max(1, Number(data.base_entries ?? 1));
  const bonus = Math.max(0, Number(data.bonus_entries ?? 0));
  const ref = Math.max(0, Number(data.referral_entries ?? 0));
  const total = base + bonus + ref;
  const claimed = Array.isArray(data.claimed_bonus_channels) ? data.claimed_bonus_channels : [];

  if (usePg) {
    const { rows } = await pool.query(
      `INSERT INTO participants (
         giveaway_id, user_id, username, first_name, last_name,
         base_entries, bonus_entries, referral_entries, total_entries,
         claimed_bonus_channels, referred_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
       ON CONFLICT (giveaway_id, user_id) DO UPDATE SET
         username = EXCLUDED.username,
         first_name = EXCLUDED.first_name,
         last_name = EXCLUDED.last_name,
         base_entries = EXCLUDED.base_entries,
         bonus_entries = EXCLUDED.bonus_entries,
         referral_entries = EXCLUDED.referral_entries,
         total_entries = EXCLUDED.total_entries,
         claimed_bonus_channels = EXCLUDED.claimed_bonus_channels,
         updated_at_utc = NOW()
       RETURNING *`,
      [
        data.giveaway_id, uid, data.username || '', data.first_name || 'User', data.last_name || '',
        base, bonus, ref, total, JSON.stringify(claimed), data.referred_by ? String(data.referred_by) : null,
      ]
    );
    return normalizeParticipantRow(rows[0]);
  }

  let p = localState.participants.find((x) => x.giveaway_id === data.giveaway_id && x.user_id === uid);
  const now = new Date().toISOString();
  if (p) {
    p.username = data.username || p.username;
    p.first_name = data.first_name || p.first_name;
    p.last_name = data.last_name || p.last_name;
    p.base_entries = base;
    p.bonus_entries = bonus;
    p.referral_entries = ref;
    p.total_entries = total;
    p.claimed_bonus_channels = claimed;
    p.updated_at_utc = now;
  } else {
    p = {
      id: localState.seq.participants++,
      giveaway_id: data.giveaway_id,
      user_id: uid,
      username: data.username || '',
      first_name: data.first_name || 'User',
      last_name: data.last_name || '',
      base_entries: base,
      bonus_entries: bonus,
      referral_entries: ref,
      total_entries: total,
      claimed_bonus_channels: claimed,
      referred_by: data.referred_by ? String(data.referred_by) : null,
      joined_at_utc: now,
      updated_at_utc: now,
    };
    localState.participants.push(p);
  }
  saveLocalDb();
  return normalizeParticipantRow(p);
}

async function addReferralEntries(giveawayId, referrerUserId, addAmount, maxCap) {
  const p = await getParticipant(giveawayId, referrerUserId);
  if (!p) return null;
  const nextRef = maxCap > 0 ? Math.min(maxCap, p.referral_entries + addAmount) : p.referral_entries + addAmount;
  if (nextRef === p.referral_entries) return p;
  return upsertParticipant({ ...p, referral_entries: nextRef });
}

// ==================== DRAW LOGS ====================
async function listDrawLogs(giveawayId) {
  if (usePg) {
    const { rows } = await pool.query(
      'SELECT * FROM draw_logs WHERE giveaway_id = $1 ORDER BY round_number ASC, slot_number ASC, id ASC',
      [giveawayId]
    );
    return rows;
  }
  return localState.draw_logs
    .filter((d) => d.giveaway_id === giveawayId)
    .sort((a, b) => a.round_number - b.round_number || a.slot_number - b.slot_number || a.id - b.id);
}

async function deactivateDrawSlots(giveawayId, slotNumber = null) {
  if (usePg) {
    if (slotNumber !== null && slotNumber !== undefined) {
      await pool.query(
        'UPDATE draw_logs SET is_active_winner = FALSE WHERE giveaway_id = $1 AND slot_number = $2',
        [giveawayId, Number(slotNumber)]
      );
    } else {
      await pool.query(
        'UPDATE draw_logs SET is_active_winner = FALSE WHERE giveaway_id = $1',
        [giveawayId]
      );
    }
    return;
  }
  localState.draw_logs.forEach((d) => {
    if (d.giveaway_id === giveawayId && (slotNumber === null || slotNumber === undefined || d.slot_number === Number(slotNumber))) {
      d.is_active_winner = false;
    }
  });
  saveLocalDb();
}

async function insertDrawLog(entry) {
  if (usePg) {
    const { rows } = await pool.query(
      `INSERT INTO draw_logs (
         giveaway_id, round_number, slot_number, draw_type,
         winner_user_id, winner_username, winner_name, winner_entries,
         winning_ticket, total_entries_pool, total_participants_pool, is_active_winner
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        entry.giveaway_id, entry.round_number, entry.slot_number, entry.draw_type,
        String(entry.winner_user_id), entry.winner_username || '', entry.winner_name,
        entry.winner_entries, entry.winning_ticket, entry.total_entries_pool,
        entry.total_participants_pool, entry.is_active_winner !== false,
      ]
    );
    return rows[0];
  }

  const row = {
    id: localState.seq.draw_logs++,
    ...entry,
    winner_user_id: String(entry.winner_user_id),
    is_active_winner: entry.is_active_winner !== false,
    drawn_at_utc: new Date().toISOString(),
  };
  localState.draw_logs.push(row);
  saveLocalDb();
  return row;
}

module.exports = {
  initDb,
  closeDb,
  getUserSettings,
  saveUserSettings,
  saveMedia,
  getMedia,
  upsertHostChannel,
  listHostChannels,
  removeHostChannel,
  listTemplates,
  saveTemplate,
  deleteTemplate,
  createGiveaway,
  getGiveaway,
  updateGiveaway,
  listGiveawaysByHost,
  listActiveGiveaways,
  listDueGiveaways,
  getParticipant,
  listParticipants,
  getGiveawayStats,
  upsertParticipant,
  addReferralEntries,
  listDrawLogs,
  deactivateDrawSlots,
  insertDrawLog,
};
