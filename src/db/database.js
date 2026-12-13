const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const config = require('../config');
const {
  addDaysToDateKey,
  enumerateDateKeys,
  formatVnDateShort,
  makeVnDate,
  toVnDateKey,
} = require('../utils/date');
const { matchExcludeKeyword, parseKeywordsList } = require('../utils/text');

const dbPath = path.resolve(__dirname, '../../cashflow.db');
const db = new DatabaseSync(dbPath);

function initDb() {
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      balance_after INTEGER,
      account_number TEXT,
      description TEXT NOT NULL,
      raw_subject TEXT,
      transaction_date TEXT NOT NULL,
      date_key TEXT NOT NULL,
      is_excluded INTEGER NOT NULL DEFAULT 0,
      excluded_reason TEXT,
      is_mock INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tx_date_key ON transactions(date_key);
    CREATE INDEX IF NOT EXISTS idx_tx_date_iso ON transactions(transaction_date);
    CREATE INDEX IF NOT EXISTS idx_tx_excluded ON transactions(is_excluded);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      imported_count INTEGER DEFAULT 0,
      skipped_count INTEGER DEFAULT 0,
      failed_count INTEGER DEFAULT 0,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exclude_overrides (
      message_id TEXT PRIMARY KEY,
      is_excluded INTEGER NOT NULL,
      excluded_reason TEXT,
      updated_at TEXT NOT NULL
    );
  `);

  // Initialize default settings from environment variables if not present
  const defaults = {
    gmail_user: config.GMAIL_USER,
    gmail_app_password: config.GMAIL_APP_PASSWORD,
    gmail_imap_host: config.GMAIL_IMAP_HOST,
    gmail_imap_port: String(config.GMAIL_IMAP_PORT),
    bank_search_keyword: config.BANK_SEARCH_KEYWORD,
    exclude_keywords: JSON.stringify(parseKeywordsList(config.DEFAULT_EXCLUDE_KEYWORDS)),
    daily_report_time: config.DAILY_REPORT_TIME,
    daily_report_enabled: config.DAILY_REPORT_ENABLED ? 'true' : 'false',
    instant_alert_enabled: config.INSTANT_TELEGRAM_ALERT ? 'true' : 'false',
    auto_sync_enabled: config.AUTO_SYNC_ENABLED ? 'true' : 'false',
    sync_interval_minutes: String(config.SYNC_INTERVAL_MINUTES),
    last_sync_at: '',
    last_sync_status: '',
    last_sync_message: '',
    last_report_at: '',
  };

  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  const updateIfEmptyStmt = db.prepare(
    "UPDATE settings SET value = ? WHERE key = ? AND value = ''"
  );

  for (const [key, val] of Object.entries(defaults)) {
    insertStmt.run(key, val);
    // If an env var is newly added on Render, populate empty DB setting automatically
    if (val !== '') {
      updateIfEmptyStmt.run(val, key);
    }
  }
}

initDb();

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value ?? ''));
}

function getAllSettings() {
  return {
    gmailUser: getSetting('gmail_user', config.GMAIL_USER),
    gmailAppPassword: getSetting('gmail_app_password', config.GMAIL_APP_PASSWORD),
    gmailImapHost: getSetting('gmail_imap_host', config.GMAIL_IMAP_HOST) || 'imap.gmail.com',
    gmailImapPort: parseInt(getSetting('gmail_imap_port', '993'), 10) || 993,
    bankSearchKeyword: getSetting('bank_search_keyword', 'Vietcombank') || 'Vietcombank',
    excludeKeywords: parseKeywordsList(getSetting('exclude_keywords')),
    dailyReportTime: getSetting('daily_report_time', '23:00') || '23:00',
    dailyReportEnabled: getSetting('daily_report_enabled', 'true') === 'true',
    instantAlertEnabled: getSetting('instant_alert_enabled', 'true') === 'true',
    autoSyncEnabled: getSetting('auto_sync_enabled', 'true') === 'true',
    syncIntervalMinutes: Math.max(
      1,
      Math.min(60, parseInt(getSetting('sync_interval_minutes', '5'), 10) || 5)
    ),
    lastSyncAt: getSetting('last_sync_at', '') || null,
    lastSyncStatus: getSetting('last_sync_status', '') || null,
    lastSyncMessage: getSetting('last_sync_message', '') || null,
    lastReportAt: getSetting('last_report_at', '') || null,
  };
}

function mapTx(row) {
  if (!row) return null;
  return {
    id: row.id,
    messageId: row.message_id,
    type: row.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
    amount: Number(row.amount),
    balanceAfter: row.balance_after !== null ? Number(row.balance_after) : null,
    accountNumber: row.account_number || null,
    description: row.description,
    rawSubject: row.raw_subject || null,
    transactionDate: row.transaction_date,
    dateKey: row.date_key,
    isExcluded: Boolean(row.is_excluded),
    excludedReason: row.excluded_reason || null,
    isMock: Boolean(row.is_mock),
    createdAt: row.created_at,
  };
}

function hasMessageId(messageId) {
  const row = db
    .prepare('SELECT 1 AS ok FROM transactions WHERE message_id = ?')
    .get(messageId);
  return Boolean(row);
}

/**
 * Prevents double-counting when the same transaction arrives from both SMS Webhook ("sms-...")
 * and Gmail IMAP email ("<...>") within +/- 3 minutes with identical type and VND amount.
 */
function findCrossSourceDuplicate({ messageId, type, amount, transactionDate }) {
  const isSms = String(messageId || '').startsWith('sms-');
  const isManual = String(messageId || '').startsWith('manual-');
  if (isManual) return null;

  const targetMs =
    transactionDate instanceof Date
      ? transactionDate.getTime()
      : new Date(transactionDate).getTime();
  if (!Number.isFinite(targetMs)) return null;

  const minIso = new Date(targetMs - 3 * 60 * 1000).toISOString();
  const maxIso = new Date(targetMs + 3 * 60 * 1000).toISOString();

  const rows = db
    .prepare(
      `SELECT * FROM transactions
       WHERE type = ? AND amount = ? AND is_mock = 0
         AND transaction_date >= ? AND transaction_date <= ?`
    )
    .all(type, Math.round(amount), minIso, maxIso);

  for (const row of rows) {
    const rowIsSms = String(row.message_id || '').startsWith('sms-');
    // Only deduplicate across different sources (SMS vs Gmail email)
    if (rowIsSms !== isSms) {
      return mapTx(row);
    }
  }
  return null;
}

function getExistingMessageIds(ids) {
  if (!ids || ids.length === 0) return new Set();
  const existing = new Set();
  const stmt = db.prepare('SELECT message_id FROM transactions WHERE message_id = ?');
  for (const id of ids) {
    if (stmt.get(id)) existing.add(id);
  }
  return existing;
}

function insertTransactionIfNew(tx) {
  if (hasMessageId(tx.messageId)) return null;
  const isoDate =
    tx.transactionDate instanceof Date
      ? tx.transactionDate.toISOString()
      : new Date(tx.transactionDate).toISOString();
  const dateKey = toVnDateKey(isoDate);
  const nowIso = new Date().toISOString();

  const result = db
    .prepare(
      `INSERT OR IGNORE INTO transactions (
        message_id, type, amount, balance_after, account_number,
        description, raw_subject, transaction_date, date_key,
        is_excluded, excluded_reason, is_mock, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      tx.messageId,
      tx.type,
      Math.round(tx.amount),
      tx.balanceAfter !== null && tx.balanceAfter !== undefined
        ? Math.round(tx.balanceAfter)
        : null,
      tx.accountNumber || null,
      tx.description,
      tx.rawSubject || null,
      isoDate,
      dateKey,
      tx.isExcluded ? 1 : 0,
      tx.excludedReason || null,
      tx.isMock ? 1 : 0,
      nowIso
    );

  if (result.changes === 0) return null;
  const created = db
    .prepare('SELECT * FROM transactions WHERE id = ?')
    .get(Number(result.lastInsertRowid));
  return mapTx(created);
}

function getTransactionById(id) {
  const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(id));
  return mapTx(row);
}

function getTransactionsByDateRange(startKey, endKey) {
  const rows = db
    .prepare(
      'SELECT * FROM transactions WHERE date_key >= ? AND date_key <= ? ORDER BY transaction_date DESC, id DESC'
    )
    .all(startKey, endKey);
  return rows.map(mapTx);
}

function getRecentTransactions(limit = 10) {
  const rows = db
    .prepare('SELECT * FROM transactions ORDER BY transaction_date DESC, id DESC LIMIT ?')
    .all(limit);
  return rows.map(mapTx);
}

function computeSummary(transactions) {
  let totalIncome = 0;
  let totalExpense = 0;
  let totalExcluded = 0;
  let incomeCount = 0;
  let expenseCount = 0;
  let excludedCount = 0;

  for (const tx of transactions) {
    if (tx.isExcluded) {
      totalExcluded += tx.amount;
      excludedCount += 1;
      continue;
    }
    if (tx.type === 'INCOME') {
      totalIncome += tx.amount;
      incomeCount += 1;
    } else {
      totalExpense += tx.amount;
      expenseCount += 1;
    }
  }

  return {
    netCashflow: totalIncome - totalExpense,
    totalIncome,
    totalExpense,
    totalExcluded,
    incomeCount,
    expenseCount,
    excludedCount,
    totalCount: transactions.length,
  };
}

function getSummaryForRange(startKey, endKey) {
  const transactions = getTransactionsByDateRange(startKey, endKey);
  return {
    transactions,
    summary: computeSummary(transactions),
  };
}

function getDailyChartSeries(days = 7, now = new Date()) {
  const endKey = toVnDateKey(now);
  const startKey = addDaysToDateKey(endKey, -(days - 1));
  const txs = getTransactionsByDateRange(startKey, endKey);
  const keys = enumerateDateKeys(startKey, endKey);

  const map = new Map();
  for (const k of keys) {
    map.set(k, {
      dateKey: k,
      label: formatVnDateShort(k),
      income: 0,
      expense: 0,
      net: 0,
      excluded: 0,
    });
  }

  for (const tx of txs) {
    const b = map.get(tx.dateKey);
    if (!b) continue;
    if (tx.isExcluded) {
      b.excluded += tx.amount;
    } else if (tx.type === 'INCOME') {
      b.income += tx.amount;
    } else {
      b.expense += tx.amount;
    }
  }

  return keys.map((k) => {
    const b = map.get(k);
    b.net = b.income - b.expense;
    return b;
  });
}

function getExcludeOverride(messageId) {
  const row = db
    .prepare('SELECT is_excluded, excluded_reason FROM exclude_overrides WHERE message_id = ?')
    .get(messageId);
  if (!row) return null;
  return {
    isExcluded: Boolean(row.is_excluded),
    excludedReason: row.excluded_reason || null,
  };
}

function setExcludeOverride(messageId, isExcluded, excludedReason) {
  db.prepare(
    `INSERT INTO exclude_overrides (message_id, is_excluded, excluded_reason, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(message_id) DO UPDATE SET
       is_excluded = excluded.is_excluded,
       excluded_reason = excluded.excluded_reason,
       updated_at = excluded.updated_at`
  ).run(messageId, isExcluded ? 1 : 0, excludedReason || null, new Date().toISOString());
}

function toggleExclude(id, forceValue = null) {
  const tx = getTransactionById(id);
  if (!tx) return null;
  const nextExcluded = forceValue === null ? !tx.isExcluded : Boolean(forceValue);
  const nextReason = nextExcluded ? tx.excludedReason || 'Loại trừ thủ công' : null;
  db.prepare('UPDATE transactions SET is_excluded = ?, excluded_reason = ? WHERE id = ?').run(
    nextExcluded ? 1 : 0,
    nextReason,
    tx.id
  );
  if (!tx.isMock && tx.messageId) {
    setExcludeOverride(tx.messageId, nextExcluded, nextReason);
  }
  return getTransactionById(tx.id);
}

function deleteTransactionById(id) {
  const tx = getTransactionById(id);
  if (!tx) return null;
  db.prepare('DELETE FROM transactions WHERE id = ?').run(tx.id);
  if (tx.messageId) {
    db.prepare('DELETE FROM exclude_overrides WHERE message_id = ?').run(tx.messageId);
  }
  return tx;
}

function exportBackupSnapshot() {
  const manualRows = db
    .prepare(
      `SELECT * FROM transactions
       WHERE is_mock = 0 AND (message_id LIKE 'manual-%' OR message_id LIKE 'sms-%')
       ORDER BY transaction_date ASC`
    )
    .all()
    .map(mapTx);

  const overrideRows = db
    .prepare('SELECT message_id, is_excluded, excluded_reason FROM exclude_overrides')
    .all();
  const excludeOverrides = {};
  for (const row of overrideRows) {
    excludeOverrides[row.message_id] = {
      isExcluded: Boolean(row.is_excluded),
      excludedReason: row.excluded_reason || null,
    };
  }

  const s = getAllSettings();
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    manualTransactions: manualRows.map((tx) => ({
      messageId: tx.messageId,
      type: tx.type,
      amount: tx.amount,
      balanceAfter: tx.balanceAfter,
      accountNumber: tx.accountNumber,
      description: tx.description,
      rawSubject: tx.rawSubject,
      transactionDate: tx.transactionDate,
      isExcluded: tx.isExcluded,
      excludedReason: tx.excludedReason,
    })),
    excludeOverrides,
    settings: {
      bankSearchKeyword: s.bankSearchKeyword,
      excludeKeywords: s.excludeKeywords,
      dailyReportTime: s.dailyReportTime,
      dailyReportEnabled: s.dailyReportEnabled,
      instantAlertEnabled: s.instantAlertEnabled,
      autoSyncEnabled: s.autoSyncEnabled,
      syncIntervalMinutes: s.syncIntervalMinutes,
    },
  };
}

function importBackupSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    return { restoredManual: 0, restoredOverrides: 0 };
  }

  let restoredManual = 0;
  let restoredOverrides = 0;

  if (snapshot.settings && typeof snapshot.settings === 'object') {
    const st = snapshot.settings;
    if (typeof st.bankSearchKeyword === 'string' && st.bankSearchKeyword.trim()) {
      setSetting('bank_search_keyword', st.bankSearchKeyword.trim());
    }
    if (Array.isArray(st.excludeKeywords)) {
      setSetting('exclude_keywords', JSON.stringify(st.excludeKeywords));
    }
    if (typeof st.dailyReportTime === 'string' && /^\d{2}:\d{2}$/.test(st.dailyReportTime)) {
      setSetting('daily_report_time', st.dailyReportTime);
    }
    if (typeof st.dailyReportEnabled === 'boolean') {
      setSetting('daily_report_enabled', st.dailyReportEnabled ? 'true' : 'false');
    }
    if (typeof st.instantAlertEnabled === 'boolean') {
      setSetting('instant_alert_enabled', st.instantAlertEnabled ? 'true' : 'false');
    }
    if (typeof st.autoSyncEnabled === 'boolean') {
      setSetting('auto_sync_enabled', st.autoSyncEnabled ? 'true' : 'false');
    }
    if (typeof st.syncIntervalMinutes === 'number' && st.syncIntervalMinutes >= 1) {
      setSetting('sync_interval_minutes', String(Math.min(60, Math.round(st.syncIntervalMinutes))));
    }
  }

  if (snapshot.excludeOverrides && typeof snapshot.excludeOverrides === 'object') {
    const updateExistingStmt = db.prepare(
      'UPDATE transactions SET is_excluded = ?, excluded_reason = ? WHERE message_id = ?'
    );
    for (const [msgId, ov] of Object.entries(snapshot.excludeOverrides)) {
      if (!msgId || !ov || typeof ov !== 'object') continue;
      setExcludeOverride(msgId, Boolean(ov.isExcluded), ov.excludedReason || null);
      updateExistingStmt.run(ov.isExcluded ? 1 : 0, ov.excludedReason || null, msgId);
      restoredOverrides += 1;
    }
  }

  if (Array.isArray(snapshot.manualTransactions)) {
    for (const tx of snapshot.manualTransactions) {
      if (!tx || !tx.messageId || !tx.amount) continue;
      const inserted = insertTransactionIfNew({
        messageId: tx.messageId,
        type: tx.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
        amount: tx.amount,
        balanceAfter: tx.balanceAfter ?? null,
        accountNumber: tx.accountNumber ?? null,
        description: tx.description || 'Giao dịch đã sao lưu',
        rawSubject: tx.rawSubject || 'Khôi phục từ Gmail Backup',
        transactionDate: tx.transactionDate || new Date().toISOString(),
        isExcluded: Boolean(tx.isExcluded),
        excludedReason: tx.excludedReason || null,
        isMock: false,
      });
      if (inserted) restoredManual += 1;
    }
  }

  return { restoredManual, restoredOverrides };
}

function reapplyExcludeKeywords(keywords) {
  const rows = db.prepare('SELECT id, description, raw_subject, is_excluded FROM transactions').all();
  let updated = 0;
  const stmt = db.prepare(
    'UPDATE transactions SET is_excluded = 1, excluded_reason = ? WHERE id = ?'
  );
  for (const row of rows) {
    if (row.is_excluded) continue;
    const matched = matchExcludeKeyword(
      `${row.description} ${row.raw_subject || ''}`,
      keywords
    );
    if (matched) {
      stmt.run(`Tự động: ${matched}`, row.id);
      updated += 1;
    }
  }
  return updated;
}

function addSyncLog({
  source,
  status,
  importedCount = 0,
  skippedCount = 0,
  failedCount = 0,
  message,
}) {
  db.prepare(
    `INSERT INTO sync_logs (source, status, imported_count, skipped_count, failed_count, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    source,
    status,
    importedCount,
    skippedCount,
    failedCount,
    String(message || ''),
    new Date().toISOString()
  );
  // Keep latest 100 logs compact
  db.exec(
    'DELETE FROM sync_logs WHERE id NOT IN (SELECT id FROM sync_logs ORDER BY id DESC LIMIT 100)'
  );
}

function getRecentLogs(limit = 15) {
  return db
    .prepare('SELECT * FROM sync_logs ORDER BY id DESC LIMIT ?')
    .all(limit)
    .map((r) => ({
      id: r.id,
      source: r.source,
      status: r.status,
      importedCount: r.imported_count,
      skippedCount: r.skipped_count,
      failedCount: r.failed_count,
      message: r.message,
      createdAt: r.created_at,
    }));
}

function seedMockTransactions() {
  const settings = getAllSettings();
  db.prepare('DELETE FROM transactions WHERE is_mock = 1').run();
  const todayKey = toVnDateKey(new Date());

  const templates = [
    { c: 'd0-1', off: 0, h: 8, m: 15, type: 'EXPENSE', amt: 65000, desc: 'Thanh toan ca phe sang Highlands Coffee' },
    { c: 'd0-2', off: 0, h: 9, m: 40, type: 'INCOME', amt: 6500000, desc: 'CONG TY MINH PHAT thanh toan dot 1 hop dong' },
    { c: 'd0-3', off: 0, h: 12, m: 10, type: 'EXPENSE', amt: 145000, desc: 'Com trua van phong va tra sua' },
    { c: 'd0-4', off: 0, h: 13, m: 30, type: 'EXPENSE', amt: 3000000, desc: 'Cho vay anh Hung sua xe may cuoi thang tra' },
    { c: 'd0-5', off: 0, h: 15, m: 20, type: 'INCOME', amt: 1850000, desc: 'NGUYEN THU HA thanh toan don hang' },
    { c: 'd0-6', off: 0, h: 16, m: 45, type: 'EXPENSE', amt: 420000, desc: 'Thanh toan sieu thi WinMart' },
    { c: 'd1-1', off: -1, h: 9, m: 0, type: 'EXPENSE', amt: 95000, desc: 'GrabCar di gap khach hang' },
    { c: 'd1-2', off: -1, h: 10, m: 30, type: 'INCOME', amt: 4200000, desc: 'TRAN QUOC BAO thanh toan phi tu van' },
    { c: 'd1-3', off: -1, h: 14, m: 15, type: 'INCOME', amt: 5000000, desc: 'Mượn tiền bạn Nam tạm ứng đặt cọc' },
    { c: 'd1-4', off: -1, h: 17, m: 40, type: 'EXPENSE', amt: 1280000, desc: 'Thanh toan hoa don dien EVN va internet' },
    { c: 'd1-5', off: -1, h: 20, m: 10, type: 'EXPENSE', amt: 2000000, desc: 'Chuyen khoan noi bo sang tai khoan tiet kiem' },
    { c: 'd2-1', off: -2, h: 9, m: 15, type: 'INCOME', amt: 3400000, desc: 'LE HOANG PHUC thanh toan du an web' },
    { c: 'd2-2', off: -2, h: 12, m: 30, type: 'EXPENSE', amt: 310000, desc: 'An trua cung doi tac' },
    { c: 'd2-3', off: -2, h: 16, m: 50, type: 'EXPENSE', amt: 1500000, desc: 'Trả nợ anh Tuấn tiền mua màn hình' },
    { c: 'd2-4', off: -2, h: 19, m: 25, type: 'EXPENSE', amt: 580000, desc: 'Do xang Petrolimex va nha thuoc Long Chau' },
  ];

  let excludedCount = 0;
  for (const t of templates) {
    const dk = addDaysToDateKey(todayKey, t.off);
    const [y, m, d] = dk.split('-').map(Number);
    const txDate = makeVnDate(y, m, d, t.h, t.m, 0);
    const matched = matchExcludeKeyword(t.desc, settings.excludeKeywords);
    if (matched) excludedCount += 1;
    insertTransactionIfNew({
      messageId: `<mock-cloud-${t.c}@demo.local>`,
      type: t.type,
      amount: t.amt,
      balanceAfter: null,
      accountNumber: '1018***4892',
      description: t.desc,
      rawSubject: 'Vietcombank: Thông báo biến động số dư',
      transactionDate: txDate,
      isExcluded: Boolean(matched),
      excludedReason: matched ? `Tự động: ${matched}` : null,
      isMock: true,
    });
  }
  return { createdCount: templates.length, excludedCount };
}

function clearMockTransactions() {
  const res = db.prepare('DELETE FROM transactions WHERE is_mock = 1').run();
  return Number(res.changes || 0);
}

function getTotalTransactionCount() {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get();
  return row ? Number(row.cnt) : 0;
}

module.exports = {
  getSetting,
  setSetting,
  getAllSettings,
  hasMessageId,
  findCrossSourceDuplicate,
  getExistingMessageIds,
  insertTransactionIfNew,
  getTransactionById,
  getTransactionsByDateRange,
  getRecentTransactions,
  computeSummary,
  getSummaryForRange,
  getDailyChartSeries,
  toggleExclude,
  deleteTransactionById,
  getExcludeOverride,
  setExcludeOverride,
  exportBackupSnapshot,
  importBackupSnapshot,
  reapplyExcludeKeywords,
  addSyncLog,
  getRecentLogs,
  seedMockTransactions,
  clearMockTransactions,
  getTotalTransactionCount,
};
