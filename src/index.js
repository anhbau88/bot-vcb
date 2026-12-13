const config = require('./config');
const db = require('./db/database');
const { createTelegramBot } = require('./bot/telegramBot');
const { configureScheduler, reloadScheduler } = require('./services/scheduler');
const { syncGmailTransactions } = require('./services/gmailSync');
const { restoreStateFromGmail } = require('./services/gmailBackup');
const { createWebServer } = require('./server/webServer');

async function bootstrap() {
  if (!config.BOT_TOKEN) {
    console.error('❌ Lỗi: Thiếu BOT_TOKEN trong biến môi trường!');
    process.exit(1);
  }

  const { bot, sendInstantAlert, sendDailyReport, registerBotCommands } = createTelegramBot({
    onReloadCron: reloadScheduler,
  });

  // 1. Start HTTP Server (Healthcheck + Embedded Dark Mode Web Dashboard) immediately for Render
  const server = createWebServer({
    onSendInstantAlert: sendInstantAlert,
    onSendDailyReport: sendDailyReport,
  });

  server.listen(config.PORT, () => {
    console.log(`🌐 Web Dashboard & Healthcheck sẵn sàng tại cổng ${config.PORT}`);
  });

  // 2. Configure 24/7 node-cron jobs (Gmail IMAP polling + 23:00 Daily Telegram Report in Asia/Ho_Chi_Minh)
  configureScheduler({
    onNewTransaction: sendInstantAlert,
    onDailyReport: sendDailyReport,
  });

  // 3. Initial boot recovery:
  //    (a) Restore manual incomes, SMS rows, exclude overrides & settings from Gmail Backup Vault
  //    (b) Silent backfill sync of last 30 days of Vietcombank emails (no spam!)
  const settings = db.getAllSettings();
  if (settings.gmailUser && settings.gmailAppPassword) {
    setTimeout(async () => {
      console.log('☁️ Đang khôi phục dữ liệu sao lưu từ Gmail (VCB-Cashflow-Backup)...');
      const restoreRes = await restoreStateFromGmail();
      if (restoreRes.restored) {
        reloadScheduler();
        console.log(
          `[BootRestore] Đã khôi phục ${restoreRes.restoredManual} GD nhập tay/SMS và ${restoreRes.restoredOverrides} trạng thái Loại trừ.`
        );
      }
      console.log('🔄 Chạy đồng bộ nền khởi tạo (30 ngày gần nhất, không spam tin nhắn cũ)...');
      const res = await syncGmailTransactions({
        source: 'BOOT_BACKFILL',
        notifyInstant: false,
      });
      console.log(`[BootSync] ${res.message}`);
    }, 2000);
  } else {
    console.warn('⚠️ Chưa cấu hình GMAIL_USER / GMAIL_APP_PASSWORD — chưa thể tự động quét email.');
  }

  // 4. Keep-Alive Ping for Render Free Tier (every 9 minutes)
  if (config.RENDER_EXTERNAL_URL && config.RENDER_EXTERNAL_URL.startsWith('https://')) {
    const healthUrl = `${config.RENDER_EXTERNAL_URL}/health`;
    setInterval(() => {
      fetch(healthUrl)
        .then((r) => {
          if (r.ok) console.log(`[Keep-Alive] Ping OK -> ${healthUrl}`);
        })
        .catch((err) => console.error('[Keep-Alive] Ping error:', err.message));
    }, 9 * 60 * 1000);
  }

  // 5. Start Telegram Long-Polling Bot
  if (!config.DISABLE_POLLING) {
    await registerBotCommands();
    console.log('⏳ Đang kết nối Telegram Bot...');
    bot.start({
      onStart: (botInfo) => {
        console.log('======================================================');
        console.log(`🚀 VCB CASHFLOW TELEGRAM BOT ĐANG HOẠT ĐỘNG 24/7!`);
        console.log(`🤖 Bot: @${botInfo.username} | Admin ID: ${config.ADMIN_ID}`);
        console.log(`📧 Gmail IMAP: ${settings.gmailUser || '(Chưa cấu hình)'}`);
        console.log(`🕚 Báo cáo cuối ngày: ${settings.dailyReportTime} (Asia/Ho_Chi_Minh)`);
        console.log(`🌐 Dashboard URL: ${config.RENDER_EXTERNAL_URL}`);
        console.log('======================================================');
      },
    });
  } else {
    console.log('ℹ️ DISABLE_POLLING=true — chỉ chạy Web Dashboard & Cron (không polling Telegram).');
  }
}

bootstrap().catch((err) => {
  console.error('❌ Lỗi khởi động hệ thống:', err);
  process.exit(1);
});
