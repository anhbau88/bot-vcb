const { makeVnDate } = require('./date');

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(tr|p|div|li|br|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/td>/gi, ' : ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseVndAmountString(raw) {
  const cleaned = String(raw || '').trim().replace(/\s+/g, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(normalized)) {
    normalized = normalized.replace(/\.\d{1,2}$/, '');
  } else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(normalized)) {
    normalized = normalized.replace(/,\d{1,2}$/, '');
  } else if (/^\d+\.\d{2}$/.test(normalized) && !/^\d{1,3}\.\d{3}$/.test(normalized)) {
    normalized = normalized.replace(/\.\d{2}$/, '');
  }

  const digitsOnly = normalized.replace(/[.,]/g, '');
  if (!/^\d+$/.test(digitsOnly)) return null;

  const value = parseInt(digitsOnly, 10);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function extractTransactionDate(text, fallbackDate) {
  // 0. HH:mm(:ss)? <Vietnamese weekday> DD/MM/YYYY (e.g. "16:05 Chủ Nhật 13/12/2026")
  const timeWeekdayDmy = text.match(
    /(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(?:ch[ủu]\s+nh[ậa]t|th[ứu]\s+(?:hai|ba|t[ưu]|n[ăa]m|s[áa]u|b[ảa]y|[2-7])|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)[,\s]+(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/i
  );
  if (timeWeekdayDmy) {
    const hour = Number(timeWeekdayDmy[1]);
    const minute = Number(timeWeekdayDmy[2]);
    const second = timeWeekdayDmy[3] ? Number(timeWeekdayDmy[3]) : 0;
    const day = Number(timeWeekdayDmy[4]);
    const month = Number(timeWeekdayDmy[5]);
    const year = Number(timeWeekdayDmy[6]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return makeVnDate(year, month, day, hour, minute, second);
    }
  }

  // 1. DD/MM/YYYY HH:mm(:ss)? or DD-MM-YYYY HH:mm(:ss)? or DD/MM/YY HH:mm(:ss)?
  const dmyTime = text.match(
    /(?:l[úu]c|ng[àa]y(?:\s*,?\s*gi[ờo])?(?:\s+giao\s+d[ịi]ch)?|th[ờo]i\s+gian|trans\.?\s*date(?:,\s*time)?|transaction\s+date|date|time)?[^\d\n]{0,20}(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:[\s,T]+(?:l[úu]c\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i
  );
  if (dmyTime) {
    const day = Number(dmyTime[1]);
    const month = Number(dmyTime[2]);
    let year = Number(dmyTime[3]);
    if (year < 100) year += 2000;
    const hour = dmyTime[4] ? Number(dmyTime[4]) : 0;
    const minute = dmyTime[5] ? Number(dmyTime[5]) : 0;
    const second = dmyTime[6] ? Number(dmyTime[6]) : 0;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return makeVnDate(year, month, day, hour, minute, second);
    }
  }

  // 2. HH:mm(:ss)? DD/MM/YYYY
  const timeDmy = text.match(
    /(\d{1,2}):(\d{2})(?::(\d{2}))?[\s,]+(?:ng[àa]y\s+)?(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/i
  );
  if (timeDmy) {
    const hour = Number(timeDmy[1]);
    const minute = Number(timeDmy[2]);
    const second = timeDmy[3] ? Number(timeDmy[3]) : 0;
    const day = Number(timeDmy[4]);
    const month = Number(timeDmy[5]);
    const year = Number(timeDmy[6]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return makeVnDate(year, month, day, hour, minute, second);
    }
  }

  // 3. YYYY-MM-DD HH:mm(:ss)?
  const ymdTime = text.match(/(\d{4})-(\d{2})-(\d{2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (ymdTime) {
    const year = Number(ymdTime[1]);
    const month = Number(ymdTime[2]);
    const day = Number(ymdTime[3]);
    const hour = ymdTime[4] ? Number(ymdTime[4]) : 0;
    const minute = ymdTime[5] ? Number(ymdTime[5]) : 0;
    const second = ymdTime[6] ? Number(ymdTime[6]) : 0;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return makeVnDate(year, month, day, hour, minute, second);
    }
  }

  return fallbackDate && !Number.isNaN(new Date(fallbackDate).getTime())
    ? new Date(fallbackDate)
    : new Date();
}

function parseVcbPaymentReceipt(body, subject, fallbackDate) {
  const isReceipt =
    /bi[êe]n\s+lai\s+chuy[ểe]n\s+ti[ềe]n|payment\s+receipt/i.test(subject) ||
    /bi[êe]n\s+lai\s+chuy[ểe]n\s+ti[ềe]n[\s\S]{0,60}payment\s+receipt/i.test(body);
  if (!isReceipt) return null;

  const amountMatch = body.match(
    /S[ốo]\s+ti[ềe]n(?!\s+ph[íi])\s*[:\/]?\s*(?:Amount)?\s*[:\-]?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)\s*(?:VND|VNĐ|đ)\b/i
  );
  if (!amountMatch) return null;
  const amount = parseVndAmountString(amountMatch[1]);
  if (!amount) return null;

  const transactionDate = extractTransactionDate(body, fallbackDate);

  const debitAccMatch = body.match(
    /(?:T[àa]i\s+kho[ảa]n\s+ngu[ồo]n|Debit\s+Account)\s*[:\-]?\s*(?:Debit\s+Account\s*)?([0-9*xX]{6,20})/i
  );
  const accountNumber = debitAccMatch ? debitAccMatch[1].trim() : null;

  const beneficiaryMatch = body.match(
    /Beneficiary\s+Name\s*[:\-]?\s*([^\n\r]+?)(?=\s+T[êe]n\s+ng[âa]n\s+h[àa]ng|\s+Beneficiary\s+Bank|\s+S[ốo]\s+ti[ềe]n|\r|\n|$)/i
  );
  const beneficiary = beneficiaryMatch ? beneficiaryMatch[1].replace(/\s+/g, ' ').trim() : '';

  const detailsMatch = body.match(
    /Details\s+of\s+Payment\s*[:\-]?\s*([\s\S]{1,320}?)(?=\r?\n\s*\r?\n|C[áa]m\s+[ơo]n\s+Qu[ýy]\s+kh[áa]ch|Thank\s+you\s+for\s+banking|$)/i
  );
  const rawDetails = detailsMatch ? detailsMatch[1].replace(/\s+/g, ' ').trim() : '';

  let description = rawDetails;
  if (beneficiary && rawDetails) {
    description = `${beneficiary} — ${rawDetails}`;
  } else if (beneficiary) {
    description = `Chuyển tiền tới ${beneficiary}`;
  } else if (!description) {
    description = 'Chuyển tiền qua tài khoản VCB Digibank';
  }

  return {
    type: 'EXPENSE',
    amount,
    transactionDate,
    description: description.slice(0, 260),
    accountNumber,
    balanceAfter: null,
  };
}

function parseVcbCardNotification(body, subject, fallbackDate) {
  const isCard =
    /th[ôo]ng\s+b[áa]o\s+giao\s+d[ịi]ch\s+th[ẻe]|card\s+transaction\s+notification/i.test(
      `${subject}\n${body}`
    );
  if (!isCard) return null;

  if (/kh[ôo]ng\s+th[àa]nh\s+c[ôo]ng|th[ấa]t\s+b[ạa]i|failed|declined/i.test(body)) {
    return null;
  }

  const amountMatch = body.match(
    /Transaction\s+Amount\s*[:\-]?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)\s*(?:VND|VNĐ|đ)\b/i
  );
  if (!amountMatch) return null;
  const amount = parseVndAmountString(amountMatch[1]);
  if (!amount) return null;

  const transactionDate = extractTransactionDate(body, fallbackDate);

  const accMatch = body.match(
    /(?:Debit\s+Account|T[àa]i\s+kho[ảa]n\s+tr[íi]ch\s+n[ợo])\s*[:\-]?\s*([0-9*xX]{6,20})/i
  );
  const accountNumber = accMatch ? accMatch[1].trim() : null;

  const merchantMatch = body.match(
    /(?:S[ửu]\s+d[ụu]ng\s+t[ạa]i\s*\n?\s*At|\bAt)\s*[:\-]?\s*([^\n\r]+?)(?=\s+S[ốo]\s+ti[ềe]n|\s+Transaction\s+Amount|\r|\n|$)/i
  );
  const merchant = merchantMatch ? merchantMatch[1].replace(/\s+/g, ' ').trim() : '';

  return {
    type: 'EXPENSE',
    amount,
    transactionDate,
    description: (merchant ? `Giao dịch thẻ tại ${merchant}` : 'Giao dịch thẻ Vietcombank').slice(
      0,
      260
    ),
    accountNumber,
    balanceAfter: null,
  };
}

function extractAmountAndType(text) {
  const signedWithCurrency = text.match(
    /([+-])\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)\s*(?:VND|VNĐ|đồng|đ)\b/i
  );
  if (signedWithCurrency) {
    const amount = parseVndAmountString(signedWithCurrency[2]);
    if (amount) {
      return { type: signedWithCurrency[1] === '+' ? 'INCOME' : 'EXPENSE', amount };
    }
  }

  const creditMatch = text.match(
    /(?:s[ốo]\s+ti[ềe]n\s+ghi\s+c[óo]|ghi\s+c[óo]|ti[ềe]n\s+v[àa]o|credit(?:\s+amount)?)\s*[:\-]?\s*\+?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)\s*(?:VND|VNĐ|đ)?/i
  );
  if (creditMatch) {
    const amount = parseVndAmountString(creditMatch[1]);
    if (amount) return { type: 'INCOME', amount };
  }

  const debitMatch = text.match(
    /(?:s[ốo]\s+ti[ềe]n\s+ghi\s+n[ợo]|ghi\s+n[ợo]|ti[ềe]n\s+ra|debit(?:\s+amount)?)\s*[:\-]?\s*-?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)\s*(?:VND|VNĐ|đ)?/i
  );
  if (debitMatch) {
    const amount = parseVndAmountString(debitMatch[1]);
    if (amount) return { type: 'EXPENSE', amount };
  }

  const labeledAmount = text.match(
    /(?:s[ốo]\s+ti[ềe]n(?:\s+giao\s+d[ịi]ch)?|bi[ếe]n\s+[đd][ộo]ng|thay\s+[đd][ổo]i|transaction\s+amount|amount)\s*(?:\/\s*[^:\n]+)?\s*[:\-]?\s*([+-])\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)/i
  );
  if (labeledAmount) {
    const amount = parseVndAmountString(labeledAmount[2]);
    if (amount) {
      return { type: labeledAmount[1] === '+' ? 'INCOME' : 'EXPENSE', amount };
    }
  }

  const smsStyle = text.match(
    /(?:TK|t[àa]i\s+kho[ảa]n)[^\n]{0,30}?([+-])\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,})\b/i
  );
  if (smsStyle) {
    const amount = parseVndAmountString(smsStyle[2]);
    if (amount) {
      return { type: smsStyle[1] === '+' ? 'INCOME' : 'EXPENSE', amount };
    }
  }

  return null;
}

function extractBalanceAfter(text) {
  const m = text.match(
    /(?:s[ốo]\s+d[ưư]\s+(?:hi[ệe]n\s+t[ạa]i|kh[ảa]\s+d[ụu]ng|m[ớo]i|cu[ốo]i)?|available\s+balance|current\s+balance|\bSD\b(?!\s*TK))\s*(?:\/\s*[^:\n]+)?\s*[:\-]?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+)\s*(?:VND|VNĐ|đ)?/i
  );
  return m ? parseVndAmountString(m[1]) : null;
}

function extractAccountNumber(text) {
  const m = text.match(
    /(?:s[ốo]\s+t[àa]i\s+kho[ảa]n|t[àa]i\s+kho[ảa]n|account(?:\s+number)?|\bTK(?:\s+VCB)?)\s*(?:\/\s*[^:\n]+)?\s*[:\-]?\s*([0-9*xX]{6,20})/i
  );
  return m ? m[1].trim() : null;
}

function extractDescription(text, subject) {
  const patterns = [
    /(?:n[ộo]i\s+dung(?:\s+giao\s+d[ịi]ch|\s+chuy[ểe]n\s+kho[ảa]n|\s+chuy[ểe]n\s+ti[ềe]n)?|di[ễe]n\s+gi[ảa]i|remarks?|description|content|details\s+of\s+payment|chi\s+ti[ếe]t\s+giao\s+d[ịi]ch|\bND)\s*(?:\/\s*[^:\n]+)?\s*[:\-]\s*([^\n\r]{2,300})/i,
    /\bRef\s*[:.]?\s*([^\n\r]{2,300})/i,
    /(?:s[ốo]\s+d[ưư](?:\s+hi[ệe]n\s+t[ạa]i)?|\bSD)\s*[:\-]?\s*[\d.,]+\s*(?:VND|VNĐ|đ)\.?\s+([^\n\r]{3,300})/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const cleaned = m[1].replace(/\s+/g, ' ').replace(/^[:\-\s.]+/, '').trim();
      if (cleaned.length >= 2) return cleaned.slice(0, 260);
    }
  }
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine ? singleLine.slice(0, 180) : subject || 'Giao dịch Vietcombank';
}

function parseVietcombankEmail({ subject = '', text = '', html = '', date }) {
  const cleanSubject = String(subject || '').trim();
  if (/^\s*\[(QC|TB|AD)\]|VCB\s+LOYALTY|ưu\s+đãi|hoàn\s+tiền|khuyến\s+m[ãa]i/i.test(cleanSubject)) {
    return null;
  }

  const rawBody = text && String(text).trim()
    ? String(text).trim()
    : html
      ? htmlToPlainText(html)
      : '';
  const combined = `${cleanSubject}\n${rawBody}`.trim();
  if (!combined) return null;

  const receipt = parseVcbPaymentReceipt(rawBody || combined, cleanSubject, date);
  if (receipt) return receipt;

  const card = parseVcbCardNotification(rawBody || combined, cleanSubject, date);
  if (card) return card;

  const amt = extractAmountAndType(rawBody) || extractAmountAndType(combined);
  if (!amt) return null;

  return {
    type: amt.type,
    amount: amt.amount,
    transactionDate: extractTransactionDate(rawBody || combined, date),
    description: extractDescription(rawBody || combined, cleanSubject),
    accountNumber: extractAccountNumber(rawBody || combined),
    balanceAfter: extractBalanceAfter(rawBody || combined),
  };
}

/**
 * Parses quick Vietnamese money text into an INCOME amount + optional description.
 * Supports: "500000", "500.000", "500,000", "500k", "5tr", "5.5tr", "5,5tr", "1tr5",
 * "500k Khach chuyen", "+2tr Thanh toan hop dong", "1,200,000 VND tien hang".
 * Rejects numbers < 1000 VND to prevent accidental single-digit typos.
 */
function parseQuickIncomeInput(rawText) {
  const input = String(rawText || '').trim();
  if (!input || input.startsWith('/') || input.startsWith('-')) return null;

  // Pattern A: shorthand like "1tr5", "2tr25", "5tr500"
  const trCompact = input.match(/^\+?\s*(\d{1,4})\s*(?:tr|tri[ệe]u)\s*(\d{1,3})\b(?:\s*(?:vnd|vnđ|đ|d)\b)?(?:\s+([\s\S]+))?$/i);
  if (trCompact) {
    const whole = parseInt(trCompact[1], 10);
    const fracStr = trCompact[2];
    const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
    const amount = Math.round((whole + frac) * 1_000_000);
    if (amount >= 1000) {
      return {
        amount,
        description: (trCompact[3] || '').trim() || 'Tiền vào (nhập nhanh)',
      };
    }
  }

  // Pattern B: unit multiplier ("500k", "5.5tr", "2,5m", "150 nghìn")
  const withUnit = input.match(
    /^\+?\s*(\d+(?:[.,]\d{1,3})?)\s*(k|ng[àa]n|ngh[ìi]n|tr|tri[ệe]u|m|t[ỷy])\b(?:\s*(?:vnd|vnđ|đ|d)\b)?(?:\s+([\s\S]+))?$/i
  );
  if (withUnit) {
    const numVal = parseFloat(withUnit[1].replace(',', '.'));
    const unit = withUnit[2].toLowerCase();
    let mult = 1;
    if (unit === 'k' || unit.startsWith('ng')) mult = 1_000;
    else if (unit === 'tr' || unit.startsWith('tri') || unit === 'm') mult = 1_000_000;
    else if (unit.startsWith('t')) mult = 1_000_000_000;

    const amount = Math.round(numVal * mult);
    if (Number.isFinite(amount) && amount >= 1000) {
      return {
        amount,
        description: (withUnit[3] || '').trim() || 'Tiền vào (nhập nhanh)',
      };
    }
  }

  // Pattern C: plain VND integer ("500000", "5.000.000", "5,000,000", "500000d", "500,000 VND")
  const plain = input.match(
    /^\+?\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,12})(?:\s*(?:vnd|vnđ|đồng|đ|d))?(?:\s+([\s\S]+))?$/i
  );
  if (plain) {
    const amount = parseVndAmountString(plain[1]);
    if (amount && amount >= 1000) {
      return {
        amount,
        description: (plain[2] || '').trim() || 'Tiền vào (nhập nhanh)',
      };
    }
  }

  return null;
}

module.exports = {
  htmlToPlainText,
  parseVndAmountString,
  extractTransactionDate,
  parseVietcombankEmail,
  parseQuickIncomeInput,
};
