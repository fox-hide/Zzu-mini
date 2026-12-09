// 统一快照管理：先读本地缓存秒开渲染，再后台静默刷新；离线快照兜底。
const cache = require('../utils/cache');
const request = require('../utils/request');
const dateUtil = require('../utils/date');
const { ApiError } = require('../utils/errors');
const { isMockEnabled, MOCK_ENERGY, MOCK_TASKS } = require('../utils/mock');

// 云函数调用失败的提示：按错误类型区分「未部署 / 超时 / 网络」，原始 errMsg 只进 detail
function cloudCallErrorMessage(errMsg) {
  const text = String(errMsg || '');
  if (/timeout|timed out|超时/i.test(text)) return '电费查询超时，请稍后重试';
  if (/not found|not exist|env|function.*not|未部署|-501000|FUNCTION_NOT_FOUND/i.test(text)) {
    return '云函数 zzuEnergy 未部署或环境未配置，请检查云开发设置';
  }
  if (/network|fail|离线|断网/i.test(text)) return '网络连接失败，请检查网络后重试';
  return '电费查询失败，请确认已部署 zzuEnergy 并配置云开发环境';
}

const JWXT = request.DOMAINS.jwxt;
const INFO = request.DOMAINS.info;

const TTL = {
  term: 24 * 3600 * 1000,
  timetable: 24 * 3600 * 1000,
  energy: 15 * 60 * 1000,
  card: 60 * 60 * 1000,
  grades: 24 * 3600 * 1000,
  exams: 6 * 3600 * 1000,
  catalog: 7 * 24 * 3600 * 1000,
  rooms: 10 * 60 * 1000,
};

function readSnapshot(key) {
  return cache.readCache(key);
}

function writeSnapshot(key, data, ttlMs) {
  return cache.writeCache(key, data, ttlMs);
}

function normalizeTerm(d) {
  if (!d) return null;
  return {
    id: d.id,
    name: d.nameZh || d.name || d.semesterName || '',
    startDate: dateUtil.formatDate(dateUtil.parseDate(d.startDate || d.beginDate)),
    endDate: dateUtil.formatDate(dateUtil.parseDate(d.endDate)),
  };
}

async function fetchTerm() {
  const data = await request.get(`${JWXT}/eams-micro-server/api/v1/semester/current-semester`);
  const term = normalizeTerm(data);
  if (term) writeSnapshot('term', term, TTL.term);
  return term;
}

// 优先 getWeekOfTeaching；失败按学期 startDate 本地推算
async function fetchWeek(term) {
  try {
    const today = dateUtil.todayStr();
    const res = await request.get(
      `${INFO}/portal-api/v1/calendar/share/schedule/getWeekOfTeaching?today=${today}`
    );
    const week = res && res.data && res.data.date && res.data.date[0];
    if (week) return Number(week);
  } catch (e) {
    // 忽略，走本地推算
  }
  if (term && term.startDate) return dateUtil.computeWeekIndex(term.startDate, new Date());
  return null;
}

// 拉取学期 + 教学周，合并写入 term 快照
async function loadTermWithWeek() {
  // 总是拉取最新学期，避免用到 mock / 旧学期的缓存导致按错误学期拉课表
  let term = null;
  try {
    term = await fetchTerm();
  } catch (e) {
    const cached = readSnapshot('term');
    term = cached ? cached.data : null;
  }
  // 拉不到学期、也没有历史快照时返回 null：调用方据此提示「未获取到学期信息」，
  // 否则会写进一个只有 currentWeek 的空快照，页面以为有数据而静默显示空课表
  if (!term || term.id == null) return null;
  const week = await fetchWeek(term);
  const merged = Object.assign({}, term, { currentWeek: week });
  writeSnapshot('term', merged, TTL.term);
  return merged;
}

async function fetchTimetable(termId, week) {
  const url = `${JWXT}/eams-micro-server/api/v1/lesson/student/course-table/${termId}?hasExperiment=true`;
  const data = await request.get(url);
  writeSnapshot(`timetable:${termId}:${week}`, data || [], TTL.timetable);
  return data || [];
}

// 解析本周课表：按 weekIndex === currentWeek 过滤，同课程同时段多教室合并 rooms[]
function parseTimetable(raw, week, startDate) {
  const sessions = [];
  // 可选：由学期第一周周一推算每节课所在日期（首页「下一节课」跨天提示要用）
  const monday = startDate ? dateUtil.getMonday(startDate) : null;
  if (monday) monday.setDate(monday.getDate() + (Number(week) - 1) * 7);
  const seen = new Map();
  for (const cls of raw || []) {
    const course = cls.course || {};
    for (const s of cls.schedules || []) {
      if (Number(s.weekIndex) !== Number(week)) continue;
      const weekday = Number(s.weekday);
      const startUnit = Number(s.startUnit);
      const endUnit = Number(s.endUnit) || startUnit;
      // 脏数据（缺星期 / 缺节次）直接跳过，避免课表渲染出错位块
      if (!(weekday >= 1 && weekday <= 7) || !(startUnit >= 1) || !(endUnit >= startUnit)) continue;
      const key = `${course.code || course.nameZh}|${weekday}|${startUnit}|${endUnit}`;
      const roomName = s.room && s.room.nameZh ? s.room.nameZh : '';
      if (seen.has(key)) {
        const existing = seen.get(key);
        if (roomName && existing.rooms.indexOf(roomName) < 0) existing.rooms.push(roomName);
        continue;
      }
      const session = {
        id: `${course.code || course.nameZh || 'course'}-${weekday}-${startUnit}-${endUnit}`,
        courseId: course.code || '',
        name: course.nameZh || '',
        teacher: s.teacherName || '',
        rooms: roomName ? [roomName] : [],
        building: (s.room && s.room.building && s.room.building.nameZh) || '',
        campus: (s.room && s.room.campus && s.room.campus.nameZh) || '',
        weekday,
        startUnit,
        endUnit,
        span: endUnit - startUnit + 1,
        date: s.date || (monday ? dateUtil.formatDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + weekday - 1)) : ''),
      };
      sessions.push(session);
      seen.set(key, session);
    }
  }
  return sessions;
}

// 电费 + 卡余额：走 zzuEnergy 云函数（mock 模式下返回示例数据）
async function fetchEnergy(userToken, lightRoom, acRoom) {
  if (isMockEnabled()) {
    writeSnapshot('energy', MOCK_ENERGY.data, TTL.energy);
    return MOCK_ENERGY.data;
  }
  if (!wx.cloud) {
    throw new Error('当前基础库不支持云开发，无法查询一卡通');
  }
  if (!userToken) {
    throw new Error('登录已过期，请重新登录');
  }
  let res;
  try {
    res = await wx.cloud.callFunction({
      name: 'zzuEnergy',
      data: { userToken, lightRoom: lightRoom || '', acRoom: acRoom || '' },
    });
  } catch (e) {
    // 保留底层 errCode/errMsg：调用失败常见于「未部署 / 环境不对 / 超时 / 断网」，提示要分开
    const errMsg = (e && (e.errMsg || e.message)) || '';
    const errCode = (e && e.errCode) || 0;
    const error = new ApiError('CLOUD_FUNCTION_ERROR', cloudCallErrorMessage(errMsg));
    error.detail = { stage: 'callFunction', errCode, errMsg };
    throw error;
  }
  const result = res && res.result;
  if (!result) {
    const error = new ApiError('CLOUD_FUNCTION_ERROR', '云函数返回为空，请检查 zzuEnergy 是否部署成功');
    error.detail = { stage: 'emptyResult' };
    throw error;
  }
  if (result.code !== 'OK') {
    if (result.code === 'INVALID_TOKEN') {
      try {
        const app = getApp();
        if (app && app.handleAuthExpired) app.handleAuthExpired();
      } catch (e) {}
    }
    const error = new ApiError('CLOUD_FUNCTION_ERROR', result.message || '电费查询失败');
    error.detail = { stage: 'business', code: result.code };
    throw error;
  }
  const data = result.data || {};
  if (!data.energy || !data.energy.light) {
    const error = new ApiError('CLOUD_FUNCTION_ERROR', '云函数返回数据不完整，请检查部署版本');
    error.detail = { stage: 'payload' };
    throw error;
  }
  writeSnapshot('energy', data, TTL.energy);
  return data;
}

// 给考试记录补稳定 id（wx:key 用）：同课程+同日期+同开始时间视为同一条
function normalizeExams(list) {
  return (list || []).map((item, index) => {
    const exam = item || {};
    const key = [exam.courseNameZh || exam.courseNameEn || '', exam.examDate || exam.date || '', exam.startTime || '']
      .join('|');
    return Object.assign({}, exam, { id: exam.id || (key.replace(/\|/g, '_') || 'exam-' + index) });
  });
}

async function fetchExams() {
  const data = await request.get(`${JWXT}/eams-micro-server/api/v1/exam/student/exam`);
  const list = normalizeExams(data || []);
  writeSnapshot('exams', list, TTL.exams);
  return list;
}

async function fetchGrades() {
  const data = await request.get(`${JWXT}/eams-micro-server/api/v1/grade/student/grades`);
  const list = data || [];
  writeSnapshot('grades', list, TTL.grades);
  return list;
}

async function fetchGpa() {
  const data = await request.get(`${JWXT}/eams-micro-server/api/v1/grade/student/gpa-rank`);
  const gpa = data || {};
  writeSnapshot('gpa', gpa, TTL.grades);
  return gpa;
}

// 用户信息：{ identity: 'STUDENT', user: { nameZh, nameEn } }
async function fetchUserInfo() {
  const data = await request.get(`${JWXT}/eams-door/api/v1/portal/home/user-info`);
  writeSnapshot('user', data || {}, TTL.term);
  return data || {};
}

// 演示模式的房间绑定同样只在内存里：可以试「更换房间」，但永不覆盖真实绑定
let demoRooms = null;

function mockRooms() {
  if (!demoRooms) {
    demoRooms = {
      lightRoom: MOCK_ENERGY.data.lightRoom,
      acRoom: MOCK_ENERGY.data.acRoom,
      lightLabel: MOCK_ENERGY.data.lightLabel,
      acLabel: MOCK_ENERGY.data.acLabel,
    };
  }
  return Object.assign({}, demoRooms);
}

// 房间绑定（照明/空调表计）
function getRooms() {
  // 演示模式不读取/覆盖真实房间号
  if (isMockEnabled()) return mockRooms();
  dropDemoStateIfNeeded();
  const r = cache.readCache('rooms');
  return (r && r.data) || { lightRoom: '', acRoom: '' };
}

function saveRooms(rooms) {
  if (isMockEnabled()) {
    demoRooms = Object.assign(mockRooms(), rooms || {});
    return;
  }
  dropDemoStateIfNeeded();
  // 房间绑定永久保留（Infinity 落盘会变 null，必须用 cache.TTL_FOREVER）
  cache.writeCache('rooms', rooms, cache.TTL_FOREVER);
}

// 演示模式的任务只在内存里存活：审核员能真的新增/勾选/删除，但永不落盘、也不碰真实任务。
let demoTasks = null;

// 退出演示后清掉内存态，避免下次进演示还看到上次的编辑结果
function dropDemoStateIfNeeded() {
  if (isMockEnabled()) return;
  demoTasks = null;
  demoRooms = null;
}

// 本地任务 zzu:v1:tasks
function getTasks() {
  if (isMockEnabled()) {
    // 每次都返回副本：调用方会 unshift / 改 done，直接给内部数组会污染模块状态
    if (!demoTasks) demoTasks = MOCK_TASKS.map((t) => Object.assign({}, t));
    return demoTasks.map((t) => Object.assign({}, t));
  }
  dropDemoStateIfNeeded();
  const r = cache.readCache('tasks');
  return r && Array.isArray(r.data) ? r.data : [];
}

function saveTasks(tasks) {
  if (isMockEnabled()) {
    demoTasks = (tasks || []).map((t) => Object.assign({}, t));
    return;
  }
  dropDemoStateIfNeeded();
  // 本地任务永久保留，同上
  cache.writeCache('tasks', tasks, cache.TTL_FOREVER);
}

module.exports = {
  readSnapshot,
  writeSnapshot,
  fetchTerm,
  fetchWeek,
  loadTermWithWeek,
  fetchTimetable,
  parseTimetable,
  fetchEnergy,
  fetchExams,
  normalizeExams,
  fetchGrades,
  fetchGpa,
  fetchUserInfo,
  getRooms,
  saveRooms,
  getTasks,
  saveTasks,
  TTL,
};
