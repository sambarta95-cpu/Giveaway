const express = require('express');
const multer = require('multer');
const config = require('../config');
const db = require('../db');
const events = require('../services/events');
const gwService = require('../services/giveaway');
const { requireTelegramAuth, optionalTelegramAuth } = require('../services/auth');
const { DEFAULT_TEMPLATE_BODY } = require('../services/template');
const { buildParticipantsWorkbook } = require('../services/excel');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|webp|gif)$/i.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only PNG, JPG, WEBP, or GIF images are allowed (max 5MB).'));
    }
  },
});

function isHostOrAdmin(giveaway, userId) {
  return String(giveaway.host_id) === String(userId) || config.ADMIN_IDS.includes(String(userId));
}

function sanitizeChannelList(arr, isBonus = false) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => {
      const n = gwService.normalizeChannelInput(item);
      if (!n) return null;
      if (isBonus) {
        n.bonus_entries = Math.max(1, Number(item.bonus_entries || 1));
      } else {
        delete n.bonus_entries;
      }
      return n;
    })
    .filter(Boolean);
}

// ==================== BOOTSTRAP ====================
router.get('/bootstrap', requireTelegramAuth, async (req, res, next) => {
  try {
    const user = req.tgUser;
    const [settings, templates, channels, myGiveaways, activeGiveaways] = await Promise.all([
      db.getUserSettings(user.id),
      db.listTemplates(user.id),
      db.listHostChannels(user.id),
      db.listGiveawaysByHost(user.id),
      db.listActiveGiveaways(30),
    ]);

    res.json({
      user,
      bot: {
        username: config.BOT_USERNAME,
        mini_app_short_name: config.MINI_APP_SHORT_NAME,
        mini_app_url: config.miniAppDeepLink(),
      },
      now_utc: new Date().toISOString(),
      themes: config.THEMES,
      system_default_template: DEFAULT_TEMPLATE_BODY,
      settings,
      templates,
      channels,
      my_giveaways: myGiveaways,
      active_giveaways: activeGiveaways,
    });
  } catch (err) {
    next(err);
  }
});

// ==================== USER DEFAULT TEMPLATE SETTINGS ====================
router.put('/settings', requireTelegramAuth, async (req, res, next) => {
  try {
    const saved = await db.saveUserSettings(req.tgUser.id, {
      default_template_body: req.body.default_template_body || DEFAULT_TEMPLATE_BODY,
      default_theme_id: req.body.default_theme_id || 'cyber_neon',
    });
    res.json({ settings: saved });
  } catch (err) {
    next(err);
  }
});

// ==================== MEDIA UPLOAD & SERVE ====================
router.post('/media', requireTelegramAuth, upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file uploaded' });
    }
    const saved = await db.saveMedia({
      owner_id: req.tgUser.id,
      mime_type: req.file.mimetype,
      filename: req.file.originalname || 'banner.png',
      data_base64: req.file.buffer.toString('base64'),
    });
    res.json({
      media: {
        id: saved.id,
        url: `/api/media/${saved.id}`,
        filename: saved.filename,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/media/:id', async (req, res, next) => {
  try {
    const media = await db.getMedia(req.params.id);
    if (!media) return res.status(404).send('Not found');
    const buf = Buffer.from(media.data_base64, 'base64');
    res.setHeader('Content-Type', media.mime_type || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

// ==================== CHANNELS ====================
router.get('/channels', requireTelegramAuth, async (req, res, next) => {
  try {
    const channels = await db.listHostChannels(req.tgUser.id);
    res.json({ channels });
  } catch (err) {
    next(err);
  }
});

router.post('/channels/verify', requireTelegramAuth, async (req, res, next) => {
  try {
    const chatInput = (req.body.chat_id || '').trim();
    if (!chatInput) return res.status(400).json({ error: 'Please enter a @channel username or chat ID' });

    const info = await gwService.resolveChannelMetadata({
      chat_id: chatInput,
      invite_link: req.body.invite_link || '',
    });

    const saved = await db.upsertHostChannel({
      owner_id: req.tgUser.id,
      ...info,
    });
    res.json({ channel: saved, bot_is_admin: info.bot_is_admin });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/channels/:chatId', requireTelegramAuth, async (req, res, next) => {
  try {
    await db.removeHostChannel(req.tgUser.id, req.params.chatId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ==================== TEMPLATES ====================
router.get('/templates', requireTelegramAuth, async (req, res, next) => {
  try {
    const templates = await db.listTemplates(req.tgUser.id);
    res.json({ templates });
  } catch (err) {
    next(err);
  }
});

router.post('/templates', requireTelegramAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    const saved = await db.saveTemplate(req.tgUser.id, {
      id: body.id || undefined,
      name: body.name || body.title || 'My Template',
      is_default: Boolean(body.is_default),
      title: body.title || '',
      prize: body.prize || '',
      description: body.description || '',
      body_template: body.body_template || DEFAULT_TEMPLATE_BODY,
      theme_id: body.theme_id || 'cyber_neon',
      media_id: body.media_id || null,
      custom_image_url: body.custom_image_url || null,
      required_channels: sanitizeChannelList(body.required_channels, false),
      bonus_channels: sanitizeChannelList(body.bonus_channels, true),
      base_entries: body.base_entries,
      referral_bonus: body.referral_bonus,
      max_referral_entries: body.max_referral_entries,
      winners_count: body.winners_count,
      reverify_on_draw: body.reverify_on_draw,
    });
    res.json({ template: saved });
  } catch (err) {
    next(err);
  }
});

router.delete('/templates/:id', requireTelegramAuth, async (req, res, next) => {
  try {
    await db.deleteTemplate(req.tgUser.id, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Send live template preview to host via @mygwagentbot DM
router.post('/preview', requireTelegramAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    const draft = {
      title: body.title || 'Sample Giveaway',
      prize: body.prize || '100 USDT / Telegram Premium',
      description: body.description || '',
      body_template: body.body_template || DEFAULT_TEMPLATE_BODY,
      theme_id: body.theme_id || 'cyber_neon',
      media_id: body.media_id || null,
      custom_image_url: body.custom_image_url || null,
      required_channels: sanitizeChannelList(body.required_channels, false),
      bonus_channels: sanitizeChannelList(body.bonus_channels, true),
      referral_bonus: Number(body.referral_bonus || 0),
      winners_count: Math.max(1, Number(body.winners_count || 1)),
      ends_at_utc: body.ends_at_utc || new Date(Date.now() + 86400000).toISOString(),
      host_name: [req.tgUser.first_name, req.tgUser.last_name].filter(Boolean).join(' '),
      host_username: req.tgUser.username || '',
      status: 'active',
    };
    await gwService.sendPreviewToHost(draft, req.tgUser.id);
    res.json({ ok: true, message: `Preview sent to your DM in @${config.BOT_USERNAME}!` });
  } catch (err) {
    res.status(400).json({
      error: `Could not send preview: ${err.message}. Start a chat with @${config.BOT_USERNAME} first.`,
    });
  }
});

// ==================== GIVEAWAYS ====================
router.get('/giveaways', requireTelegramAuth, async (req, res, next) => {
  try {
    const [myGiveaways, activeGiveaways] = await Promise.all([
      db.listGiveawaysByHost(req.tgUser.id),
      db.listActiveGiveaways(30),
    ]);
    res.json({ my_giveaways: myGiveaways, active_giveaways: activeGiveaways });
  } catch (err) {
    next(err);
  }
});

router.post('/giveaways', requireTelegramAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.title || !b.title.trim()) return res.status(400).json({ error: 'Giveaway title is required' });
    if (!b.prize || !b.prize.trim()) return res.status(400).json({ error: 'Prize is required' });
    if (!b.ends_at_utc) return res.status(400).json({ error: 'UTC end date/time is required' });

    const endMs = new Date(b.ends_at_utc).getTime();
    if (Number.isNaN(endMs) || endMs <= Date.now() + 30000) {
      return res.status(400).json({ error: 'UTC end time must be at least 1 minute in the future' });
    }

    const hostName = [req.tgUser.first_name, req.tgUser.last_name].filter(Boolean).join(' ') || req.tgUser.username || 'Host';

    let gw = await db.createGiveaway({
      host_id: req.tgUser.id,
      host_username: req.tgUser.username || '',
      host_name: hostName,
      title: b.title.trim(),
      prize: b.prize.trim(),
      description: (b.description || '').trim(),
      body_template: b.body_template || DEFAULT_TEMPLATE_BODY,
      theme_id: b.theme_id || 'cyber_neon',
      media_id: b.media_id || null,
      custom_image_url: b.custom_image_url || null,
      target_chat_id: b.target_chat_id ? gwService.normalizeChannelInput(b.target_chat_id)?.chat_id : null,
      target_chat_title: b.target_chat_title || null,
      required_channels: sanitizeChannelList(b.required_channels, false),
      bonus_channels: sanitizeChannelList(b.bonus_channels, true),
      base_entries: Math.max(1, Number(b.base_entries || 1)),
      referral_bonus: Math.max(0, Number(b.referral_bonus || 0)),
      max_referral_entries: Math.max(0, Number(b.max_referral_entries ?? 10)),
      winners_count: Math.max(1, Number(b.winners_count || 1)),
      reverify_on_draw: b.reverify_on_draw !== false,
      auto_draw_on_end: b.auto_draw_on_end !== false,
      status: 'draft',
      ends_at_utc: new Date(endMs).toISOString(),
    });

    // If user clicked "Post & Activate Now", push to Telegram bot immediately!
    if (b.activate_now) {
      gw = await gwService.postAndActivateGiveaway(gw.id, gw.target_chat_id);
    }

    res.json({
      giveaway: gw,
      deep_link: config.miniAppDeepLink(`gw_${gw.id}`),
      roulette_link: config.miniAppDeepLink(`roulette_${gw.id}`),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/giveaways/:id/activate', requireTelegramAuth, async (req, res, next) => {
  try {
    const gw = await db.getGiveaway(req.params.id);
    if (!gw) return res.status(404).json({ error: 'Giveaway not found' });
    if (!isHostOrAdmin(gw, req.tgUser.id)) return res.status(403).json({ error: 'Only the host can activate this giveaway' });

    const target = req.body.target_chat_id
      ? gwService.normalizeChannelInput(req.body.target_chat_id)?.chat_id
      : gw.target_chat_id;

    const updated = await gwService.postAndActivateGiveaway(gw.id, target);
    res.json({ giveaway: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/giveaways/:id', optionalTelegramAuth, async (req, res, next) => {
  try {
    const gw = await db.getGiveaway(req.params.id);
    if (!gw) return res.status(404).json({ error: 'Giveaway not found' });

    const [participants, drawLogs] = await Promise.all([
      db.listParticipants(gw.id),
      db.listDrawLogs(gw.id),
    ]);

    const totalEntries = participants.reduce((s, p) => s + Number(p.total_entries || 1), 0);
    const wheelParticipants = participants.map((p) => {
      const displayName = p.username
        ? `@${p.username}`
        : [p.first_name, p.last_name].filter(Boolean).join(' ') || `User ${p.user_id.slice(-4)}`;
      return {
        user_id: String(p.user_id),
        username: p.username || '',
        display_name: displayName,
        total_entries: Number(p.total_entries || 1),
        base_entries: Number(p.base_entries || 1),
        bonus_entries: Number(p.bonus_entries || 0),
        referral_entries: Number(p.referral_entries || 0),
        win_chance_pct: totalEntries > 0 ? Number(((Number(p.total_entries || 1) / totalEntries) * 100).toFixed(2)) : 0,
      };
    });

    let myEntry = null;
    let referralLink = null;
    const isHost = req.tgUser ? isHostOrAdmin(gw, req.tgUser.id) : false;

    if (req.tgUser) {
      myEntry = participants.find((p) => String(p.user_id) === String(req.tgUser.id)) || null;
      referralLink = config.miniAppDeepLink(`ref_${gw.id}_${req.tgUser.id}`);
    }

    res.json({
      giveaway: gw,
      now_utc: new Date().toISOString(),
      is_host: isHost,
      stats: {
        participants_count: participants.length,
        entries_count: totalEntries,
      },
      my_entry: myEntry,
      referral_link: referralLink,
      wheel_participants: wheelParticipants,
      draw_logs: drawLogs,
      active_winners: drawLogs.filter((d) => d.is_active_winner),
      deep_link: config.miniAppDeepLink(`gw_${gw.id}`),
      roulette_link: config.miniAppDeepLink(`roulette_${gw.id}`),
    });
  } catch (err) {
    next(err);
  }
});

// Participant joins giveaway
router.post('/giveaways/:id/join', requireTelegramAuth, async (req, res, next) => {
  try {
    const referredBy = req.body.referred_by ? String(req.body.referred_by) : null;
    const result = await gwService.joinGiveaway(req.params.id, req.tgUser, referredBy);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Participant verifies bonus channels
router.post('/giveaways/:id/verify-bonus', requireTelegramAuth, async (req, res, next) => {
  try {
    const result = await gwService.verifyBonusChannels(req.params.id, req.tgUser);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Host ends giveaway anytime & picks winner(s)
router.post('/giveaways/:id/end', requireTelegramAuth, async (req, res, next) => {
  try {
    const gw = await db.getGiveaway(req.params.id);
    if (!gw) return res.status(404).json({ error: 'Giveaway not found' });
    if (!isHostOrAdmin(gw, req.tgUser.id)) return res.status(403).json({ error: 'Only the host can end this giveaway' });

    const result = await gwService.endGiveawayNow(gw.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Host rerolls winner(s)
router.post('/giveaways/:id/reroll', requireTelegramAuth, async (req, res, next) => {
  try {
    const gw = await db.getGiveaway(req.params.id);
    if (!gw) return res.status(404).json({ error: 'Giveaway not found' });
    if (!isHostOrAdmin(gw, req.tgUser.id)) return res.status(403).json({ error: 'Only the host can reroll winners' });

    const slotNumber = req.body.slot_number ? Number(req.body.slot_number) : null;
    const excludePrevious = req.body.exclude_previous !== false;
    const result = await gwService.drawWinners(gw.id, {
      isReroll: true,
      slotNumber,
      excludePrevious,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Direct Excel (.xlsx) download for host
router.get('/giveaways/:id/export', requireTelegramAuth, async (req, res, next) => {
  try {
    const gw = await db.getGiveaway(req.params.id);
    if (!gw) return res.status(404).json({ error: 'Giveaway not found' });
    if (!isHostOrAdmin(gw, req.tgUser.id)) return res.status(403).json({ error: 'Only the host can export participants' });

    const [participants, drawLogs] = await Promise.all([
      db.listParticipants(gw.id),
      db.listDrawLogs(gw.id),
    ]);
    const buf = await buildParticipantsWorkbook(gw, participants, drawLogs);
    const safeSlug = String(gw.title || gw.id).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
    const filename = `giveaway_${safeSlug}_${gw.id}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

// Send Excel (.xlsx) directly to host's Telegram DM via @mygwagentbot
router.post('/giveaways/:id/export-dm', requireTelegramAuth, async (req, res, next) => {
  try {
    const gw = await db.getGiveaway(req.params.id);
    if (!gw) return res.status(404).json({ error: 'Giveaway not found' });
    if (!isHostOrAdmin(gw, req.tgUser.id)) return res.status(403).json({ error: 'Only the host can export participants' });

    const out = await gwService.sendExcelToHost(gw.id, req.tgUser.id);
    res.json({ ok: true, ...out, message: `Excel sheet sent to your DM in @${config.BOT_USERNAME}!` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Real-time Server-Sent Events stream for live Roulette spins & participant updates
router.get('/giveaways/:id/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ giveaway_id: req.params.id, now_utc: new Date().toISOString() })}\n\n`);
  events.subscribe(req.params.id, res);

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 20000);

  res.on('close', () => clearInterval(keepAlive));
});

module.exports = router;
