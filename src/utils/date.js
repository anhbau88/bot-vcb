const APP_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toVnDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  const shifted = new Date(d.getTime() + VN_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

function addDaysToDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function enumerateDateKeys(startKey, endKey) {
  const keys = [];
  let cursor = startKey;
  let guard = 0;
  while (cursor <= endKey && guard < 400) {
    keys.push(cursor);
    cursor = addDaysToDateKey(cursor, 1);
    guard += 1;
  }
  return keys;
}

function resolveDateRange(preset, customStart, customEnd, now = new Date()) {
  const todayKey = toVnDateKey(now);
  let startKey = todayKey;
  let endKey = todayKey;

  if (preset === 'yesterday') {
    startKey = addDaysToDateKey(todayKey, -1);
    endKey = startKey;
  } else if (preset === '7d') {
    startKey = addDaysToDateKey(todayKey, -6);
    endKey = todayKey;
  } else if (preset === 'month') {
    const [y, m] = todayKey.split('-');
    startKey = `${y}-${m}-01`;
    endKey = todayKey;
  } else if (preset === 'custom') {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    startKey = customStart && re.test(customStart) ? customStart : todayKey;
    endKey = customEnd && re.test(customEnd) ? customEnd : todayKey;
    if (startKey > endKey) {
      const tmp = startKey;
      startKey = endKey;
      endKey = tmp;
    }
  }

  return { preset: preset || 'today', startKey, endKey };
}

function makeVnDate(year, month, day, hour = 0, minute = 0, second = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0) - VN_OFFSET_MS);
}

function formatVnDateTime(isoOrDate) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  const shifted = new Date(d.getTime() + VN_OFFSET_MS);
  return `${pad2(shifted.getUTCDate())}/${pad2(shifted.getUTCMonth() + 1)}/${shifted.getUTCFullYear()} ${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

function formatVnDateShort(dateKey) {
  const [, m, d] = dateKey.split('-');
  return `${d}/${m}`;
}

function formatVnDateFull(dateKey) {
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
}

module.exports = {
  APP_TIMEZONE,
  toVnDateKey,
  addDaysToDateKey,
  enumerateDateKeys,
  resolveDateRange,
  makeVnDate,
  formatVnDateTime,
  formatVnDateShort,
  formatVnDateFull,
};
