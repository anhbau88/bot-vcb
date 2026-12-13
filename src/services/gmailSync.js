const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const db = require('../db/database');
const { parseVietcombankEmail } = require('../utils/vcbParser');
const { matchExcludeKeyword } = require('../utils/text');

let syncInProgress = false;

function formatImapError(err) {
  const raw = `${err?.code || ''} ${err?.responseText || ''} ${err?.message || ''}`.trim();
  if (
    err?.authenticationFailed ||
    /AUTHENTICATIONFAILED|Invalid credentials|Application-specific password/i.test(raw)
  ) {
    return 'Xác thực Gmail thất bại. Kiểm tra lại Gmail và App Password 16 ký tự.';
  }
  if (/ETIMEDOUT|CONNECT_TIMEOUT|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/i.test(raw)) {
    return 'Không kết nối được tới máy chủ Gmail IMAP (mất mạng hoặc timeout).';
  }
  return raw || 'Lỗi không xác định khi đồng bộ Gmail.';
}

async function testImapConnection(overrides = {}) {
  const s = db.getAllSettings();
  const user = (overrides.gmailUser ?? s.gmailUser).trim();
  const pass = (overrides.gmailAppPassword ?? s.gmailAppPassword).replace(/\s+/g, '').trim();
  const host = (overrides.gmailImapHost ?? s.gmailImapHost).trim() || 'imap.gmail.com';
  const port = overrides.gmailImapPort ?? s.gmailImapPort ?? 993;

  if (!user || !pass) {
    return { success: false, message: 'Chưa cấu hình Gmail hoặc Gmail App Password.' };
  }

  const client = new ImapFlow({
    host,
    port,
    secure: port === 993,
    auth: { user, pass },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
  });

  try {
    await client.connect();
    const mailbox = await client.mailboxOpen('INBOX', { readOnly: true });
    const exists = mailbox.exists || 0;
    await client.logout();
    return {
      success: true,
      message: `Kết nối Gmail IMAP thành công! INBOX hiện có ${exists.toLocaleString('vi-VN')} email.`,
      mailboxTotal: exists,
    };
  } catch (err) {
    try {
      client.close();
    } catch {
      // ignore
    }
    return { success: false, message: formatImapError(err) };
  }
}

/**
 * Syncs Vietcombank emails from Gmail via IMAP into SQLite.
 * options.notifyInstant: false on cold-start backfill so Render restarts do not spam old alerts.
 * options.onNewTransaction: async callback invoked chronologically for each newly imported tx when notifyInstant=true.
 */
async function syncGmailTransactions(options = {}) {
  const source = options.source || 'MANUAL_SYNC';
  const lookbackDays = options.lookbackDays || 30;
  const maxMessages = options.maxMessages || 150;
  const notifyInstant = Boolean(options.notifyInstant);
  const onNewTransaction = options.onNewTransaction || null;

  if (syncInProgress) {
    return {
      success: false,
      importedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      newTransactions: [],
      message: 'Đang có tiến trình đồng bộ Gmail khác chạy.',
    };
  }

  syncInProgress = true;
  let importedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const newTransactions = [];
  let client = null;

  try {
    const s = db.getAllSettings();
    const user = s.gmailUser.trim();
    const pass = s.gmailAppPassword.replace(/\s+/g, '').trim();
    const host = s.gmailImapHost.trim() || 'imap.gmail.com';
    const port = s.gmailImapPort || 993;
    const keyword = s.bankSearchKeyword.trim() || 'Vietcombank';
    const excludeKeywords = s.excludeKeywords;

    if (!user || !pass) {
      const msg = 'Chưa cấu hình GMAIL_USER hoặc GMAIL_APP_PASSWORD.';
      db.setSetting('last_sync_at', new Date().toISOString());
      db.setSetting('last_sync_status', 'ERROR');
      db.setSetting('last_sync_message', msg);
      if (source !== 'CRON_SYNC') {
        db.addSyncLog({ source, status: 'ERROR', message: msg });
      }
      return {
        success: false,
        importedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        newTransactions: [],
        message: msg,
      };
    }

    client = new ImapFlow({
      host,
      port,
      secure: port === 993,
      auth: { user, pass },
      logger: false,
      connectionTimeout: 20000,
      greetingTimeout: 15000,
      socketTimeout: 45000,
    });

    await client.connect();
    const lock = await client.getMailboxLock('INBOX');

    try {
      const sinceDate = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
      let matchedUids = [];

      if (host.toLowerCase().includes('gmail.com')) {
        try {
          const safeKw = keyword.replace(/"/g, '').trim();
          const res = await client.search(
            { gmraw: `(from:"${safeKw}" OR subject:"${safeKw}") newer_than:${lookbackDays}d` },
            { uid: true }
          );
          if (Array.isArray(res)) matchedUids = res;
        } catch {
          matchedUids = [];
        }
      }

      if (matchedUids.length === 0) {
        const res = await client.search(
          { since: sinceDate, or: [{ subject: keyword }, { from: keyword }] },
          { uid: true }
        );
        if (Array.isArray(res)) matchedUids = res;
      }

      const targetUids = [...matchedUids].sort((a, b) => a - b).slice(-maxMessages);

      if (targetUids.length > 0) {
        // Phase 1: Lightweight envelope scan to skip already-imported messageIds
        const uidToMsgId = new Map();
        for await (const msg of client.fetch(targetUids, { uid: true, envelope: true }, { uid: true })) {
          const id = msg.envelope?.messageId?.trim() || `<imap-uid-${msg.uid}@${host}>`;
          uidToMsgId.set(msg.uid, id);
        }

        const existingSet = db.getExistingMessageIds(Array.from(uidToMsgId.values()));
        const unseenUids = [];
        for (const [uid, id] of uidToMsgId.entries()) {
          if (existingSet.has(id)) {
            skippedCount += 1;
          } else {
            unseenUids.push(uid);
          }
        }

        // Phase 2: Fetch full email source only for unseen messages
        if (unseenUids.length > 0) {
          for await (const msg of client.fetch(
            unseenUids,
            { uid: true, envelope: true, source: true, internalDate: true },
            { uid: true }
          )) {
            try {
              if (!msg.source) {
                failedCount += 1;
                continue;
              }
              const parsed = await simpleParser(msg.source);
              const messageId =
                parsed.messageId?.trim() ||
                msg.envelope?.messageId?.trim() ||
                `<imap-uid-${msg.uid}@${host}>`;

              if (db.hasMessageId(messageId)) {
                skippedCount += 1;
                continue;
              }

              const emailDate =
                parsed.date ||
                (msg.internalDate instanceof Date
                  ? msg.internalDate
                  : msg.internalDate
                    ? new Date(msg.internalDate)
                    : new Date());

              const vcbTx = parseVietcombankEmail({
                subject: parsed.subject || msg.envelope?.subject || '',
                text: parsed.text || '',
                html: typeof parsed.html === 'string' ? parsed.html : '',
                date: emailDate,
              });

              if (!vcbTx) {
                skippedCount += 1;
                continue;
              }

              // Skip if this exact transaction already arrived via iPhone SMS Webhook
              const crossDup = db.findCrossSourceDuplicate({
                messageId,
                type: vcbTx.type,
                amount: vcbTx.amount,
                transactionDate: vcbTx.transactionDate,
              });
              if (crossDup) {
                skippedCount += 1;
                continue;
              }

              const manualOverride = db.getExcludeOverride(messageId);
              const matchedKw = matchExcludeKeyword(
                `${vcbTx.description} ${parsed.subject || ''}`,
                excludeKeywords
              );
              const finalExcluded = manualOverride
                ? manualOverride.isExcluded
                : Boolean(matchedKw);
              const finalReason = manualOverride
                ? manualOverride.excludedReason
                : matchedKw
                  ? `Tự động: ${matchedKw}`
                  : null;

              const created = db.insertTransactionIfNew({
                messageId,
                type: vcbTx.type,
                amount: vcbTx.amount,
                balanceAfter: vcbTx.balanceAfter,
                accountNumber: vcbTx.accountNumber,
                description: vcbTx.description,
                rawSubject: (parsed.subject || msg.envelope?.subject || '').slice(0, 260),
                transactionDate: vcbTx.transactionDate,
                isExcluded: finalExcluded,
                excludedReason: finalReason,
                isMock: false,
              });

              if (created) {
                newTransactions.push(created);
                importedCount += 1;
              } else {
                skippedCount += 1;
              }
            } catch (err) {
              failedCount += 1;
              console.error(`[GmailSync] Failed parsing UID ${msg.uid}:`, err.message);
            }
          }
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    // Send instant Telegram alerts for newly detected transactions when enabled
    const freshSettings = db.getAllSettings();
    if (
      notifyInstant &&
      freshSettings.instantAlertEnabled &&
      newTransactions.length > 0 &&
      typeof onNewTransaction === 'function'
    ) {
      const chronological = [...newTransactions].sort(
        (a, b) => new Date(a.transactionDate) - new Date(b.transactionDate)
      );
      // Guard against accidental flood if many emails arrived at once (cap to latest 10 instant alerts)
      const toNotify = chronological.slice(-10);
      for (const tx of toNotify) {
        try {
          await onNewTransaction(tx);
        } catch (err) {
          console.error('[GmailSync] Instant Telegram alert error:', err.message);
        }
      }
    }

    const status =
      failedCount > 0 && importedCount === 0
        ? 'ERROR'
        : failedCount > 0
          ? 'PARTIAL'
          : 'SUCCESS';
    const message =
      importedCount > 0
        ? `Đồng bộ thành công: thêm ${importedCount} giao dịch mới (bỏ qua ${skippedCount}).`
        : `Đã quét Gmail — không có giao dịch mới (đã kiểm tra ${skippedCount} email).`;

    db.setSetting('last_sync_at', new Date().toISOString());
    db.setSetting('last_sync_status', status);
    db.setSetting('last_sync_message', message);

    if (importedCount > 0 || source !== 'CRON_SYNC' || failedCount > 0) {
      db.addSyncLog({
        source,
        status,
        importedCount,
        skippedCount,
        failedCount,
        message,
      });
    }

    return {
      success: true,
      importedCount,
      skippedCount,
      failedCount,
      newTransactions,
      message,
    };
  } catch (err) {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    const friendly = formatImapError(err);
    db.setSetting('last_sync_at', new Date().toISOString());
    db.setSetting('last_sync_status', 'ERROR');
    db.setSetting('last_sync_message', friendly);
    db.addSyncLog({ source, status: 'ERROR', failedCount: 1, message: friendly });

    return {
      success: false,
      importedCount,
      skippedCount,
      failedCount: failedCount + 1,
      newTransactions,
      message: friendly,
    };
  } finally {
    syncInProgress = false;
  }
}

module.exports = {
  testImapConnection,
  syncGmailTransactions,
};
