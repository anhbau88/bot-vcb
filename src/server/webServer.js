const http = require('node:http');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const config = require('../config');
const db = require('../db/database');
const { syncGmailTransactions } = require('../services/gmailSync');
const { scheduleBackup } = require('../services/gmailBackup');
const { getSchedulerStatus, reloadScheduler } = require('../services/scheduler');
const { resolveDateRange } = require('../utils/date');
const { parseVietcombankEmail } = require('../utils/vcbParser');
const { matchExcludeKeyword } = require('../utils/text');
const { renderDashboardHtml } = require('./dashboardHtml');

const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

// Simple in-memory brute-force protection: max 8 failed attempts per IP per 15 minutes
const failedAttempts = new Map();
const MAX_FAILED = 8;
const LOCK_WINDOW_MS = 15 * 60 * 1000;

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isIpRateLimited(ip) {
  const entry = failedAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    failedAttempts.delete(ip);
    return false;
  }
  return entry.count >= MAX_FAILED;
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    failedAttempts.set(ip, { count: 1, resetAt: now + LOCK_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedAttempts(ip) {
  failedAttempts.delete(ip);
}

function timingSafePasswordEquals(supplied, expected) {
  if (!supplied || !expected) return false;
  const h1 = crypto.createHash('sha256').update(String(supplied)).digest();
  const h2 = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
  });
  res.end(JSON.stringify(payload));
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON');
  }
}

function createWebServer({ onSendInstantAlert, onSendDailyReport }) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      // Block search engines from indexing this private deployment
      if (method === 'GET' && pathname === '/robots.txt') {
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('User-agent: *\nDisallow: /\n');
      }

      // Minimal public healthcheck endpoint ONLY for Render & cron-job.org keep-alive (zero sensitive info)
      if (method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
        return sendJson(res, 200, { status: 'ok' });
      }

      // Main Dark Mode Dashboard HTML (locked by default — data is NEVER embedded in HTML)
      if (method === 'GET' && pathname === '/') {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/html; charset=utf-8',
        });
        return res.end(
          renderDashboardHtml({
            passwordConfigured: Boolean(config.DASHBOARD_PASSWORD),
            botUsername: config.BOT_USERNAME,
          })
        );
      }

      // Secure Webhook for iPhone Shortcuts (SMS Banking) / Android OTT Forwarder
      if (method === 'POST' && pathname === '/api/webhook/vcb') {
        const expectedSecret = config.WEBHOOK_SECRET;
        if (!expectedSecret) {
          return sendJson(res, 403, {
            error: 'Webhook đang bị khóa vì chưa cấu hình WEBHOOK_SECRET hoặc DASHBOARD_PASSWORD.',
          });
        }

        const ip = getClientIp(req);
        if (isIpRateLimited(ip)) {
          return sendJson(res, 429, { error: 'Quá nhiều lần xác thực sai. Thử lại sau 15 phút.' });
        }

        const rawBody = await readRawBody(req);
        let parsedBody = {};
        if (rawBody.trim().startsWith('{')) {
          try {
            parsedBody = JSON.parse(rawBody);
          } catch {
            parsedBody = { text: rawBody };
          }
        } else if (rawBody.trim()) {
          parsedBody = { text: rawBody };
        }

        const authHeader = String(req.headers['authorization'] || '');
        const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : '';
        const suppliedSecret =
          req.headers['x-webhook-secret'] ||
          bearerToken ||
          url.searchParams.get('secret') ||
          parsedBody.secret ||
          '';

        if (!timingSafePasswordEquals(suppliedSecret, expectedSecret)) {
          if (suppliedSecret) recordFailedAttempt(ip);
          return sendJson(res, 401, { error: 'Sai mã bảo mật Webhook.' });
        }
        clearFailedAttempts(ip);

        const smsText = String(
          parsedBody.text || parsedBody.message || parsedBody.content || parsedBody.body || ''
        ).trim();
        const sender = String(parsedBody.sender || parsedBody.from || 'Vietcombank SMS').trim();
        const onlyIncome =
          url.searchParams.get('onlyIncome') === 'true' || Boolean(parsedBody.onlyIncome);

        if (!smsText) {
          return sendJson(res, 400, { success: false, error: 'Thiếu nội dung tin nhắn (text).' });
        }

        const parsedTx = parseVietcombankEmail({
          subject: sender,
          text: smsText,
          date: new Date(),
        });

        if (!parsedTx) {
          return sendJson(res, 200, {
            success: true,
            skipped: true,
            reason: 'Tin nhắn không phải biến động số dư (ví dụ OTP hoặc quảng cáo).',
          });
        }

        if (onlyIncome && parsedTx.type !== 'INCOME') {
          return sendJson(res, 200, {
            success: true,
            skipped: true,
            reason: 'Bỏ qua giao dịch chi vì đang bật onlyIncome=true.',
          });
        }

        const normalizedForHash = smsText.replace(/\s+/g, ' ').trim().toLowerCase();
        const hash = crypto.createHash('sha256').update(normalizedForHash).digest('hex').slice(0, 24);
        const messageId = `sms-${hash}`;

        if (db.hasMessageId(messageId)) {
          return sendJson(res, 200, {
            success: true,
            duplicate: true,
            message: 'Giao dịch SMS này đã được lưu trước đó.',
          });
        }

        const crossDup = db.findCrossSourceDuplicate({
          messageId,
          type: parsedTx.type,
          amount: parsedTx.amount,
          transactionDate: parsedTx.transactionDate,
        });
        if (crossDup) {
          return sendJson(res, 200, {
            success: true,
            duplicate: true,
            message: 'Giao dịch này đã được đồng bộ từ Gmail trước đó.',
          });
        }

        const settings = db.getAllSettings();
        const matchedKw = matchExcludeKeyword(parsedTx.description, settings.excludeKeywords);

        const created = db.insertTransactionIfNew({
          messageId,
          type: parsedTx.type,
          amount: parsedTx.amount,
          balanceAfter: parsedTx.balanceAfter,
          accountNumber: parsedTx.accountNumber,
          description: parsedTx.description,
          rawSubject: sender.slice(0, 120),
          transactionDate: parsedTx.transactionDate,
          isExcluded: Boolean(matchedKw),
          excludedReason: matchedKw ? `Tự động: ${matchedKw}` : null,
          isMock: false,
        });

        if (!created) {
          return sendJson(res, 200, {
            success: true,
            duplicate: true,
            message: 'Giao dịch đã tồn tại.',
          });
        }

        db.addSyncLog({
          source: 'SMS_WEBHOOK',
          status: 'SUCCESS',
          importedCount: 1,
          message: `Nhận giao dịch ${created.type} ${created.amount.toLocaleString('vi-VN')} ₫ từ SMS Webhook.`,
        });
        scheduleBackup('sms-webhook');

        if (settings.instantAlertEnabled && typeof onSendInstantAlert === 'function') {
          await onSendInstantAlert(created).catch((err) => {
            console.error('[Webhook] Instant alert error:', err.message);
          });
        }

        return sendJson(res, 200, {
          success: true,
          imported: true,
          transaction: created,
        });
      }

      // Strictly enforce DASHBOARD_PASSWORD on ALL other /api/* routes (fail-closed!)
      if (pathname.startsWith('/api/')) {
        if (!config.DASHBOARD_PASSWORD) {
          return sendJson(res, 403, {
            error:
              'Trang web đang bị khóa bảo vệ vì chưa cài biến môi trường DASHBOARD_PASSWORD trên server.',
          });
        }

        const ip = getClientIp(req);
        if (isIpRateLimited(ip)) {
          return sendJson(res, 429, {
            error: 'Bạn đã nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút.',
          });
        }

        const supplied = req.headers['x-dashboard-password'] || '';
        if (!timingSafePasswordEquals(supplied, config.DASHBOARD_PASSWORD)) {
          if (supplied) recordFailedAttempt(ip);
          return sendJson(res, 401, { error: 'Mật khẩu không đúng.' });
        }
        clearFailedAttempts(ip);
      }

      if (method === 'GET' && pathname === '/api/dashboard') {
        const preset = url.searchParams.get('preset') || '7d';
        const startDate = url.searchParams.get('startDate');
        const endDate = url.searchParams.get('endDate');
        const chartDays = url.searchParams.get('chartDays') === '30' ? 30 : 7;

        const range = resolveDateRange(preset, startDate, endDate);
        const { transactions, summary } = db.getSummaryForRange(range.startKey, range.endKey);
        const chartData = db.getDailyChartSeries(chartDays);
        const s = db.getAllSettings();

        return sendJson(res, 200, {
          transactions,
          summary,
          chartData,
          range,
          meta: {
            lastSyncAt: s.lastSyncAt,
            lastSyncStatus: s.lastSyncStatus,
            lastSyncMessage: s.lastSyncMessage,
            dailyReportTime: s.dailyReportTime,
            syncIntervalMinutes: s.syncIntervalMinutes,
            autoSyncEnabled: s.autoSyncEnabled,
            dailyReportEnabled: s.dailyReportEnabled,
            instantAlertEnabled: s.instantAlertEnabled,
          },
          cron: getSchedulerStatus(),
        });
      }

      const toggleMatch = pathname.match(/^\/api\/transactions\/(\d+)\/toggle$/);
      if (method === 'POST' && toggleMatch) {
        const id = parseInt(toggleMatch[1], 10);
        const body = await readJsonBody(req);
        const forceVal = typeof body.isExcluded === 'boolean' ? body.isExcluded : null;
        const updated = db.toggleExclude(id, forceVal);
        if (!updated) return sendJson(res, 404, { error: 'Không tìm thấy giao dịch.' });
        scheduleBackup('web-toggle');
        return sendJson(res, 200, { transaction: updated });
      }

      if (method === 'POST' && pathname === '/api/sync') {
        const result = await syncGmailTransactions({
          source: 'MANUAL_SYNC',
          notifyInstant: true,
          onNewTransaction: onSendInstantAlert,
        });
        return sendJson(res, result.success ? 200 : 400, result);
      }

      if (method === 'POST' && pathname === '/api/telegram/test') {
        const result = await onSendDailyReport({ isTest: true });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/seed') {
        const result = db.seedMockTransactions();
        return sendJson(res, 200, {
          success: true,
          ...result,
          message: `Đã tạo ${result.createdCount} giao dịch mẫu (tự động loại trừ ${result.excludedCount} khoản vay/mượn).`,
        });
      }

      if (method === 'DELETE' && pathname === '/api/seed') {
        const deleted = db.clearMockTransactions();
        return sendJson(res, 200, {
          success: true,
          deletedCount: deleted,
          message: `Đã xóa ${deleted} giao dịch mẫu.`,
        });
      }

      if (method === 'GET' && pathname === '/api/settings') {
        const s = db.getAllSettings();
        return sendJson(res, 200, {
          settings: {
            gmailUser: s.gmailUser,
            hasGmailAppPassword: Boolean(s.gmailAppPassword),
            bankSearchKeyword: s.bankSearchKeyword,
            excludeKeywords: s.excludeKeywords,
            dailyReportTime: s.dailyReportTime,
            dailyReportEnabled: s.dailyReportEnabled,
            instantAlertEnabled: s.instantAlertEnabled,
            autoSyncEnabled: s.autoSyncEnabled,
            syncIntervalMinutes: s.syncIntervalMinutes,
          },
          cron: getSchedulerStatus(),
        });
      }

      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        if (typeof body.bankSearchKeyword === 'string' && body.bankSearchKeyword.trim()) {
          db.setSetting('bank_search_keyword', body.bankSearchKeyword.trim());
        }
        if (typeof body.syncIntervalMinutes === 'number') {
          const mins = Math.max(1, Math.min(60, Math.round(body.syncIntervalMinutes)));
          db.setSetting('sync_interval_minutes', String(mins));
        }
        if (
          typeof body.dailyReportTime === 'string' &&
          /^([01]\d|2[0-3]):[0-5]\d$/.test(body.dailyReportTime)
        ) {
          db.setSetting('daily_report_time', body.dailyReportTime);
        }
        if (typeof body.autoSyncEnabled === 'boolean') {
          db.setSetting('auto_sync_enabled', body.autoSyncEnabled ? 'true' : 'false');
        }
        if (typeof body.dailyReportEnabled === 'boolean') {
          db.setSetting('daily_report_enabled', body.dailyReportEnabled ? 'true' : 'false');
        }
        if (typeof body.instantAlertEnabled === 'boolean') {
          db.setSetting('instant_alert_enabled', body.instantAlertEnabled ? 'true' : 'false');
        }
        if (Array.isArray(body.excludeKeywords)) {
          const clean = Array.from(
            new Set(body.excludeKeywords.map((x) => String(x).trim()).filter(Boolean))
          );
          db.setSetting('exclude_keywords', JSON.stringify(clean));
          db.reapplyExcludeKeywords(clean);
        }
        reloadScheduler();
        scheduleBackup('web-settings');
        return sendJson(res, 200, {
          success: true,
          message: 'Đã lưu cài đặt và cập nhật lịch chạy tự động.',
        });
      }

      return sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      console.error('[WebServer] Error:', err);
      return sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  });

  return server;
}

module.exports = { createWebServer };
