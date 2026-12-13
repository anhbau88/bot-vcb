const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const db = require('../db/database');

const BACKUP_MAILBOX = 'VCB-Cashflow-Backup';
const SNAPSHOT_SUBJECT = 'VCB-CASHFLOW-SNAPSHOT-V1';
const MAX_SNAPSHOTS_TO_KEEP = 3;

let backupTimer = null;
let backupRunning = false;
let backupPending = false;

function buildImapClient(s) {
  return new ImapFlow({
    host: s.gmailImapHost.trim() || 'imap.gmail.com',
    port: s.gmailImapPort || 993,
    secure: (s.gmailImapPort || 993) === 993,
    auth: {
      user: s.gmailUser.trim(),
      pass: s.gmailAppPassword.replace(/\s+/g, '').trim(),
    },
    logger: false,
    connectionTimeout: 20000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
}

function encodeSnapshotMime(snapshot, gmailUser) {
  const jsonBase64 = Buffer.from(JSON.stringify(snapshot), 'utf8')
    .toString('base64')
    .replace(/.{1,76}/g, '$&\r\n')
    .trim();

  const msgId = `<vcb-snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@backup.local>`;
  return [
    `From: ${gmailUser}`,
    `To: ${gmailUser}`,
    `Subject: ${SNAPSHOT_SUBJECT}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
    `MIME-Version: 1.0`,
    `Content-Type: application/json; charset="utf-8"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    jsonBase64,
    ``,
  ].join('\r\n');
}

function decodeSnapshotFromSource(parsed) {
  // Handle direct text/application-json body or raw text
  const candidates = [];
  if (typeof parsed.text === 'string' && parsed.text.trim()) {
    candidates.push(parsed.text.trim());
  }
  if (Array.isArray(parsed.attachments)) {
    for (const att of parsed.attachments) {
      if (att.content) candidates.push(att.content.toString('utf8').trim());
    }
  }
  for (const raw of candidates) {
    try {
      const obj = JSON.parse(raw);
      if (obj && obj.version === 1) return obj;
    } catch {
      // try base64 decode fallback
      try {
        const decoded = Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8');
        const obj = JSON.parse(decoded);
        if (obj && obj.version === 1) return obj;
      } catch {
        // continue
      }
    }
  }
  return null;
}

/**
 * Saves current manual transactions (typed incomes / SMS / /chi), manual exclude toggles,
 * and user settings to a dedicated hidden Gmail folder ("VCB-Cashflow-Backup", marked Seen).
 * Zero cost, never touches INBOX, survives Render Free restarts/redeploys forever.
 */
async function backupStateToGmail(reason = 'update') {
  const s = db.getAllSettings();
  if (!s.gmailUser || !s.gmailAppPassword) {
    return { success: false, message: 'Chưa cấu hình Gmail để sao lưu.' };
  }

  if (backupRunning) {
    backupPending = true;
    return { success: true, queued: true };
  }

  backupRunning = true;
  let client = null;

  try {
    const snapshot = db.exportBackupSnapshot();
    const rawMime = encodeSnapshotMime(snapshot, s.gmailUser);

    client = buildImapClient(s);
    await client.connect();

    // Create dedicated backup label/folder if it doesn't exist yet
    try {
      await client.mailboxCreate(BACKUP_MAILBOX);
    } catch {
      // Already exists -> safe to ignore
    }

    // Append new snapshot marked as \Seen so it never shows unread or clutters INBOX
    await client.append(BACKUP_MAILBOX, rawMime, ['\\Seen'], new Date());

    // Prune older snapshots, keeping latest MAX_SNAPSHOTS_TO_KEEP
    const lock = await client.getMailboxLock(BACKUP_MAILBOX);
    try {
      const allUids = await client.search({ subject: SNAPSHOT_SUBJECT }, { uid: true });
      if (Array.isArray(allUids) && allUids.length > MAX_SNAPSHOTS_TO_KEEP) {
        const sorted = [...allUids].sort((a, b) => a - b);
        const toDelete = sorted.slice(0, sorted.length - MAX_SNAPSHOTS_TO_KEEP);
        if (toDelete.length > 0) {
          await client.messageDelete(toDelete, { uid: true });
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();
    console.log(
      `[GmailBackup] Saved snapshot (${reason}): ${snapshot.manualTransactions.length} manual/SMS tx, ${Object.keys(snapshot.excludeOverrides).length} exclude overrides.`
    );
    return {
      success: true,
      manualCount: snapshot.manualTransactions.length,
      overrideCount: Object.keys(snapshot.excludeOverrides).length,
    };
  } catch (err) {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    console.error('[GmailBackup] Backup failed:', err.message);
    return { success: false, message: err.message };
  } finally {
    backupRunning = false;
    if (backupPending) {
      backupPending = false;
      setTimeout(() => {
        void backupStateToGmail('queued-follow-up');
      }, 1500);
    }
  }
}

/**
 * Debounced trigger so rapid toggles/edits coalesce into a single IMAP append.
 */
function scheduleBackup(reason = 'change') {
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = setTimeout(() => {
    backupTimer = null;
    void backupStateToGmail(reason);
  }, 2500);
}

/**
 * Restores the latest snapshot from Gmail folder "VCB-Cashflow-Backup" on server cold boot.
 */
async function restoreStateFromGmail() {
  const s = db.getAllSettings();
  if (!s.gmailUser || !s.gmailAppPassword) {
    return { success: false, restored: false, message: 'Chưa cấu hình Gmail.' };
  }

  let client = null;
  try {
    client = buildImapClient(s);
    await client.connect();

    let lock;
    try {
      lock = await client.getMailboxLock(BACKUP_MAILBOX, { readOnly: true });
    } catch {
      // Backup folder doesn't exist yet (first ever run)
      await client.logout();
      return { success: true, restored: false, message: 'Chưa có bản sao lưu cũ trên Gmail.' };
    }

    let latestSnapshot = null;
    try {
      const uids = await client.search({ subject: SNAPSHOT_SUBJECT }, { uid: true });
      if (Array.isArray(uids) && uids.length > 0) {
        const sortedDesc = [...uids].sort((a, b) => b - a);
        for (const uid of sortedDesc) {
          for await (const msg of client.fetch([uid], { uid: true, source: true }, { uid: true })) {
            if (!msg.source) continue;
            // Parse raw RFC822 directly for fast reliable base64 JSON decode
            const rawStr = msg.source.toString('utf8');
            const splitIdx = rawStr.indexOf('\r\n\r\n');
            if (splitIdx !== -1) {
              const bodyPart = rawStr.slice(splitIdx + 4).trim();
              try {
                const decoded = Buffer.from(bodyPart.replace(/\s+/g, ''), 'base64').toString('utf8');
                const obj = JSON.parse(decoded);
                if (obj && obj.version === 1) {
                  latestSnapshot = obj;
                  break;
                }
              } catch {
                // fallback to simpleParser
              }
            }
            if (!latestSnapshot) {
              const parsed = await simpleParser(msg.source);
              latestSnapshot = decodeSnapshotFromSource(parsed);
            }
          }
          if (latestSnapshot) break;
        }
      }
    } finally {
      lock.release();
    }

    await client.logout();

    if (!latestSnapshot) {
      return { success: true, restored: false, message: 'Không tìm thấy bản sao lưu hợp lệ.' };
    }

    const res = db.importBackupSnapshot(latestSnapshot);
    console.log(
      `[GmailRestore] Restored from Gmail Vault: ${res.restoredManual} manual/SMS tx, ${res.restoredOverrides} exclude overrides.`
    );
    return {
      success: true,
      restored: true,
      ...res,
      updatedAt: latestSnapshot.updatedAt,
    };
  } catch (err) {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    console.error('[GmailRestore] Restore failed:', err.message);
    return { success: false, restored: false, message: err.message };
  }
}

module.exports = {
  BACKUP_MAILBOX,
  backupStateToGmail,
  scheduleBackup,
  restoreStateFromGmail,
};
