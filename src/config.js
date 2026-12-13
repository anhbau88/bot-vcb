require('dotenv').config();

function parseBool(val, fallback) {
  if (val === undefined || val === '') return fallback;
  return String(val).toLowerCase() === 'true' || String(val) === '1';
}

function parseIntClamped(val, fallback, min, max) {
  const n = parseInt(val || '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

module.exports = {
  BOT_TOKEN: (process.env.BOT_TOKEN || '').trim(),
  BOT_USERNAME: (process.env.BOT_USERNAME || 'vcb_cashflow_bot').trim(),
  ADMIN_ID: process.env.ADMIN_ID ? parseInt(process.env.ADMIN_ID, 10) : 0,

  GMAIL_USER: (process.env.GMAIL_USER || '').trim(),
  GMAIL_APP_PASSWORD: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim(),
  GMAIL_IMAP_HOST: (process.env.GMAIL_IMAP_HOST || 'imap.gmail.com').trim(),
  GMAIL_IMAP_PORT: parseIntClamped(process.env.GMAIL_IMAP_PORT, 993, 1, 65535),
  BANK_SEARCH_KEYWORD: (process.env.BANK_SEARCH_KEYWORD || 'Vietcombank').trim(),

  DEFAULT_EXCLUDE_KEYWORDS: (
    process.env.DEFAULT_EXCLUDE_KEYWORDS || 'cho vay,muon tien,tra no,noi bo'
  ).trim(),
  DAILY_REPORT_TIME: /^\d{2}:\d{2}$/.test(process.env.DAILY_REPORT_TIME || '')
    ? process.env.DAILY_REPORT_TIME.trim()
    : '23:00',
  DAILY_REPORT_ENABLED: parseBool(process.env.DAILY_REPORT_ENABLED, true),
  INSTANT_TELEGRAM_ALERT: parseBool(process.env.INSTANT_TELEGRAM_ALERT, true),
  AUTO_SYNC_ENABLED: parseBool(process.env.AUTO_SYNC_ENABLED, true),
  SYNC_INTERVAL_MINUTES: parseIntClamped(process.env.SYNC_INTERVAL_MINUTES, 5, 1, 60),

  PORT: parseIntClamped(process.env.PORT, 3000, 1, 65535),
  RENDER_EXTERNAL_URL: (
    process.env.RENDER_EXTERNAL_URL ||
    process.env.APP_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, ''),
  DASHBOARD_PASSWORD: (process.env.DASHBOARD_PASSWORD || '').trim(),
  WEBHOOK_SECRET: (
    process.env.WEBHOOK_SECRET ||
    process.env.DASHBOARD_PASSWORD ||
    ''
  ).trim(),
  DISABLE_POLLING: parseBool(process.env.DISABLE_POLLING, false),
};
