const http = require('node:http');
const { URL } = require('node:url');
const config = require('../config');
const db = require('../db/database');
const { syncGmailTransactions } = require('../services/gmailSync');
const { getSchedulerStatus, reloadScheduler } = require('../services/scheduler');
const { resolveDateRange } = require('../utils/date');
const { renderDashboardHtml } = require('./dashboardHtml');

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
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

function isAuthorized(req) {
  if (!config.DASHBOARD_PASSWORD) return true;
  const supplied = req.headers['x-dashboard-password'] || '';
  return String(supplied) === config.DASHBOARD_PASSWORD;
}

function createWebServer({ onSendInstantAlert, onSendDailyReport }) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      // Public Healthcheck endpoint for Render & UptimeRobot / cron-job.org
      if (method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
        const s = db.getAllSettings();
        return sendJson(res, 200, {
          status: 'ok',
          service: 'vcb-cashflow-tele-bot',
          uptimeSeconds: Math.round(process.uptime()),
          totalTransactions: db.getTotalTransactionCount(),
          lastSyncAt: s.lastSyncAt,
          lastSyncStatus: s.lastSyncStatus,
          cron: getSchedulerStatus(),
        });
      }

      // Main Dark Mode Dashboard HTML
      if (method === 'GET' && pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(
          renderDashboardHtml({
            requiresAuth: Boolean(config.DASHBOARD_PASSWORD),
            botUsername: config.BOT_USERNAME,
          })
        );
      }

      // Protect all /api/* routes if DASHBOARD_PASSWORD is set
      if (pathname.startsWith('/api/') && !isAuthorized(req)) {
        return sendJson(res, 401, { error: 'Chưa xác thực mật khẩu Dashboard.' });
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
        const forceVal =
          typeof body.isExcluded === 'boolean' ? body.isExcluded : null;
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
        if (typeof body.dailyReportTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.dailyReportTime)) {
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
