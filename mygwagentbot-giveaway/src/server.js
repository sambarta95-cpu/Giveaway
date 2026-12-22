const path = require('path');
const express = require('express');
const cors = require('cors');
const { webhookCallback } = require('grammy');

const config = require('./config');
const db = require('./db');
const { createBot } = require('./bot');
const apiRouter = require('./routes/api');
const gwService = require('./services/giveaway');

async function start() {
  await db.initDb();

  const app = express();
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '6mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Healthcheck for Railway
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'mygwagentbot-giveaway',
      bot_mode: config.BOT_MODE,
      now_utc: new Date().toISOString(),
    });
  });

  // Initialize Telegram Bot
  const bot = createBot();
  const webhookPath = `/webhook/${config.WEBHOOK_SECRET}`;

  if (bot && config.BOT_MODE === 'webhook') {
    app.post(webhookPath, webhookCallback(bot, 'express'));
  }

  // Mini App API routes
  app.use('/api', apiRouter);

  // Serve Mini App static assets
  const publicDir = path.join(process.cwd(), 'public');
  app.use(express.static(publicDir));

  // Support both "/" and "/giveaway" (matching t.me/mygwagentbot/giveaway)
  app.get(['/', '/giveaway', '/giveaway/*'], (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // Global error handler
  app.use((err, _req, res, _next) => {
    console.error('[HTTP Error]', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
  });

  const server = app.listen(config.PORT, '0.0.0.0', async () => {
    console.log(`[Server] Listening on port ${config.PORT} (UTC: ${new Date().toISOString()})`);
    console.log(`[Server] Mini App URL: ${config.PUBLIC_URL || 'http://localhost:' + config.PORT}/giveaway`);

    if (bot) {
      try {
        await bot.api.setMyCommands([
          { command: 'start', description: 'Launch Giveaway Studio Mini App' },
          { command: 'mygiveaways', description: 'View & manage your giveaways' },
          { command: 'channels', description: 'List connected channels' },
          { command: 'export', description: 'Export participants Excel (/export <id>)' },
          { command: 'end', description: 'End a giveaway immediately (/end <id>)' },
          { command: 'reroll', description: 'Reroll giveaway winner (/reroll <id>)' },
          { command: 'utc', description: 'Show current UTC time' },
        ]);

        if (config.BOT_MODE === 'webhook' && config.PUBLIC_URL.startsWith('https://')) {
          const fullWebhookUrl = `${config.PUBLIC_URL}${webhookPath}`;
          await bot.api.setWebhook(fullWebhookUrl, {
            allowed_updates: ['message', 'callback_query', 'my_chat_member'],
          });
          console.log(`[Bot] Webhook registered at ${fullWebhookUrl}`);
        } else {
          await bot.api.deleteWebhook({ drop_pending_updates: false });
          bot.start({
            allowed_updates: ['message', 'callback_query', 'my_chat_member'],
            onStart: (info) => console.log(`[Bot] Polling started as @${info.username}`),
          });
        }
      } catch (err) {
        console.error('[Bot] Startup setup failed:', err.message);
      }
    }
  });

  // UTC Auto-End Scheduler (runs every 10 seconds)
  const scheduler = setInterval(() => {
    gwService.processDueGiveaways().catch((err) => {
      console.error('[Scheduler] Fatal tick error:', err.message);
    });
  }, 10000);

  async function shutdown(signal) {
    console.log(`[Server] Received ${signal}, shutting down cleanly...`);
    clearInterval(scheduler);
    if (bot && config.BOT_MODE === 'polling') {
      try {
        await bot.stop();
      } catch {}
    }
    server.close(async () => {
      await db.closeDb();
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('[Fatal] Failed to boot server:', err);
  process.exit(1);
});
