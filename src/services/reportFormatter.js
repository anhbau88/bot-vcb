const { formatVnDateFull, formatVnDateTime } = require('../utils/date');
const { escapeHtml, formatVnd } = require('../utils/text');

function buildDailyReportHtml(dateKey, summary, isTest = false) {
  const dateLabel = formatVnDateFull(dateKey);
  const netEmoji = summary.netCashflow >= 0 ? '🟢' : '🔴';
  const netText = formatVnd(summary.netCashflow, { showSign: true });
  const tag = isTest ? ' 🧪 <i>(Gửi thử)</i>' : '';

  return [
    `<b>📊 BÁO CÁO DÒNG TIỀN VIETCOMBANK</b>${tag}`,
    `📅 Ngày: <b>${escapeHtml(dateLabel)}</b>`,
    `━━━━━━━━━━━━━━━━━━`,
    `⬆️ Tổng thu hợp lệ: <b>${escapeHtml(formatVnd(summary.totalIncome))}</b> (${summary.incomeCount} GD)`,
    `⬇️ Tổng chi hợp lệ: <b>${escapeHtml(formatVnd(summary.totalExpense))}</b> (${summary.expenseCount} GD)`,
    `🔸 Đã loại trừ (vay/mượn): <b>${escapeHtml(formatVnd(summary.totalExcluded))}</b> (${summary.excludedCount} GD)`,
    `━━━━━━━━━━━━━━━━━━`,
    `${netEmoji} <b>THỰC DƯƠNG HÔM NAY: ${escapeHtml(netText)}</b>`,
    `🧾 Tổng số giao dịch: <b>${summary.totalCount}</b>`,
  ].join('\n');
}

function buildRangeSummaryHtml(title, startKey, endKey, summary, transactions = []) {
  const rangeText =
    startKey === endKey
      ? `Ngày ${formatVnDateFull(startKey)}`
      : `${formatVnDateFull(startKey)} – ${formatVnDateFull(endKey)}`;
  const netEmoji = summary.netCashflow >= 0 ? '🟢' : '🔴';

  const lines = [
    `<b>📊 ${escapeHtml(title)}</b>`,
    `📅 <i>${escapeHtml(rangeText)}</i>`,
    `━━━━━━━━━━━━━━━━━━`,
    `${netEmoji} <b>Thực dương: ${escapeHtml(formatVnd(summary.netCashflow, { showSign: true }))}</b>`,
    `⬆️ Tổng tiền vào: <b>${escapeHtml(formatVnd(summary.totalIncome))}</b> (${summary.incomeCount} GD)`,
    `⬇️ Tổng tiền ra: <b>${escapeHtml(formatVnd(summary.totalExpense))}</b> (${summary.expenseCount} GD)`,
    `🔸 Đã loại trừ: <b>${escapeHtml(formatVnd(summary.totalExcluded))}</b> (${summary.excludedCount} GD)`,
  ];

  if (transactions.length > 0) {
    lines.push(`━━━━━━━━━━━━━━━━━━`);
    lines.push(`<b>🧾 Giao dịch mới nhất:</b>`);
    const top = transactions.slice(0, 6);
    for (const tx of top) {
      const signAmt = formatVnd(tx.type === 'INCOME' ? tx.amount : -tx.amount, { showSign: true });
      const icon = tx.isExcluded ? '🔸' : tx.type === 'INCOME' ? '💚' : '🔻';
      const shortDesc =
        tx.description.length > 48 ? `${tx.description.slice(0, 48)}…` : tx.description;
      const exclNote = tx.isExcluded ? ' <i>[Loại trừ]</i>' : '';
      lines.push(
        `${icon} <b>${escapeHtml(signAmt)}</b> • ${escapeHtml(formatVnDateTime(tx.transactionDate).slice(0, 16))}${exclNote}\n    <i>${escapeHtml(shortDesc)}</i>`
      );
    }
    if (transactions.length > 6) {
      lines.push(`<i>... và ${transactions.length - 6} giao dịch khác.</i>`);
    }
  } else {
    lines.push(`\n<i>Chưa có giao dịch nào trong khoảng thời gian này.</i>`);
  }

  return lines.join('\n');
}

function buildInstantTxHtml(tx, daySummary) {
  const isIncome = tx.type === 'INCOME';
  const header = isIncome ? '💚 TIỀN VÀO VIETCOMBANK' : '🔻 TIỀN RA VIETCOMBANK';
  const signedAmount = formatVnd(isIncome ? tx.amount : -tx.amount, { showSign: true });
  const netIcon = daySummary.netCashflow >= 0 ? '🟢' : '🔴';

  const lines = [
    `<b>${header}: ${escapeHtml(signedAmount)}</b>`,
    `🕒 Thời gian: ${escapeHtml(formatVnDateTime(tx.transactionDate))}`,
    `📝 Nội dung: ${escapeHtml(tx.description)}`,
  ];

  if (tx.accountNumber) {
    lines.push(`🏦 Tài khoản: <code>${escapeHtml(tx.accountNumber)}</code>`);
  }

  if (tx.isExcluded) {
    lines.push(
      `⚠️ <i>Đang loại trừ (${escapeHtml(tx.excludedReason || 'Vay/mượn')}) — không tính vào Thực dương</i>`
    );
  }

  lines.push(
    `━━━━━━━━━━━━━━━━━━`,
    `${netIcon} Thực dương tạm tính ngày ${escapeHtml(formatVnDateFull(tx.dateKey))}: <b>${escapeHtml(formatVnd(daySummary.netCashflow, { showSign: true }))}</b>`
  );

  return lines.join('\n');
}

module.exports = {
  buildDailyReportHtml,
  buildRangeSummaryHtml,
  buildInstantTxHtml,
};
