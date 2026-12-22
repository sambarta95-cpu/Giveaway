const { Bot, InlineKeyboard } = require('grammy');
const config = require('../config');
const db = require('../db');
const gwService = require('../services/giveaway');
const { escapeHtml, formatUtc } = require('../services/template');

function createBot() {
  if (!config.BOT_TOKEN) {
    console.warn('[Bot] BOT_TOKEN is empty. Bot features are disabled until BOT_TOKEN is set.');
    return null;
  }

  const bot = new Bot(config.BOT_TOKEN);
  gwService.setBotInstance(bot);

  // Track channels/groups where @mygwagentbot is added or removed as admin
  bot.on('my_chat_member', async (ctx) => {
    try {
      const update = ctx.myChatMember;
      const chat = update.chat;
      const actor = update.from;
      if (!chat || !actor || chat.type === 'private') return;

      const newStatus = update.new_chat_member?.status;
      const isAdmin = ['administrator', 'creator'].includes(newStatus);

      if (isAdmin) {
        await db.upsertHostChannel({
          owner_id: actor.id,
          chat_id: chat.id,
          title: chat.title || chat.username || String(chat.id),
          username: chat.username || '',
          chat_type: chat.type,
          invite_link: chat.username ? `https://t.me/${chat.username}` : '',
          bot_is_admin: true,
        });
        try {
          await bot.api.sendMessage(
            actor.id,
            `✅ Connected <b>${escapeHtml(chat.title || String(chat.id))}</b> to @${config.BOT_USERNAME}!\nYou can now select this channel directly inside the Giveaway Mini App.`,
            {
              parse_mode: 'HTML',
              reply_markup: new InlineKeyboard().url(
                '🚀 Open Giveaway Mini App',
                config.miniAppDeepLink()
              ),
            }
          );
        } catch {
          // Host may not have started bot DM yet
        }
      } else if (['left', 'kicked', 'member'].includes(newStatus)) {
        await db.removeHostChannel(actor.id, chat.id);
      }
    } catch (err) {
      console.error('[Bot] my_chat_member error:', err.message);
    }
  });

  // /start command
  bot.command('start', async (ctx) => {
    const startArg = (ctx.match || '').trim();
    const kb = new InlineKeyboard()
      .url('🎁 Open Giveaway Studio (Mini App)', config.miniAppDeepLink(startArg))
      .row()
      .text('📋 My Giveaways', 'cmd:mygiveaways')
      .text('📣 My Channels', 'cmd:channels');

    const welcome = [
      `🎉 <b>Welcome to @${escapeHtml(config.BOT_USERNAME)} Giveaway Bot!</b>`,
      ``,
      `Host fair, interactive Telegram giveaways with:`,
      `• 🎨 Custom templates, picture uploads & built-in themes`,
      `• 🔒 Multi-channel join requirements + bonus entry channels`,
      `• 🎰 Live weighted <b>Roulette Wheel</b> synced for all participants`,
      `• 📊 Instant <b>Excel (.xlsx)</b> participant & audit exports`,
      `• 🔄 One-click winner <b>Reroll</b> & anytime <b>UTC</b> end controls`,
      ``,
      `<i>Tip: Add @${escapeHtml(config.BOT_USERNAME)} as an Admin to your channel(s) so it can post giveaways & verify subscribers automatically.</i>`,
    ].join('\n');

    await ctx.reply(welcome, { parse_mode: 'HTML', reply_markup: kb });
  });

  // /utc command
  bot.command('utc', async (ctx) => {
    await ctx.reply(`🕒 Current UTC Time: <code>${formatUtc(new Date())}</code>`, { parse_mode: 'HTML' });
  });

  // /channels command
  bot.command('channels', async (ctx) => {
    await replyChannelsList(ctx, ctx.from.id);
  });

  // /mygiveaways command
  bot.command('mygiveaways', async (ctx) => {
    await replyMyGiveaways(ctx, ctx.from.id);
  });

  // /export <giveaway_id>
  bot.command('export', async (ctx) => {
    const gwId = (ctx.match || '').trim();
    if (!gwId) {
      return ctx.reply('Usage: <code>/export gw_xxxxxxxxxx</code>', { parse_mode: 'HTML' });
    }
    const gw = await db.getGiveaway(gwId);
    if (!gw) return ctx.reply('❌ Giveaway not found.');
    if (String(gw.host_id) !== String(ctx.from.id) && !config.ADMIN_IDS.includes(String(ctx.from.id))) {
      return ctx.reply('⛔ Only the giveaway host can export the participants Excel sheet.');
    }
    await ctx.reply('⏳ Generating Excel report...');
    await gwService.sendExcelToHost(gw.id, ctx.from.id);
  });

  // /end <giveaway_id>
  bot.command('end', async (ctx) => {
    const gwId = (ctx.match || '').trim();
    if (!gwId) {
      return ctx.reply('Usage: <code>/end gw_xxxxxxxxxx</code>', { parse_mode: 'HTML' });
    }
    const gw = await db.getGiveaway(gwId);
    if (!gw) return ctx.reply('❌ Giveaway not found.');
    if (String(gw.host_id) !== String(ctx.from.id) && !config.ADMIN_IDS.includes(String(ctx.from.id))) {
      return ctx.reply('⛔ Only the giveaway host can end this giveaway.');
    }
    try {
      await gwService.endGiveawayNow(gw.id);
      await ctx.reply(`✅ Giveaway <b>${escapeHtml(gw.title)}</b> has been ended and winner(s) drawn!`, { parse_mode: 'HTML' });
    } catch (err) {
      await ctx.reply(`❌ ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  });

  // /reroll <giveaway_id>
  bot.command('reroll', async (ctx) => {
    const gwId = (ctx.match || '').trim();
    if (!gwId) {
      return ctx.reply('Usage: <code>/reroll gw_xxxxxxxxxx</code>', { parse_mode: 'HTML' });
    }
    const gw = await db.getGiveaway(gwId);
    if (!gw) return ctx.reply('❌ Giveaway not found.');
    if (String(gw.host_id) !== String(ctx.from.id) && !config.ADMIN_IDS.includes(String(ctx.from.id))) {
      return ctx.reply('⛔ Only the giveaway host can reroll this giveaway.');
    }
    try {
      await gwService.drawWinners(gw.id, { isReroll: true, excludePrevious: true });
      await ctx.reply(`🔄 Reroll completed for <b>${escapeHtml(gw.title)}</b>!`, { parse_mode: 'HTML' });
    } catch (err) {
      await ctx.reply(`❌ ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  });

  // Callback queries
  bot.on('callback_query:data', async (ctx) => {
    const data = ctx.callbackQuery.data || '';
    const user = ctx.from;

    try {
      if (data === 'cmd:mygiveaways') {
        await ctx.answerCallbackQuery();
        return replyMyGiveaways(ctx, user.id);
      }
      if (data === 'cmd:channels') {
        await ctx.answerCallbackQuery();
        return replyChannelsList(ctx, user.id);
      }

      // Participant clicking "Participate" directly on a channel giveaway post
      if (data.startsWith('join:')) {
        const gwId = data.slice(5);
        try {
          const res = await gwService.joinGiveaway(gwId, {
            id: String(user.id),
            username: user.username || '',
            first_name: user.first_name || 'User',
            last_name: user.last_name || '',
          });

          if (!res.ok && res.code === 'CHANNELS_REQUIRED') {
            const names = res.missing_channels
              .map((c) => (c.username ? `@${c.username}` : c.title || c.chat_id))
              .join(', ');
            return ctx.answerCallbackQuery({
              text: `🔒 Join required channel(s) first: ${names}`,
              show_alert: true,
            });
          }

          const msg = res.is_new
            ? `🎉 You're entered! Total entries: ${res.participant.total_entries}. Open "Bonus & Status" to boost your odds & view the Roulette Wheel!`
            : `✅ Already entered! Your entries: ${res.participant.total_entries}. Open "Bonus & Status" to claim bonus channels!`;
          return ctx.answerCallbackQuery({ text: msg, show_alert: true });
        } catch (err) {
          return ctx.answerCallbackQuery({
            text: `❌ ${err.message || 'Could not join giveaway'}`,
            show_alert: true,
          });
        }
      }

      // Host control callbacks
      if (data.startsWith('host_end:')) {
        const gwId = data.slice(9);
        const gw = await db.getGiveaway(gwId);
        if (!gw) return ctx.answerCallbackQuery({ text: 'Giveaway not found', show_alert: true });
        if (String(gw.host_id) !== String(user.id) && !config.ADMIN_IDS.includes(String(user.id))) {
          return ctx.answerCallbackQuery({ text: 'Host only action', show_alert: true });
        }
        await ctx.answerCallbackQuery({ text: 'Ending giveaway & picking winner...' });
        await gwService.endGiveawayNow(gwId);
        return;
      }

      if (data.startsWith('host_reroll:')) {
        const gwId = data.slice(12);
        const gw = await db.getGiveaway(gwId);
        if (!gw) return ctx.answerCallbackQuery({ text: 'Giveaway not found', show_alert: true });
        if (String(gw.host_id) !== String(user.id) && !config.ADMIN_IDS.includes(String(user.id))) {
          return ctx.answerCallbackQuery({ text: 'Host only action', show_alert: true });
        }
        await ctx.answerCallbackQuery({ text: 'Rerolling winner(s)...' });
        await gwService.drawWinners(gwId, { isReroll: true, excludePrevious: true });
        return;
      }

      if (data.startsWith('host_excel:')) {
        const gwId = data.slice(11);
        const gw = await db.getGiveaway(gwId);
        if (!gw) return ctx.answerCallbackQuery({ text: 'Giveaway not found', show_alert: true });
        if (String(gw.host_id) !== String(user.id) && !config.ADMIN_IDS.includes(String(user.id))) {
          return ctx.answerCallbackQuery({ text: 'Host only action', show_alert: true });
        }
        await ctx.answerCallbackQuery({ text: 'Generating Excel file...' });
        await gwService.sendExcelToHost(gwId, user.id);
        return;
      }

      if (data.startsWith('host_refresh:')) {
        const gwId = data.slice(13);
        const gw = await db.getGiveaway(gwId);
        if (!gw) return ctx.answerCallbackQuery({ text: 'Giveaway not found', show_alert: true });
        await ctx.answerCallbackQuery({ text: 'Refreshing stats...' });
        await gwService.sendHostControlCard(gw);
        return;
      }

      await ctx.answerCallbackQuery();
    } catch (err) {
      console.error('[Bot] callback_query error:', err.message);
      try {
        await ctx.answerCallbackQuery({ text: `Error: ${err.message.slice(0, 140)}`, show_alert: true });
      } catch {}
    }
  });

  bot.catch((err) => {
    console.error('[Bot] Unhandled grammY error:', err.error || err.message);
  });

  return bot;
}

async function replyChannelsList(ctx, userId) {
  const channels = await db.listHostChannels(userId);
  if (channels.length === 0) {
    return ctx.reply(
      `📣 <b>No channels connected yet.</b>\n\nAdd @${escapeHtml(config.BOT_USERNAME)} as an <b>Administrator</b> (with Post Messages permission) to your channel or group — it will appear here and in the Mini App automatically!`,
      { parse_mode: 'HTML' }
    );
  }
  const lines = channels.map(
    (c, i) => `${i + 1}. <b>${escapeHtml(c.title)}</b> (${c.username ? '@' + escapeHtml(c.username) : '<code>' + escapeHtml(c.chat_id) + '</code>'})`
  );
  return ctx.reply(`📣 <b>Connected Channels:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}

async function replyMyGiveaways(ctx, userId) {
  const list = await db.listGiveawaysByHost(userId);
  if (list.length === 0) {
    return ctx.reply(
      `📋 You haven't created any giveaways yet! Launch the Mini App to create one in seconds.`,
      {
        reply_markup: new InlineKeyboard().url('🎁 Create Giveaway', config.miniAppDeepLink()),
      }
    );
  }
  const top = list.slice(0, 8);
  const lines = top.map(
    (g, i) =>
      `${i + 1}. <b>${escapeHtml(g.title)}</b> [${g.status.toUpperCase()}]\n   🆔 <code>${g.id}</code> • 👥 ${g.participants_count} users • 🎟 ${g.entries_count} entries`
  );
  const kb = new InlineKeyboard().url('📱 Manage All in Mini App', config.miniAppDeepLink());
  return ctx.reply(
    `📋 <b>Your Recent Giveaways:</b>\n\n${lines.join('\n\n')}\n\n<i>Commands: /export &lt;id&gt; • /end &lt;id&gt; • /reroll &lt;id&gt;</i>`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
}

module.exports = { createBot };
