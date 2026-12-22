const crypto = require('crypto');
const config = require('../config');

function validateInitData(initDataRaw, maxAgeSeconds = 86400) {
  if (!initDataRaw || typeof initDataRaw !== 'string') {
    return { ok: false, error: 'Missing Telegram initData' };
  }
  if (!config.BOT_TOKEN) {
    return { ok: false, error: 'Server BOT_TOKEN is not configured' };
  }

  const params = new URLSearchParams(initDataRaw);
  const hash = params.get('hash');
  if (!hash) {
    return { ok: false, error: 'Missing hash in initData' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || Math.abs(nowSec - authDate) > maxAgeSeconds) {
    return { ok: false, error: 'Telegram session expired. Please reopen the Mini App.' };
  }

  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash') continue;
    pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(config.BOT_TOKEN)
    .digest();

  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  if (hashBuf.length !== computedBuf.length || !crypto.timingSafeEqual(hashBuf, computedBuf)) {
    return { ok: false, error: 'Invalid Telegram initData signature' };
  }

  let user = null;
  const userStr = params.get('user');
  if (userStr) {
    try {
      user = JSON.parse(userStr);
    } catch {
      return { ok: false, error: 'Malformed user JSON in initData' };
    }
  }
  if (!user || !user.id) {
    return { ok: false, error: 'Missing Telegram user in initData' };
  }

  return {
    ok: true,
    user: {
      id: String(user.id),
      username: user.username || '',
      first_name: user.first_name || 'User',
      last_name: user.last_name || '',
      photo_url: user.photo_url || '',
    },
    start_param: params.get('start_param') || '',
    auth_date: authDate,
  };
}

function requireTelegramAuth(req, res, next) {
  const initData = req.headers['x-telegram-init-data'] || req.query.initData || '';

  if (initData) {
    const result = validateInitData(initData);
    if (!result.ok) {
      return res.status(401).json({ error: result.error });
    }
    req.tgUser = result.user;
    req.tgStartParam = result.start_param;
    return next();
  }

  // Optional local browser dev mode (explicitly disabled in production)
  if (config.ALLOW_DEV_AUTH) {
    const devId = String(req.headers['x-dev-user-id'] || '999000111');
    req.tgUser = {
      id: devId,
      username: 'dev_host',
      first_name: 'Dev',
      last_name: 'Host',
      photo_url: '',
    };
    req.tgStartParam = '';
    return next();
  }

  return res.status(401).json({
    error: 'Please open this Mini App inside Telegram (@mygwagentbot).',
  });
}

function optionalTelegramAuth(req, res, next) {
  const initData = req.headers['x-telegram-init-data'] || req.query.initData || '';
  if (initData) {
    const result = validateInitData(initData);
    if (result.ok) {
      req.tgUser = result.user;
      req.tgStartParam = result.start_param;
    }
  } else if (config.ALLOW_DEV_AUTH) {
    req.tgUser = {
      id: String(req.headers['x-dev-user-id'] || '999000111'),
      username: 'dev_host',
      first_name: 'Dev',
      last_name: 'Host',
      photo_url: '',
    };
  }
  next();
}

module.exports = {
  validateInitData,
  requireTelegramAuth,
  optionalTelegramAuth,
};
