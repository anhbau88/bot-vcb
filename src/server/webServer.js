const http = require('node:http');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const config = require('../config');
const db = require('../db/database');
const { syncGmailTransactions } = require('../services/gmailSync');
const { getSchedulerStatus, reloadScheduler } = require('../services/scheduler');
const { resolveDateRange } = require('../utils/date');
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

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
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

      // Strictly enforce DASHBOARD_PASSWORD on ALL /api/* routes (fail-closed!)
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
