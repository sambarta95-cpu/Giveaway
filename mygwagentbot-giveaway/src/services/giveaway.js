const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { InputFile, InlineKeyboard } = require('grammy');
const config = require('../config');
const db = require('../db');
const events = require('./events');
const { renderGiveawayPost, escapeHtml, formatUtc } = require('./template');
const { buildParticipantsWorkbook } = require('./excel');

let botInstance = null;
const postRefreshTimers = new Map();

function setBotInstance(bot) {
  botInstance = bot;
}

function getBot() {
  if (!botInstance) throw new Error('Telegram bot is not initialized');
  return botInstance;
}

function normalizeChannelInput(raw) {
  if (!raw) return null;
  const chatInput = String(raw.chat_id || raw.username || raw).trim();
  if (!chatInput) return null;

  let chat_id = chatInput;
  let username = raw.username ? String(raw.username).replace(/^@/, '').trim() : '';

  // Support pasting https://t.me/channelname
  const tmeMatch = chatInput.match(/^(?:https?:\/\/)?t\.me\/([a-zA-Z0-9_]{4,})$/i);
  if (tmeMatch) {
    username = tmeMatch[1];
    chat_id = `@${username}`;
  } else if (chatInput.startsWith('@')) {
    username = chatInput.slice(1);
    chat_id = `@${username}`;
  } else if (!/^-?\d+$/.test(chatInput) && /^[a-zA-Z][a-zA-Z0-9_]{3,}$/.test(chatInput)) {
    username = chatInput;
    chat_id = `@${username}`;
  }

  return {
    chat_id,
    username,
    title: (raw.title || (username ? `@${username}` : chat_id)).trim(),
    invite_link: raw.invite_link ? String(raw.invite_link).trim() : '',
    bonus_entries: raw.bonus_entries !== undefined ? Math.max(1, Number(raw.bonus_entries) || 1) : undefined,
  };
}

function channelKey(ch) {
  return String(ch.chat_id || (ch.username ? `@${ch.username}` : '')).toLowerCase();
}

async function checkUserMembership(chatIdOrUsername, userId) {
  const bot = getBot();
  try {
    const member = await bot.api.getChatMember(chatIdOrUsername, Number(userId));
    const ok =
      ['creator', 'administrator', 'member'].includes(member.status) ||
      (member.status === 'restricted' && Boolean(member.is_member));
    return { joined: ok, status: member.status };
  } catch (err) {
    return {
      joined: false,
      status: 'error',
      error: err.description || err.message || 'Could not verify channel membership (ensure @mygwagentbot is admin)',
    };
  }
}

async function resolveChannelMetadata(chatInput) {
  const normalized = normalizeChannelInput(chatInput);
  if (!normalized) throw new Error('Invalid channel identifier');
  const bot = getBot();
  try {
    const chat = await bot.api.getChat(normalized.chat_id);
    const me = await bot.api.getMe();
    let botIsAdmin = false;
    try {
      const m = await bot.api.getChatMember(chat.id, me.id);
      botIsAdmin = ['administrator', 'creator'].includes(m.status);
    } catch {
      botIsAdmin = false;
    }
    return {
      chat_id: String(chat.id),
      username: chat.username || normalized.username || '',
      title: chat.title || normalized.title,
      chat_type: chat.type,
      invite_link: normalized.invite_link || chat.invite_link || (chat.username ? `https://t.me/${chat.username}` : ''),
      bot_is_admin: botIsAdmin,
    };
  } catch (err) {
    throw new Error(
      `Cannot access ${normalized.chat_id}: ${err.description || err.message}. Add @${config.BOT_USERNAME} as admin to the channel first.`
    );
  }
}

async function getGiveawayImageSource(giveaway) {
  // Priority: 1) uploaded DB media, 2) custom external URL, 3) built-in theme PNG
  if (giveaway.media_id) {
    const media = await db.getMedia(giveaway.media_id);
    if (media && media.data_base64) {
      const buf = Buffer.from(media.data_base64, 'base64');
      return new InputFile(buf, media.filename || 'giveaway.png');
    }
  }
  if (giveaway.custom_image_url && /^https?:\/\//i.test(giveaway.custom_image_url)) {
    return giveaway.custom_image_url;
  }
  const theme = config.THEMES.find((t) => t.id === giveaway.theme_id) || config.THEMES[0];
  const themePath = path.join(process.cwd(), 'public', 'themes', theme.file);
  if (fs.existsSync(themePath)) {
    return new InputFile(themePath, theme.file);
  }
  return null;
}

function buildPublicPostKeyboard(giveaway, participantsCount = 0) {
  const kb = new InlineKeyboard();
  if (giveaway.status === 'active') {
    kb.text(`🎉 Participate (${participantsCount})`, `join:${giveaway.id}`)
      .url('⚡ Bonus & Status', config.miniAppDeepLink(`gw_${giveaway.id}`))
      .row()
      .url('🎰 Open Roulette Wheel', config.miniAppDeepLink(`roulette_${giveaway.id}`));
  } else {
    kb.url('🎰 Watch Official Roulette Draw', config.miniAppDeepLink(`roulette_${giveaway.id}`));
  }
  return kb;
}

function buildHostControlKeyboard(giveaway) {
  const kb = new InlineKeyboard();
  if (giveaway.status === 'active') {
    kb.text('🛑 End & Pick Winner Now', `host_end:${giveaway.id}`).row();
  } else if (giveaway.status === 'ended') {
    kb.text('🔄 Reroll Winner(s)', `host_reroll:${giveaway.id}`).row();
  }
  kb.text('📊 Send Excel Sheet', `host_excel:${giveaway.id}`)
    .text('🔄 Refresh Stats', `host_refresh:${giveaway.id}`)
    .row()
    .url('🎰 Open Roulette', config.miniAppDeepLink(`roulette_${giveaway.id}`))
    .url('📱 Manage in Mini App', config.miniAppDeepLink(`manage_${giveaway.id}`));
  return kb;
}

async function sendHostControlCard(giveaway) {
  const bot = getBot();
  const stats = await db.getGiveawayStats(giveaway.id);
  const drawLogs = await db.listDrawLogs(giveaway.id);
  const activeWinners = drawLogs.filter((d) => d.is_active_winner);

  const winnersSummary = activeWinners.length
    ? activeWinners
        .map((w, i) => `${i + 1}. ${w.winner_username ? '@' + escapeHtml(w.winner_username) : escapeHtml(w.winner_name)} (${w.winner_entries} entries)`)
        .join('\n')
    : 'Not drawn yet';

  const msg = [
    `🎛 <b>Host Control Panel</b>`,
    ``,
    `🎁 <b>${escapeHtml(giveaway.title)}</b>`,
    `🆔 ID: <code>${giveaway.id}</code>`,
    `📌 Status: <b>${giveaway.status.toUpperCase()}</b>`,
    `📣 Channel: ${escapeHtml(giveaway.target_chat_title || giveaway.target_chat_id || 'Draft')}`,
    `⏰ Ends (UTC): <code>${formatUtc(giveaway.ends_at_utc)}</code>`,
    `👥 Participants: <b>${stats.participantsCount}</b>  •  🎟 Entries: <b>${stats.entriesCount}</b>`,
    `🏆 Winner(s):\n${winnersSummary}`,
  ].join('\n');

  try {
    await bot.api.sendMessage(Number(giveaway.host_id), msg, {
      parse_mode: 'HTML',
      reply_markup: buildHostControlKeyboard(giveaway),
    });
  } catch (err) {
    console.warn(`[Bot] Could not DM host ${giveaway.host_id}:`, err.message);
  }
}

async function postAndActivateGiveaway(giveawayId, targetChatIdOverride = null) {
  const bot = getBot();
  let gw = await db.getGiveaway(giveawayId);
  if (!gw) throw new Error('Giveaway not found');

  const targetChat = targetChatIdOverride || gw.target_chat_id;
  if (!targetChat) {
    throw new Error('Please select or enter a target channel/chat to post the giveaway.');
  }

  let targetChatTitle = gw.target_chat_title || String(targetChat);
  let resolvedTargetId = String(targetChat);
  try {
    const chatInfo = await bot.api.getChat(targetChat);
    resolvedTargetId = String(chatInfo.id);
    targetChatTitle = chatInfo.title || (chatInfo.username ? `@${chatInfo.username}` : resolvedTargetId);
  } catch (err) {
    throw new Error(
      `Cannot post to ${targetChat}: ${err.description || err.message}. Make sure @${config.BOT_USERNAME} is an administrator with permission to post messages.`
    );
  }

  gw = await db.updateGiveaway(gw.id, {
    status: 'active',
    target_chat_id: resolvedTargetId,
    target_chat_title: targetChatTitle,
  });

  const stats = await db.getGiveawayStats(gw.id);
  const photoSource = await getGiveawayImageSource(gw);
  const caption = renderGiveawayPost({ ...gw, has_photo: Boolean(photoSource) }, stats, []);
  const keyboard = buildPublicPostKeyboard(gw, stats.participantsCount);

  let sent;
  let postedHasPhoto = false;
  if (photoSource) {
    try {
      sent = await bot.api.sendPhoto(resolvedTargetId, photoSource, {
        caption,
        parse_mode: 'HTML',
        reply_markup: keyboard,
      });
      postedHasPhoto = true;
    } catch (photoErr) {
      console.warn('[Bot] sendPhoto failed, falling back to sendMessage:', photoErr.message);
      sent = await bot.api.sendMessage(resolvedTargetId, caption, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      });
      postedHasPhoto = false;
    }
  } else {
    sent = await bot.api.sendMessage(resolvedTargetId, caption, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  }

  gw = await db.updateGiveaway(gw.id, {
    posted_message_id: sent.message_id,
    posted_has_photo: postedHasPhoto,
  });

  await sendHostControlCard(gw);
  return gw;
}

async function sendPreviewToHost(giveawayData, hostUserId) {
  const bot = getBot();
  const photoSource = await getGiveawayImageSource(giveawayData);
  const caption =
    '👀 <b>TEMPLATE PREVIEW</b> (only visible to you)\n\n' +
    renderGiveawayPost({ ...giveawayData, has_photo: Boolean(photoSource) }, { participantsCount: 42, entriesCount: 118 }, []);

  const finalCaption = caption.length > 1015 ? caption.slice(0, 1012) + '...' : caption;
  if (photoSource) {
    await bot.api.sendPhoto(Number(hostUserId), photoSource, {
      caption: finalCaption,
      parse_mode: 'HTML',
    });
  } else {
    await bot.api.sendMessage(Number(hostUserId), finalCaption, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  }
}

async function refreshChannelPost(giveawayId, immediate = false) {
  if (!immediate) {
    // Throttle Telegram editMessage calls to avoid 429 rate limits during join spikes
    if (postRefreshTimers.has(giveawayId)) return;
    const timer = setTimeout(() => {
      postRefreshTimers.delete(giveawayId);
      refreshChannelPost(giveawayId, true).catch(() => {});
    }, 3500);
    postRefreshTimers.set(giveawayId, timer);
    return;
  }

  const gw = await db.getGiveaway(giveawayId);
  if (!gw || !gw.target_chat_id || !gw.posted_message_id) return;

  const stats = await db.getGiveawayStats(gw.id);
  const drawLogs = await db.listDrawLogs(gw.id);
  const activeWinners = drawLogs.filter((d) => d.is_active_winner);
  const text = renderGiveawayPost({ ...gw, has_photo: gw.posted_has_photo }, stats, activeWinners);
  const keyboard = buildPublicPostKeyboard(gw, stats.participantsCount);

  const bot = getBot();
  try {
    if (gw.posted_has_photo) {
      await bot.api.editMessageCaption(gw.target_chat_id, gw.posted_message_id, {
        caption: text,
        parse_mode: 'HTML',
        reply_markup: keyboard,
      });
    } else {
      await bot.api.editMessageText(gw.target_chat_id, gw.posted_message_id, text, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      });
    }
  } catch (err) {
    if (!String(err.message || '').includes('message is not modified')) {
      console.warn(`[Bot] Could not refresh channel post for ${gw.id}:`, err.message);
    }
  }
}

async function joinGiveaway(giveawayId, tgUser, referredBy = null) {
  const gw = await db.getGiveaway(giveawayId);
  if (!gw) throw new Error('Giveaway not found');
  if (gw.status !== 'active') {
    throw new Error(gw.status === 'ended' ? 'This giveaway has already ended.' : 'This giveaway is not active yet.');
  }
  if (new Date(gw.ends_at_utc).getTime() <= Date.now()) {
    throw new Error('This giveaway has reached its UTC end time.');
  }

  // Verify all required channels
  const missingChannels = [];
  for (const ch of gw.required_channels || []) {
    const check = await checkUserMembership(ch.chat_id, tgUser.id);
    if (!check.joined) {
      missingChannels.push({ ...ch, reason: check.error || 'Not joined yet' });
    }
  }
  if (missingChannels.length > 0) {
    return {
      ok: false,
      code: 'CHANNELS_REQUIRED',
      missing_channels: missingChannels,
      message: 'Please join all required channels to enter this giveaway.',
    };
  }

  const existing = await db.getParticipant(gw.id, tgUser.id);
  const isNew = !existing;

  // Auto-check bonus channels right on join too!
  const claimedSet = new Set(existing?.claimed_bonus_channels || []);
  let bonusEntries = 0;
  const bonusStatus = [];

  for (const bch of gw.bonus_channels || []) {
    const key = channelKey(bch);
    const check = await checkUserMembership(bch.chat_id, tgUser.id);
    if (check.joined) {
      claimedSet.add(key);
    } else {
      claimedSet.delete(key);
    }
    const pts = Math.max(1, Number(bch.bonus_entries || 1));
    if (claimedSet.has(key)) {
      bonusEntries += pts;
    }
    bonusStatus.push({ ...bch, joined: check.joined, bonus_entries: pts });
  }

  const cleanRef =
    referredBy && String(referredBy) !== String(tgUser.id) && isNew ? String(referredBy) : existing?.referred_by || null;

  const participant = await db.upsertParticipant({
    giveaway_id: gw.id,
    user_id: tgUser.id,
    username: tgUser.username || '',
    first_name: tgUser.first_name || 'User',
    last_name: tgUser.last_name || '',
    base_entries: gw.base_entries || 1,
    bonus_entries: bonusEntries,
    referral_entries: existing?.referral_entries || 0,
    claimed_bonus_channels: Array.from(claimedSet),
    referred_by: cleanRef,
  });

  // Award referral entries to referrer if brand new participant
  if (isNew && cleanRef && gw.referral_bonus > 0) {
    await db.addReferralEntries(gw.id, cleanRef, gw.referral_bonus, gw.max_referral_entries);
  }

  const stats = await db.getGiveawayStats(gw.id);
  refreshChannelPost(gw.id, false);
  events.broadcast(gw.id, 'participants_updated', {
    giveaway_id: gw.id,
    participants_count: stats.participantsCount,
    entries_count: stats.entriesCount,
  });

  return {
    ok: true,
    is_new: isNew,
    participant,
    bonus_status: bonusStatus,
    stats,
  };
}

async function verifyBonusChannels(giveawayId, tgUser) {
  const gw = await db.getGiveaway(giveawayId);
  if (!gw) throw new Error('Giveaway not found');
  if (gw.status !== 'active') throw new Error('Giveaway is no longer active');

  const existing = await db.getParticipant(gw.id, tgUser.id);
  if (!existing) {
    return joinGiveaway(giveawayId, tgUser, null);
  }

  const claimed = [];
  let bonusEntries = 0;
  const bonusStatus = [];

  for (const bch of gw.bonus_channels || []) {
    const check = await checkUserMembership(bch.chat_id, tgUser.id);
    const pts = Math.max(1, Number(bch.bonus_entries || 1));
    if (check.joined) {
      claimed.push(channelKey(bch));
      bonusEntries += pts;
    }
    bonusStatus.push({ ...bch, joined: check.joined, bonus_entries: pts, error: check.error });
  }

  const updated = await db.upsertParticipant({
    ...existing,
    username: tgUser.username || existing.username,
    first_name: tgUser.first_name || existing.first_name,
    last_name: tgUser.last_name || existing.last_name,
    bonus_entries: bonusEntries,
    claimed_bonus_channels: claimed,
  });

  const stats = await db.getGiveawayStats(gw.id);
  refreshChannelPost(gw.id, false);
  events.broadcast(gw.id, 'participants_updated', {
    giveaway_id: gw.id,
    participants_count: stats.participantsCount,
    entries_count: stats.entriesCount,
  });

  return { ok: true, participant: updated, bonus_status: bonusStatus, stats };
}

function pickWeightedWinner(pool) {
  const totalWeight = pool.reduce((sum, p) => sum + Math.max(1, Number(p.total_entries || 1)), 0);
  if (totalWeight <= 0 || pool.length === 0) return null;
  const winningTicket = crypto.randomInt(0, totalWeight);

  let cursor = 0;
  for (const p of pool) {
    const w = Math.max(1, Number(p.total_entries || 1));
    if (winningTicket < cursor + w) {
      return {
        winner: p,
        winningTicket,
        totalEntriesPool: totalWeight,
        totalParticipantsPool: pool.length,
      };
    }
    cursor += w;
  }
  const fallback = pool[pool.length - 1];
  return {
    winner: fallback,
    winningTicket: totalWeight - 1,
    totalEntriesPool: totalWeight,
    totalParticipantsPool: pool.length,
  };
}

async function filterEligiblePool(gw, participants, excludedIds) {
  let pool = participants.filter((p) => !excludedIds.has(String(p.user_id)) && Number(p.total_entries) > 0);
  if (!gw.reverify_on_draw || !gw.required_channels || gw.required_channels.length === 0) {
    return pool;
  }

  // Re-verify candidate only when selected so we don't spam Telegram API for 5,000 users!
  // We handle lazy re-verification during draw loop below.
  return pool;
}

async function isStillEligible(gw, participant) {
  if (!gw.reverify_on_draw || !gw.required_channels || gw.required_channels.length === 0) {
    return true;
  }
  for (const ch of gw.required_channels) {
    const res = await checkUserMembership(ch.chat_id, participant.user_id);
    if (!res.joined) return false;
  }
  return true;
}

async function drawWinners(giveawayId, { isReroll = false, slotNumber = null, excludePrevious = true } = {}) {
  const gw = await db.getGiveaway(giveawayId);
  if (!gw) throw new Error('Giveaway not found');

  const allParticipants = await db.listParticipants(gw.id);
  const existingLogs = await db.listDrawLogs(gw.id);
  const nextRound = existingLogs.length > 0 ? Math.max(...existingLogs.map((d) => d.round_number)) + 1 : 1;

  const excludedIds = new Set();
  if (isReroll) {
    if (excludePrevious) {
      existingLogs.forEach((d) => excludedIds.add(String(d.winner_user_id)));
    }
    // Keep other active winners excluded so the same user doesn't win two slots
    if (slotNumber !== null && slotNumber !== undefined) {
      existingLogs
        .filter((d) => d.is_active_winner && d.slot_number !== Number(slotNumber))
        .forEach((d) => excludedIds.add(String(d.winner_user_id)));
    }
    await db.deactivateDrawSlots(gw.id, slotNumber);
  } else {
    await db.deactivateDrawSlots(gw.id, null);
  }

  const slotsToDraw =
    isReroll && slotNumber !== null && slotNumber !== undefined
      ? [Number(slotNumber)]
      : Array.from({ length: Math.max(1, gw.winners_count) }, (_, i) => i + 1);

  const newlyDrawn = [];
  let pool = await filterEligiblePool(gw, allParticipants, excludedIds);

  for (const slot of slotsToDraw) {
    let picked = null;
    // Retry up to pool.length times if reverify_on_draw disqualifies a leaver
    while (pool.length > 0) {
      const candidate = pickWeightedWinner(pool);
      if (!candidate) break;
      const eligible = await isStillEligible(gw, candidate.winner);
      if (eligible) {
        picked = candidate;
        break;
      }
      // Remove disqualified leaver from pool and pick again
      pool = pool.filter((p) => String(p.user_id) !== String(candidate.winner.user_id));
    }
    if (!picked) break;

    const w = picked.winner;
    const fullName = [w.first_name, w.last_name].filter(Boolean).join(' ') || w.username || `User ${w.user_id}`;

    // Compute winning ticket relative to FULL participants wheel so the Mini App wheel lands accurately!
    const fullTotal = allParticipants.reduce((s, p) => s + Math.max(1, Number(p.total_entries || 1)), 0);
    let sliceStart = 0;
    for (const p of allParticipants) {
      const entries = Math.max(1, Number(p.total_entries || 1));
      if (String(p.user_id) === String(w.user_id)) {
        break;
      }
      sliceStart += entries;
    }
    const winnerWeight = Math.max(1, Number(w.total_entries || 1));
    const visualWinningTicket = sliceStart + crypto.randomInt(0, winnerWeight);

    const log = await db.insertDrawLog({
      giveaway_id: gw.id,
      round_number: nextRound,
      slot_number: slot,
      draw_type: isReroll ? 'reroll' : 'initial',
      winner_user_id: w.user_id,
      winner_username: w.username || '',
      winner_name: fullName,
      winner_entries: winnerWeight,
      winning_ticket: visualWinningTicket,
      total_entries_pool: fullTotal,
      total_participants_pool: allParticipants.length,
      is_active_winner: true,
    });
    newlyDrawn.push(log);

    // Exclude picked winner from subsequent slots in this round
    pool = pool.filter((p) => String(p.user_id) !== String(w.user_id));
  }

  const updatedGw = await db.updateGiveaway(gw.id, {
    status: 'ended',
    ended_at_utc: gw.ended_at_utc || new Date().toISOString(),
  });

  await refreshChannelPost(gw.id, true);
  await announceWinnersInChannel(updatedGw, newlyDrawn, isReroll);
  await sendHostControlCard(updatedGw);

  // Broadcast live roulette spin event to all watching Mini Apps!
  events.broadcast(gw.id, 'roulette_draw', {
    giveaway_id: gw.id,
    round_number: nextRound,
    is_reroll: isReroll,
    drawn: newlyDrawn,
    ended_at_utc: updatedGw.ended_at_utc,
  });

  return { giveaway: updatedGw, drawn: newlyDrawn, round_number: nextRound };
}

async function announceWinnersInChannel(gw, newlyDrawn, isReroll = false) {
  if (!gw.target_chat_id) return;
  const bot = getBot();
  const header = isReroll
    ? `🔄 <b>GIVEAWAY REROLL RESULT!</b>`
    : `🎊 <b>GIVEAWAY ENDED — WINNER(S) SELECTED!</b>`;

  const lines = newlyDrawn.length
    ? newlyDrawn
        .map((w) => {
          const mention = w.winner_username
            ? `@${escapeHtml(w.winner_username)}`
            : `<a href="tg://user?id=${w.winner_user_id}">${escapeHtml(w.winner_name)}</a>`;
          return `🏆 Slot #${w.slot_number}: <b>${mention}</b> (${w.winner_entries} entries • Ticket #${w.winning_ticket + 1}/${w.total_entries_pool})`;
        })
        .join('\n')
    : '😔 No eligible participants were available for this draw.';

  const msg = [
    header,
    ``,
    `🎁 <b>${escapeHtml(gw.title)}</b>`,
    `💎 <b>Prize:</b> ${escapeHtml(gw.prize)}`,
    ``,
    lines,
    ``,
    `⏰ <i>Drawn at ${formatUtc(new Date())}</i>`,
  ].join('\n');

  const kb = new InlineKeyboard().url(
    '🎰 Watch Winning Roulette Spin',
    config.miniAppDeepLink(`roulette_${gw.id}`)
  );

  try {
    await bot.api.sendMessage(gw.target_chat_id, msg, {
      parse_mode: 'HTML',
      reply_markup: kb,
      reply_parameters: gw.posted_message_id ? { message_id: gw.posted_message_id } : undefined,
    });
  } catch (err) {
    // Fallback without reply_parameters if original message was deleted
    try {
      await bot.api.sendMessage(gw.target_chat_id, msg, {
        parse_mode: 'HTML',
        reply_markup: kb,
      });
    } catch (innerErr) {
      console.warn(`[Bot] Failed to announce winners in ${gw.target_chat_id}:`, innerErr.message);
    }
  }
}

async function endGiveawayNow(giveawayId) {
  const gw = await db.getGiveaway(giveawayId);
  if (!gw) throw new Error('Giveaway not found');
  if (gw.status === 'ended') {
    throw new Error('Giveaway is already ended. Use Reroll to pick a new winner.');
  }
  return drawWinners(giveawayId, { isReroll: false });
}

async function sendExcelToHost(giveawayId, targetUserId) {
  const gw = await db.getGiveaway(giveawayId);
  if (!gw) throw new Error('Giveaway not found');
  const participants = await db.listParticipants(gw.id);
  const drawLogs = await db.listDrawLogs(gw.id);
  const buffer = await buildParticipantsWorkbook(gw, participants, drawLogs);

  const safeSlug = String(gw.title || gw.id).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32);
  const filename = `giveaway_${safeSlug}_${gw.id}.xlsx`;

  const bot = getBot();
  await bot.api.sendDocument(Number(targetUserId), new InputFile(buffer, filename), {
    caption: `📊 <b>Participants Excel Report</b>\n🎁 ${escapeHtml(gw.title)}\n👥 ${participants.length} participants • Generated ${formatUtc(new Date())}`,
    parse_mode: 'HTML',
  });
  return { filename, count: participants.length };
}

let schedulerRunning = false;
async function processDueGiveaways() {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    const due = await db.listDueGiveaways();
    for (const gw of due) {
      try {
        console.log(`[Scheduler] Ending UTC-expired giveaway ${gw.id} (${gw.title})`);
        if (gw.auto_draw_on_end !== false) {
          await drawWinners(gw.id, { isReroll: false });
        } else {
          await db.updateGiveaway(gw.id, { status: 'ended', ended_at_utc: new Date().toISOString() });
          await refreshChannelPost(gw.id, true);
          await sendHostControlCard(await db.getGiveaway(gw.id));
        }
      } catch (err) {
        console.error(`[Scheduler] Error ending ${gw.id}:`, err.message);
      }
    }
  } finally {
    schedulerRunning = false;
  }
}

module.exports = {
  setBotInstance,
  normalizeChannelInput,
  resolveChannelMetadata,
  checkUserMembership,
  postAndActivateGiveaway,
  sendPreviewToHost,
  refreshChannelPost,
  joinGiveaway,
  verifyBonusChannels,
  drawWinners,
  endGiveawayNow,
  sendExcelToHost,
  sendHostControlCard,
  processDueGiveaways,
};
