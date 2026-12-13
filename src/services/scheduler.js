const cron = require('node-cron');
const db = require('../db/database');
const { syncGmailTransactions } = require('./gmailSync');
const { APP_TIMEZONE } = require('../utils/date');

let syncTask = null;
let reportTask = null;
let syncPattern = null;
let reportPattern = null;
let hooks = {
  onNewTransaction: null,
  onDailyReport: null,
};

function stopAll() {
  if (syncTask) {
    syncTask.destroy();
    syncTask = null;
    syncPattern = null;
  }
  if (reportTask) {
    reportTask.destroy();
    reportTask = null;
    reportPattern = null;
  }
}

function parseTime(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
  if (!m) return { hour: 23, minute: 0 };
  return {
    hour: Math.max(0, Math.min(23, Number(m[1]))),
    minute: Math.max(0, Math.min(59, Number(m[2]))),
  };
}

function configureScheduler(nextHooks = {}) {
  hooks = { ...hooks, ...nextHooks };
  reloadScheduler();
}

function reloadScheduler() {
  stopAll();
  const s = db.getAllSettings();

  if (s.autoSyncEnabled) {
    const mins = Math.max(1, Math.min(60, s.syncIntervalMinutes || 5));
    syncPattern = mins === 60 ? '0 * * * *' : `*/${mins} * * * *`;
    syncTask = cron.schedule(
      syncPattern,
      async () => {
        const current = db.getAllSettings();
        if (!current.autoSyncEnabled || !current.gmailUser || !current.gmailAppPassword) {
          return;
        }
        const res = await syncGmailTransactions({
          source: 'CRON_SYNC',
          notifyInstant: true,
          onNewTransaction: hooks.onNewTransaction,
        });
        if (res.importedCount > 0) {
          console.log(`[CronSync] Imported ${res.importedCount} new VCB transactions.`);
        }
      },
      {
        timezone: APP_TIMEZONE,
        name: 'vcb-cloud-gmail-sync',
        noOverlap: true,
      }
    );
  }

  if (s.dailyReportEnabled) {
    const { hour, minute } = parseTime(s.dailyReportTime || '23:00');
    reportPattern = `${minute} ${hour} * * *`;
    reportTask = cron.schedule(
      reportPattern,
      async () => {
        const current = db.getAllSettings();
        if (!current.dailyReportEnabled) return;
        if (typeof hooks.onDailyReport === 'function') {
          try {
            await hooks.onDailyReport({ isTest: false });
            console.log('[CronReport] Sent daily Telegram report.');
          } catch (err) {
            console.error('[CronReport] Error sending daily report:', err.message);
          }
        }
      },
      {
        timezone: APP_TIMEZONE,
        name: 'vcb-cloud-daily-report',
        noOverlap: true,
      }
    );
  }

  console.log(
    `[Scheduler] Sync: ${syncPattern || 'OFF'} | Daily Report (${APP_TIMEZONE}): ${reportPattern || 'OFF'}`
  );
}

function getSchedulerStatus() {
  return {
    syncActive: Boolean(syncTask),
    syncPattern,
    nextSyncRun: syncTask?.getNextRun()?.toISOString() || null,
    reportActive: Boolean(reportTask),
    reportPattern,
    nextReportRun: reportTask?.getNextRun()?.toISOString() || null,
  };
}

module.exports = {
  configureScheduler,
  reloadScheduler,
  getSchedulerStatus,
};
