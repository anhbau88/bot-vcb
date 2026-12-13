const { Bot, InlineKeyboard } = require('grammy');
const config = require('../config');
const db = require('../db/database');
const { syncGmailTransactions } = require('../services/gmailSync');
const { backupStateToGmail, scheduleBackup } = require('../services/gmailBackup');
const {
  buildDailyReportHtml,
  buildInstantTxHtml,
  buildRangeSummaryHtml,
} = require('../services/reportFormatter');
const {
  formatVnDateFull,
  formatVnDateTime,
  resolveDateRange,
  toVnDateKey,
} = require('../utils/date');
const { escapeHtml, formatVnd, matchExcludeKeyword } = require('../utils/text');
const { parseVndAmountString, parseQuickIncomeInput } = require('../utils/vcbParser');

function createTelegramBot({ onReloadCron } = {}) {
  if (!config.BOT_TOKEN) {
    throw new Error('Thiếu BOT_TOKEN trong biến môi trường!');
  }

  const bot = new Bot(config.BOT_TOKEN);

  function isAdmin(ctx) {
    return (
      Number(config.ADMIN_ID) > 0 &&
      Number(ctx.from?.id) === Number(config.ADMIN_ID)
    );
  }

  // Strictly protect personal bank cashflow data from non-admin users (fail-closed)
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== 'private') {
      return; // Completely ignore groups and channels
    }
    if (!isAdmin(ctx)) {
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery({
          text: '⛔ Không có quyền truy cập.',
          show_alert: true,
        });
      } else if (ctx.message) {
        await ctx.reply('⛔ Không có quyền truy cập.');
      }
      return;
    }
    await next();
  });

  function buildMainMenuKeyboard() {
    const kb = new InlineKeyboard()
      .text('📊 Hôm nay', 'range_today')
      .text('📅 Hôm qua', 'range_yesterday')
      .row()
      .text('📈 7 ngày qua', 'range_7d')
      .text('🗓️ Tháng này', 'range_month')
      .row()
      .text('🔄 Đồng bộ Gmail ngay', 'action_sync')
      .text('🧾 Loại trừ GD', 'action_txlist')
      .row()
      .text('🏷️ Từ khóa loại trừ', 'action_keywords')
      .text('🔔 Cài đặt bot', 'action_settings')
      .row()
      .text('🧪 Gửi thử báo cáo 23:00', 'action_test_report');

    if (config.RENDER_EXTERNAL_URL && config.RENDER_EXTERNAL_URL.startsWith('https://')) {
      kb.row().url('🌐 Mở Web Dashboard', config.RENDER_EXTERNAL_URL);
    }
    return kb;
  }

  function buildBackKeyboard() {
    return new InlineKeyboard()
      .text('🔄 Đồng bộ ngay', 'action_sync')
      .text('⬅️ Menu chính', 'nav_menu');
  }

  function buildInstantAlertKeyboard(tx, { allowDelete = false } = {}) {
    const label = tx.isExcluded
      ? '✅ Bỏ loại trừ (Tính vào Thực dương)'
      : '🚫 Đánh dấu loại trừ (Vay/mượn)';
    const kb = new InlineKeyboard()
      .text(label, `toggle_alert_${tx.id}`)
      .row()
      .text('📊 Xem tổng kết hôm nay', 'range_today');
    if (allowDelete) {
      kb.text('🗑️ Xóa (Nhập nhầm)', `delete_tx_${tx.id}`);
    }
    return kb;
  }

  async function sendInstantAlert(tx) {
    const { summary } = db.getSummaryForRange(tx.dateKey, tx.dateKey);
    const html = buildInstantTxHtml(tx, summary);
    await bot.api.sendMessage(config.ADMIN_ID, html, {
      parse_mode: 'HTML',
      reply_markup: buildInstantAlertKeyboard(tx),
      disable_web_page_preview: true,
    });
    db.addSyncLog({
      source: 'TELEGRAM_INSTANT',
      status: 'SUCCESS',
      message: `Đã gửi thông báo tức thì GD ${formatVnd(tx.amount)} (${tx.type}).`,
    });
  }

  async function sendDailyReport({ dateKey, isTest = false } = {}) {
    const targetKey = dateKey || toVnDateKey(new Date());
    const { summary } = db.getSummaryForRange(targetKey, targetKey);
    const html = buildDailyReportHtml(targetKey, summary, isTest);

    await bot.api.sendMessage(config.ADMIN_ID, html, {
      parse_mode: 'HTML',
      reply_markup: buildMainMenuKeyboard(),
      disable_web_page_preview: true,
    });

    if (!isTest) {
      db.setSetting('last_report_at', new Date().toISOString());
    }
    const msg = isTest
      ? `Đã gửi thử báo cáo ngày ${formatVnDateFull(targetKey)} qua Telegram.`
      : `Đã gửi báo cáo tổng kết ngày ${formatVnDateFull(targetKey)} qua Telegram.`;
    db.addSyncLog({
      source: isTest ? 'TELEGRAM_TEST' : 'TELEGRAM_DAILY',
      status: 'SUCCESS',
      message: msg,
    });
    return { success: true, message: msg };
  }

  async function renderMainMenu(ctx, edit = false) {
    const todayKey = toVnDateKey(new Date());
    const { summary } = db.getSummaryForRange(todayKey, todayKey);
    const s = db.getAllSettings();
    const netIcon = summary.netCashflow >= 0 ? '🟢' : '🔴';

    const text = [
      `<b>🏦 DÒNG TIỀN VIETCOMBANK 24/7</b>`,
      `📅 Hôm nay: <b>${escapeHtml(formatVnDateFull(todayKey))}</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `${netIcon} Thực dương hôm nay: <b>${escapeHtml(formatVnd(summary.netCashflow, { showSign: true }))}</b>`,
      `⬆️ Tiền vào: <b>${escapeHtml(formatVnd(summary.totalIncome))}</b> (${summary.incomeCount} GD)`,
      `⬇️ Tiền ra: <b>${escapeHtml(formatVnd(summary.totalExpense))}</b> (${summary.expenseCount} GD)`,
      `🔸 Đã loại trừ: <b>${escapeHtml(formatVnd(summary.totalExcluded))}</b> (${summary.excludedCount} GD)`,
      `━━━━━━━━━━━━━━━━━━`,
      `⚙️ Quét Gmail: <b>${s.autoSyncEnabled ? `Mỗi ${s.syncIntervalMinutes} phút` : 'Đang tắt'}</b>`,
      `🔔 Báo ngay khi có GD mới: <b>${s.instantAlertEnabled ? 'BẬT' : 'TẮT'}</b>`,
      `🕚 Báo cáo cuối ngày: <b>${s.dailyReportEnabled ? `${s.dailyReportTime} (VN)` : 'TẮT'}</b>`,
      s.lastSyncAt
        ? `🕒 Đồng bộ gần nhất: <i>${escapeHtml(formatVnDateTime(s.lastSyncAt))}</i>`
        : `🕒 Chưa có lần đồng bộ nào`,
      `━━━━━━━━━━━━━━━━━━`,
      `💡 <i>Gõ thẳng số tiền để ghi Tiền vào (VD: <code>500k</code>, <code>2.5tr Khach thanh toan</code>)</i>`,
    ].join('\n');

    const opts = {
      parse_mode: 'HTML',
      reply_markup: buildMainMenuKeyboard(),
      disable_web_page_preview: true,
    };

    if (edit) {
      await ctx.editMessageText(text, opts).catch(async () => ctx.reply(text, opts));
    } else {
      await ctx.reply(text, opts);
    }
  }

  async function renderRangeReport(ctx, preset, title, edit = false) {
    const range = resolveDateRange(preset);
    const { transactions, summary } = db.getSummaryForRange(range.startKey, range.endKey);
    const text = buildRangeSummaryHtml(
      title,
      range.startKey,
      range.endKey,
      summary,
      transactions
    );
    const opts = {
      parse_mode: 'HTML',
      reply_markup: buildBackKeyboard(),
      disable_web_page_preview: true,
    };
    if (edit) {
      await ctx.editMessageText(text, opts).catch(async () => ctx.reply(text, opts));
    } else {
      await ctx.reply(text, opts);
    }
  }

  async function renderTxToggleList(ctx, edit = false) {
    const list = db.getRecentTransactions(8);
    const kb = new InlineKeyboard();
    const lines = [
      `<b>🧾 8 GIAO DỊCH GẦN NHẤT (Bấm để Loại trừ / Tính lại)</b>`,
      `<i>Các dòng có dấu 🔸 đang bị loại trừ khỏi Thực dương.</i>`,
      `━━━━━━━━━━━━━━━━━━`,
    ];

    if (list.length === 0) {
      lines.push('<i>Chưa có giao dịch nào. Hãy bấm Đồng bộ Gmail ngay.</i>');
    } else {
      for (const tx of list) {
        const icon = tx.isExcluded ? '🔸' : tx.type === 'INCOME' ? '💚' : '🔻';
        const amt = formatVnd(tx.type === 'INCOME' ? tx.amount : -tx.amount, { showSign: true });
        const shortDesc =
          tx.description.length > 36 ? `${tx.description.slice(0, 36)}…` : tx.description;
        lines.push(
          `${icon} <b>${escapeHtml(amt)}</b> • ${escapeHtml(formatVnDateTime(tx.transactionDate).slice(0, 16))}\n    ${escapeHtml(shortDesc)}`
        );

        const btnPrefix = tx.isExcluded ? '✅ Tính lại:' : '🚫 Loại trừ:';
        kb.text(`${btnPrefix} ${amt} (${tx.description.slice(0, 16)})`, `toggle_list_${tx.id}`).row();
      }
    }

    kb.text('⬅️ Menu chính', 'nav_menu');

    const opts = { parse_mode: 'HTML', reply_markup: kb };
    if (edit) {
      await ctx.editMessageText(lines.join('\n'), opts).catch(async () => ctx.reply(lines.join('\n'), opts));
    } else {
      await ctx.reply(lines.join('\n'), opts);
    }
  }

  async function renderKeywordsPanel(ctx, edit = false) {
    const s = db.getAllSettings();
    const kwList = s.excludeKeywords.map((k) => `• <code>${escapeHtml(k)}</code>`).join('\n');
    const text = [
      `<b>🏷️ TỪ KHÓA TỰ ĐỘNG LOẠI TRỪ</b>`,
      `<i>Không phân biệt chữ hoa/thường và dấu tiếng Việt.</i>`,
      `━━━━━━━━━━━━━━━━━━`,
      kwList || '<i>Chưa có từ khóa nào.</i>',
      `━━━━━━━━━━━━━━━━━━`,
      `➕ Thêm từ khóa: <code>/them_tukhoa tam ung</code>`,
      `➖ Xóa từ khóa: <code>/xoa_tukhoa noi bo</code>`,
    ].join('\n');

    const kb = new InlineKeyboard()
      .text('🔄 Quét lại giao dịch cũ theo từ khóa', 'action_reapply_kw')
      .row()
      .text('⬅️ Menu chính', 'nav_menu');

    const opts = { parse_mode: 'HTML', reply_markup: kb };
    if (edit) {
      await ctx.editMessageText(text, opts).catch(async () => ctx.reply(text, opts));
    } else {
      await ctx.reply(text, opts);
    }
  }

  async function renderSettingsPanel(ctx, edit = false) {
    const s = db.getAllSettings();
    const text = [
      `<b>⚙️ CÀI ĐẶT BOT THÔNG BÁO 24/7</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `📧 Gmail IMAP: <code>${escapeHtml(s.gmailUser || 'Chưa cấu hình')}</code>`,
      `🔍 Từ khóa ngân hàng: <code>${escapeHtml(s.bankSearchKeyword)}</code>`,
      `⏱️ Tự động quét Gmail: <b>${s.autoSyncEnabled ? `BẬT (mỗi ${s.syncIntervalMinutes} phút)` : 'TẮT'}</b>`,
      `⚡ Báo tức thì khi có GD mới: <b>${s.instantAlertEnabled ? 'BẬT' : 'TẮT'}</b>`,
      `🕚 Báo cáo cuối ngày: <b>${s.dailyReportEnabled ? `BẬT (${s.dailyReportTime} VN)` : 'TẮT'}</b>`,
      `━━━━━━━━━━━━━━━━━━`,
      `💡 Đổi giờ báo cáo: <code>/gio_baocao 22:30</code>`,
      `💡 Đổi chu kỳ quét: <code>/chuky 5</code> (phút)`,
    ].join('\n');

    const kb = new InlineKeyboard()
      .text(
        s.instantAlertEnabled ? '🔕 Tắt báo tức thì' : '🔔 Bật báo tức thì',
        'cfg_toggle_instant'
      )
      .row()
      .text(
        s.dailyReportEnabled ? '🔕 Tắt báo cáo cuối ngày' : '🔔 Bật báo cáo cuối ngày',
        'cfg_toggle_daily'
      )
      .row()
      .text(
        s.autoSyncEnabled ? '⏸️ Tạm dừng quét tự động' : '▶️ Bật quét Gmail tự động',
        'cfg_toggle_autosync'
      )
      .row()
      .text('⬅️ Menu chính', 'nav_menu');

    const opts = { parse_mode: 'HTML', reply_markup: kb };
    if (edit) {
      await ctx.editMessageText(text, opts).catch(async () => ctx.reply(text, opts));
    } else {
      await ctx.reply(text, opts);
    }
  }

  // ==================== COMMANDS ====================
  bot.command(['start', 'menu'], (ctx) => renderMainMenu(ctx, false));
  bot.command('homnay', (ctx) => renderRangeReport(ctx, 'today', 'DÒNG TIỀN HÔM NAY', false));
  bot.command('homqua', (ctx) => renderRangeReport(ctx, 'yesterday', 'DÒNG TIỀN HÔM QUA', false));
  bot.command('7ngay', (ctx) => renderRangeReport(ctx, '7d', 'DÒNG TIỀN 7 NGÀY QUA', false));
  bot.command('thangnay', (ctx) => renderRangeReport(ctx, 'month', 'DÒNG TIỀN THÁNG NÀY', false));
  bot.command('giaodich', (ctx) => renderTxToggleList(ctx, false));
  bot.command('tukhoa', (ctx) => renderKeywordsPanel(ctx, false));
  bot.command('caidat', (ctx) => renderSettingsPanel(ctx, false));

  bot.command('baocao', async (ctx) => {
    const todayKey = toVnDateKey(new Date());
    const { summary } = db.getSummaryForRange(todayKey, todayKey);
    await ctx.reply(buildDailyReportHtml(todayKey, summary, true), {
      parse_mode: 'HTML',
      reply_markup: buildMainMenuKeyboard(),
    });
  });

  async function recordQuickTransaction(ctx, type, amount, desc) {
    const s = db.getAllSettings();
    const matchedKw = matchExcludeKeyword(desc, s.excludeKeywords);

    const created = db.insertTransactionIfNew({
      messageId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type,
      amount,
      balanceAfter: null,
      accountNumber: null,
      description: desc,
      rawSubject: 'Nhập nhanh Telegram',
      transactionDate: new Date(),
      isExcluded: Boolean(matchedKw),
      excludedReason: matchedKw ? `Tự động: ${matchedKw}` : null,
      isMock: false,
    });

    if (created) {
      scheduleBackup('quick-tx');
      const { summary } = db.getSummaryForRange(created.dateKey, created.dateKey);
      await ctx.reply(buildInstantTxHtml(created, summary), {
        parse_mode: 'HTML',
        reply_markup: buildInstantAlertKeyboard(created, { allowDelete: true }),
      });
    }
  }

  bot.command('chi', async (ctx) => {
    const raw = (ctx.match || '').trim();
    const parsed = parseQuickIncomeInput(raw);
    if (!parsed) {
      return ctx.reply(
        `👉 Cách ghi tiền ra: <code>/chi 150k An trua</code> hoặc <code>/chi 150000 An trua</code>`,
        { parse_mode: 'HTML' }
      );
    }
    const desc =
      parsed.description === 'Tiền vào (nhập nhanh)'
        ? 'Tiền ra (nhập nhanh)'
        : parsed.description;
    await recordQuickTransaction(ctx, 'EXPENSE', parsed.amount, desc);
  });

  bot.command('dongbo', async (ctx) => {
    const waitMsg = await ctx.reply('🔄 Đang quét hộp thư Gmail Vietcombank...');
    const res = await syncGmailTransactions({
      source: 'MANUAL_SYNC',
      notifyInstant: true,
      onNewTransaction: sendInstantAlert,
    });
    const icon = res.success ? '✅' : '❌';
    await bot.api
      .editMessageText(
        ctx.chat.id,
        waitMsg.message_id,
        `${icon} ${escapeHtml(res.message)}`,
        { parse_mode: 'HTML', reply_markup: buildBackKeyboard() }
      )
      .catch(() => undefined);
  });

  bot.command('them_tukhoa', async (ctx) => {
    const kw = (ctx.match || '').trim();
    if (!kw) {
      return ctx.reply('👉 Cách dùng: <code>/them_tukhoa tam ung</code>', { parse_mode: 'HTML' });
    }
    const s = db.getAllSettings();
    const next = Array.from(new Set([...s.excludeKeywords, kw]));
    db.setSetting('exclude_keywords', JSON.stringify(next));
    const applied = db.reapplyExcludeKeywords(next);
    scheduleBackup('add-keyword');
    await ctx.reply(
      `✅ Đã thêm từ khóa <code>${escapeHtml(kw)}</code>${applied > 0 ? ` và tự động loại trừ thêm <b>${applied}</b> giao dịch cũ` : ''}.`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('xoa_tukhoa', async (ctx) => {
    const kw = (ctx.match || '').trim().toLowerCase();
    if (!kw) {
      return ctx.reply('👉 Cách dùng: <code>/xoa_tukhoa noi bo</code>', { parse_mode: 'HTML' });
    }
    const s = db.getAllSettings();
    const next = s.excludeKeywords.filter((k) => k.toLowerCase() !== kw);
    db.setSetting('exclude_keywords', JSON.stringify(next));
    scheduleBackup('remove-keyword');
    await ctx.reply(`✅ Đã xóa từ khóa <code>${escapeHtml(kw)}</code>.`, { parse_mode: 'HTML' });
  });

  bot.command('gio_baocao', async (ctx) => {
    const time = (ctx.match || '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      return ctx.reply('👉 Định dạng đúng là <code>HH:mm</code>, ví dụ: <code>/gio_baocao 23:00</code>', {
        parse_mode: 'HTML',
      });
    }
    db.setSetting('daily_report_time', time);
    if (typeof onReloadCron === 'function') onReloadCron();
    scheduleBackup('change-report-time');
    await ctx.reply(`✅ Đã đổi giờ gửi báo cáo hàng ngày sang <b>${time}</b> (giờ Việt Nam).`, {
      parse_mode: 'HTML',
    });
  });

  bot.command('chuky', async (ctx) => {
    const mins = parseInt((ctx.match || '').trim(), 10);
    if (!Number.isFinite(mins) || mins < 1 || mins > 60) {
      return ctx.reply('👉 Nhập số phút từ 1 đến 60, ví dụ: <code>/chuky 5</code>', {
        parse_mode: 'HTML',
      });
    }
    db.setSetting('sync_interval_minutes', String(mins));
    if (typeof onReloadCron === 'function') onReloadCron();
    scheduleBackup('change-sync-interval');
    await ctx.reply(`✅ Đã đổi chu kỳ quét Gmail tự động sang <b>mỗi ${mins} phút</b>.`, {
      parse_mode: 'HTML',
    });
  });

  bot.command('saoluu', async (ctx) => {
    const res = await backupStateToGmail('manual-cmd');
    if (res.success) {
      await ctx.reply(
        `☁️ <b>Đã sao lưu an toàn lên Gmail (thư mục VCB-Cashflow-Backup)!</b>\n• Giao dịch nhập tay/SMS: <b>${res.manualCount ?? 0}</b>\n• Đánh dấu Loại trừ: <b>${res.overrideCount ?? 0}</b>`,
        { parse_mode: 'HTML' }
      );
    } else {
      await ctx.reply(`❌ Sao lưu thất bại: ${escapeHtml(res.message || 'Lỗi không xác định')}`, {
        parse_mode: 'HTML',
      });
    }
  });

  // ==================== INLINE BUTTON CALLBACKS ====================
  bot.callbackQuery('nav_menu', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderMainMenu(ctx, true);
  });

  bot.callbackQuery('range_today', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderRangeReport(ctx, 'today', 'DÒNG TIỀN HÔM NAY', true);
  });

  bot.callbackQuery('range_yesterday', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderRangeReport(ctx, 'yesterday', 'DÒNG TIỀN HÔM QUA', true);
  });

  bot.callbackQuery('range_7d', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderRangeReport(ctx, '7d', 'DÒNG TIỀN 7 NGÀY QUA', true);
  });

  bot.callbackQuery('range_month', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderRangeReport(ctx, 'month', 'DÒNG TIỀN THÁNG NÀY', true);
  });

  bot.callbackQuery('action_txlist', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderTxToggleList(ctx, true);
  });

  bot.callbackQuery('action_keywords', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderKeywordsPanel(ctx, true);
  });

  bot.callbackQuery('action_settings', async (ctx) => {
    await ctx.answerCallbackQuery();
    await renderSettingsPanel(ctx, true);
  });

  bot.callbackQuery('action_test_report', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Đang gửi báo cáo...' });
    await sendDailyReport({ isTest: true });
  });

  bot.callbackQuery('action_sync', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Đang quét Gmail...' });
    const res = await syncGmailTransactions({
      source: 'MANUAL_SYNC',
      notifyInstant: true,
      onNewTransaction: sendInstantAlert,
    });
    const icon = res.success ? '✅' : '❌';
    await ctx
      .editMessageText(`${icon} ${escapeHtml(res.message)}`, {
        parse_mode: 'HTML',
        reply_markup: buildMainMenuKeyboard(),
      })
      .catch(() => undefined);
  });

  bot.callbackQuery('action_reapply_kw', async (ctx) => {
    const s = db.getAllSettings();
    const count = db.reapplyExcludeKeywords(s.excludeKeywords);
    await ctx.answerCallbackQuery({
      text: count > 0 ? `Đã loại trừ thêm ${count} giao dịch.` : 'Không có giao dịch mới khớp từ khóa.',
      show_alert: true,
    });
  });

  bot.callbackQuery(/^toggle_alert_(\d+)$/, async (ctx) => {
    const txId = parseInt(ctx.match[1], 10);
    const updated = db.toggleExclude(txId);
    if (!updated) {
      return ctx.answerCallbackQuery({ text: 'Không tìm thấy giao dịch.', show_alert: true });
    }
    scheduleBackup('toggle-alert');
    await ctx.answerCallbackQuery({
      text: updated.isExcluded ? '🚫 Đã loại trừ khỏi Thực dương!' : '✅ Đã tính lại vào Thực dương!',
    });
    const { summary } = db.getSummaryForRange(updated.dateKey, updated.dateKey);
    const isManual = String(updated.messageId || '').startsWith('manual-');
    await ctx
      .editMessageText(buildInstantTxHtml(updated, summary), {
        parse_mode: 'HTML',
        reply_markup: buildInstantAlertKeyboard(updated, { allowDelete: isManual }),
      })
      .catch(() => undefined);
  });

  bot.callbackQuery(/^delete_tx_(\d+)$/, async (ctx) => {
    const txId = parseInt(ctx.match[1], 10);
    const deleted = db.deleteTransactionById(txId);
    if (!deleted) {
      return ctx.answerCallbackQuery({ text: 'Giao dịch đã được xóa trước đó.', show_alert: true });
    }
    scheduleBackup('delete-tx');
    await ctx.answerCallbackQuery({ text: '🗑️ Đã xóa giao dịch!' });
    const { summary } = db.getSummaryForRange(deleted.dateKey, deleted.dateKey);
    const netIcon = summary.netCashflow >= 0 ? '🟢' : '🔴';
    await ctx
      .editMessageText(
        `🗑️ <b>Đã xóa giao dịch nhập nhầm</b> (${escapeHtml(formatVnd(deleted.amount))})\n${netIcon} Thực dương hiện tại: <b>${escapeHtml(formatVnd(summary.netCashflow, { showSign: true }))}</b>`,
        { parse_mode: 'HTML', reply_markup: buildMainMenuKeyboard() }
      )
      .catch(() => undefined);
  });

  bot.callbackQuery(/^toggle_list_(\d+)$/, async (ctx) => {
    const txId = parseInt(ctx.match[1], 10);
    const updated = db.toggleExclude(txId);
    if (!updated) {
      return ctx.answerCallbackQuery({ text: 'Không tìm thấy giao dịch.', show_alert: true });
    }
    scheduleBackup('toggle-list');
    await ctx.answerCallbackQuery({
      text: updated.isExcluded ? '🚫 Đã loại trừ!' : '✅ Đã tính lại!',
    });
    await renderTxToggleList(ctx, true);
  });

  bot.callbackQuery('cfg_toggle_instant', async (ctx) => {
    const s = db.getAllSettings();
    db.setSetting('instant_alert_enabled', s.instantAlertEnabled ? 'false' : 'true');
    scheduleBackup('cfg-instant');
    await ctx.answerCallbackQuery({ text: 'Đã cập nhật thông báo tức thì!' });
    await renderSettingsPanel(ctx, true);
  });

  bot.callbackQuery('cfg_toggle_daily', async (ctx) => {
    const s = db.getAllSettings();
    db.setSetting('daily_report_enabled', s.dailyReportEnabled ? 'false' : 'true');
    if (typeof onReloadCron === 'function') onReloadCron();
    scheduleBackup('cfg-daily');
    await ctx.answerCallbackQuery({ text: 'Đã cập nhật báo cáo cuối ngày!' });
    await renderSettingsPanel(ctx, true);
  });

  bot.callbackQuery('cfg_toggle_autosync', async (ctx) => {
    const s = db.getAllSettings();
    db.setSetting('auto_sync_enabled', s.autoSyncEnabled ? 'false' : 'true');
    if (typeof onReloadCron === 'function') onReloadCron();
    scheduleBackup('cfg-autosync');
    await ctx.answerCallbackQuery({ text: 'Đã cập nhật quét Gmail tự động!' });
    await renderSettingsPanel(ctx, true);
  });

  bot.on('message:text', async (ctx) => {
    const quickIncome = parseQuickIncomeInput(ctx.message.text);
    if (quickIncome) {
      await recordQuickTransaction(ctx, 'INCOME', quickIncome.amount, quickIncome.description);
      return;
    }
    await renderMainMenu(ctx, false);
  });

  bot.catch((err) => {
    console.error('[TelegramBot] Error:', err.message || err);
  });

  async function registerBotCommands() {
    try {
      await bot.api.setMyCommands([
        { command: 'menu', description: 'Bảng điều khiển dòng tiền VCB' },
        { command: 'homnay', description: 'Thực dương & giao dịch hôm nay' },
        { command: 'homqua', description: 'Báo cáo dòng tiền hôm qua' },
        { command: '7ngay', description: 'Báo cáo 7 ngày gần nhất' },
        { command: 'thangnay', description: 'Báo cáo tháng này' },
        { command: 'dongbo', description: 'Quét Gmail Vietcombank ngay' },
        { command: 'chi', description: 'Ghi nhanh tiền ra (/chi 150k Noi dung)' },
        { command: 'giaodich', description: 'Quản lý & loại trừ giao dịch' },
        { command: 'tukhoa', description: 'Từ khóa tự động loại trừ' },
        { command: 'baocao', description: 'Gửi thử báo cáo tổng kết' },
        { command: 'caidat', description: 'Cài đặt thông báo & cron' },
      ]);
    } catch (err) {
      console.error('[TelegramBot] Could not set commands:', err.message);
    }
  }

  return {
    bot,
    sendInstantAlert,
    sendDailyReport,
    registerBotCommands,
  };
}

module.exports = { createTelegramBot };
