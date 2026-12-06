// 日期 / 教学周计算工具

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDate(input) {
  if (!input && input !== 0) return null;
  if (input instanceof Date) {
    if (isNaN(input.getTime())) return null;
    return new Date(input.getFullYear(), input.getMonth(), input.getDate());
  }
  // 兼容 "2026-09-07" 和 "2026-09-07 00:00:00" 两种上游格式
  const matched = String(input).match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(year, month - 1, day);
}

function formatDate(d) {
  if (!d) return '';
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt.getTime())) return '';
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

// 星期 1-7
function todayWeekday() {
  return ((new Date().getDay() + 6) % 7) + 1;
}

function weekdayCn(n) {
  return ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][Number(n) - 1] || '';
}

// 按学期 startDate 本地推算当前教学周（getWeekOfTeaching 失败时的兜底）
function computeWeekIndex(startDateStr, now) {
  const start = parseDate(startDateStr);
  if (!start) return null;
  const base = now instanceof Date ? now : new Date();
  const dayDiff = Math.floor((base.getTime() - start.getTime()) / (24 * 3600 * 1000));
  if (dayDiff < 0) return 1;
  return Math.floor(dayDiff / 7) + 1;
}

// 节次时间表（上午 1-4 节 / 下午 5-8 节 / 晚上 9-12 节，按学校作息近似校准）
const UNIT_TIMES = [
  { unit: 1, start: '08:00', end: '08:45' },
  { unit: 2, start: '08:55', end: '09:40' },
  { unit: 3, start: '10:00', end: '10:45' },
  { unit: 4, start: '10:55', end: '11:40' },
  { unit: 5, start: '14:00', end: '14:45' },
  { unit: 6, start: '14:55', end: '15:40' },
  { unit: 7, start: '16:00', end: '16:45' },
  { unit: 8, start: '16:55', end: '17:40' },
  { unit: 9, start: '19:00', end: '19:45' },
  { unit: 10, start: '19:55', end: '20:40' },
  { unit: 11, start: '20:50', end: '21:35' },
  { unit: 12, start: '21:45', end: '22:30' },
];

function unitTime(unit) {
  return UNIT_TIMES.find((t) => t.unit === Number(unit)) || null;
}

function unitStartLabel(unit) {
  const t = unitTime(unit);
  return t ? t.start : '';
}

// 距今天 HH:mm 还有多少分钟（负数表示已过）
function minutesUntil(timeStr) {
  if (!timeStr) return null;
  const [h, m] = String(timeStr).split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / 60000);
}

// 相对时间：刚刚 / X 分钟前 / X 小时前 / X 天前
function formatRelative(ts) {
  if (!ts) return '';
  const t = typeof ts === 'number' ? ts : new Date(ts).getTime();
  if (isNaN(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
  return Math.floor(diff / 86400000) + ' 天前';
}

// 所在周的周一（本地时间，0 点）
function getMonday(input) {
  let d = input instanceof Date
    ? new Date(input.getFullYear(), input.getMonth(), input.getDate())
    : parseDate(input);
  if (!d) {
    const now = new Date();
    d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const wd = d.getDay();
  const offset = wd === 0 ? 6 : wd - 1;
  d.setDate(d.getDate() - offset);
  return d;
}

// MM/DD，课表日期栏用
function formatMonthDay(input) {
  const d = input instanceof Date ? input : parseDate(input);
  if (!d) return '';
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

function isSameDay(a, b) {
  const da = a instanceof Date ? a : parseDate(a);
  const db = b instanceof Date ? b : parseDate(b);
  if (!da || !db) return false;
  return da.getFullYear() === db.getFullYear()
    && da.getMonth() === db.getMonth()
    && da.getDate() === db.getDate();
}

// 第 N 周日期范围：11/30 - 12/06
function getWeekRangeLabel(week, startDate) {
  if (!startDate) return '';
  const monday = getMonday(startDate);
  const first = new Date(monday.getTime() + (Number(week) - 1) * 7 * 86400000);
  const last = new Date(first.getTime() + 6 * 86400000);
  return `${formatMonthDay(first)} - ${formatMonthDay(last)}`;
}

// 今天/明天这种“12月03日 周四”标签
function formatDayLabel(input) {
  const d = input instanceof Date ? input : parseDate(input);
  if (!d) return '';
  return `${d.getMonth() + 1}月${pad(d.getDate())}日 ${weekdayCn(((d.getDay() + 6) % 7) + 1)}`;
}

function timeToMinutes(input) {
  if (input == null || input === '') return null;
  const m = String(input).match(/(\d{1,2}):(\d{2})/);
  if (m) {
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h <= 23 && mi <= 59) return h * 60 + mi;
  }
  const digits = String(input).replace(/\D/g, '');
  if (digits.length === 4) {
    const h = Number(digits.slice(0, 2));
    const mi = Number(digits.slice(2));
    if (h <= 23 && mi <= 59) return h * 60 + mi;
  }
  return null;
}

module.exports = {
  todayStr,
  parseDate,
  formatDate,
  todayWeekday,
  weekdayCn,
  computeWeekIndex,
  UNIT_TIMES,
  unitTime,
  unitStartLabel,
  minutesUntil,
  formatRelative,
  getMonday,
  formatMonthDay,
  isSameDay,
  getWeekRangeLabel,
  formatDayLabel,
  timeToMinutes,
};
