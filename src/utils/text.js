function normalizeVietnamese(input) {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function matchExcludeKeyword(text, keywords) {
  if (!text || !Array.isArray(keywords) || keywords.length === 0) return null;
  const normalizedText = normalizeVietnamese(text);
  for (const rawKw of keywords) {
    const kw = String(rawKw || '').trim();
    if (!kw) continue;
    const normKw = normalizeVietnamese(kw);
    if (normKw && normalizedText.includes(normKw)) {
      return kw;
    }
  }
  return null;
}

function parseKeywordsList(raw) {
  if (!raw || !String(raw).trim()) {
    return ['cho vay', 'muon tien', 'tra no', 'noi bo'];
  }
  const str = String(raw).trim();
  if (str.startsWith('[')) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) {
        return arr.map((x) => String(x).trim()).filter(Boolean);
      }
    } catch {
      // fall back to comma split
    }
  }
  return str
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function formatVnd(amount, options = {}) {
  const num = Number(amount) || 0;
  const absFormatted = new Intl.NumberFormat('vi-VN').format(Math.abs(Math.round(num)));
  if (options.showSign) {
    if (num > 0) return `+${absFormatted} ₫`;
    if (num < 0) return `-${absFormatted} ₫`;
    return '0 ₫';
  }
  return num < 0 ? `-${absFormatted} ₫` : `${absFormatted} ₫`;
}

function escapeHtml(input) {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function maskSecret(val) {
  const s = String(val || '');
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 3)}••••••${s.slice(-3)}`;
}

module.exports = {
  normalizeVietnamese,
  matchExcludeKeyword,
  parseKeywordsList,
  formatVnd,
  escapeHtml,
  maskSecret,
};
