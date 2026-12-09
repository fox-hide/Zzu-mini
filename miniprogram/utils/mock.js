// 脱敏示例数据 + mock 开关。
// USE_MOCK_FALLBACK 默认关闭；在未连接校园网 / 未配置云环境时，把它改为 true
// 即可在微信开发者工具中完整预览所有页面布局（数据均为虚构示例，不含真实账号信息）。
const USE_MOCK_FALLBACK = false;

const { isDemoMode } = require('./demo');
const dateUtil = require('./date');

function isMockEnabled() {
  return USE_MOCK_FALLBACK || isDemoMode();
}

const MOCK_TERM = {
  id: 202603,
  nameZh: '2026-2027学年第一学期',
  startDate: '2026-09-07',
  endDate: '2027-01-17',
};

// 示例课表跟随真实日期：始终落在当前教学周，避免写死的示例日期过期后演示模式「无课」
const MOCK_WEEK = Math.min(20, Math.max(1, dateUtil.computeWeekIndex(MOCK_TERM.startDate, new Date()) || 1));
const MOCK_USER = {
  identity: 'STUDENT',
  user: { nameZh: '演示同学', nameEn: 'Demo' },
};

const now = new Date();
const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
const MOCK_TASKS = [
  { id: 'demo-t1', title: '完成课程作业', done: false, due: today, priority: 'normal', createdAt: today, updatedAt: today },
  { id: 'demo-t2', title: '预习下一章', done: true, due: today, priority: 'normal', createdAt: today, updatedAt: today },
];

const MOCK_TIMETABLE = [
  {
    course: { nameZh: '数据结构', credits: 3, code: 'CS201' },
    schedules: [
      {
        weekIndex: 13,
        weekday: 1,
        startUnit: 3,
        endUnit: 4,
        room: { nameZh: '北4-201', building: { nameZh: '北4号楼' }, campus: { nameZh: '北校区' } },
        teacherName: '张老师',
        date: '2026-12-01',
      },
      {
        weekIndex: 13,
        weekday: 3,
        startUnit: 1,
        endUnit: 2,
        room: { nameZh: '北4-201', building: { nameZh: '北4号楼' }, campus: { nameZh: '北校区' } },
        teacherName: '张老师',
        date: '2026-12-02',
      },
    ],
  },
  {
    course: { nameZh: '计算机网络', credits: 3, code: 'CS305' },
    schedules: [
      {
        weekIndex: 13,
        weekday: 2,
        startUnit: 6,
        endUnit: 7,
        room: { nameZh: '北4-305', building: { nameZh: '北4号楼' }, campus: { nameZh: '北校区' } },
        teacherName: '李老师',
        date: '2026-12-02',
      },
    ],
  },
  {
    course: { nameZh: '操作系统', credits: 3, code: 'CS310' },
    schedules: [
      {
        weekIndex: 13,
        weekday: 4,
        startUnit: 1,
        endUnit: 2,
        room: { nameZh: '北4-101', building: { nameZh: '北4号楼' }, campus: { nameZh: '北校区' } },
        teacherName: '王老师',
        date: '2026-12-03',
      },
      {
        // 同一课程同一时段多教室（实验课拆分），渲染时合并 rooms[]
        weekIndex: 13,
        weekday: 4,
        startUnit: 1,
        endUnit: 2,
        room: { nameZh: '北4-102', building: { nameZh: '北4号楼' }, campus: { nameZh: '北校区' } },
        teacherName: '王老师',
        date: '2026-12-03',
      },
    ],
  },
  {
    course: { nameZh: '体育', credits: 1, code: 'PE101' },
    schedules: [
      {
        weekIndex: 13,
        weekday: 5,
        startUnit: 9,
        endUnit: 10,
        room: { nameZh: '北操场', building: { nameZh: '体育场' }, campus: { nameZh: '北校区' } },
        teacherName: '赵老师',
        date: '2026-12-04',
      },
    ],
  },
];

const MOCK_GRADES = [
  {
    courseNameZh: '数据结构',
    credits: 3,
    finalGrade: '89',
    gp: 4.0,
    passed: true,
    semester: { nameZh: '2024-2025学年第一学期' },
    studyType: { textZh: '必修', textEn: 'Compulsory', text: '必修' },
  },
  {
    courseNameZh: '大学英语',
    credits: 2,
    finalGrade: '良好',
    gp: 3.5,
    passed: true,
    semester: { nameZh: '2024-2025学年第一学期' },
    studyType: { textZh: '必修', textEn: 'Compulsory', text: '必修' },
  },
];

const MOCK_GPA = { gpa: '3.62', rank: 42, total: 180, flag: true };

// 示例：待考列表。置为 [] 可预览“暂无待考安排”空状态。
const MOCK_EXAMS = [
  {
    courseNameZh: '数据结构',
    examDate: dateUtil.formatDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 11)),
    startTime: '09:00',
    endTime: '11:00',
    place: '北4-201',
    seatNumber: '12',
    examType: '期末考试',
  },
];

const MOCK_CAMPUSES = [
  { id: 1, nameZh: '主校区' },
  { id: 101, nameZh: '北校区' },
];

const MOCK_BUILDINGS = [
  { id: 42, nameZh: '北4号楼' },
  { id: 43, nameZh: '北5号楼' },
];

const MOCK_ROOMS = [
  {
    id: 1,
    nameZh: '北4-201',
    seats: 60,
    building: { nameZh: '北4号楼' },
    campus: { nameZh: '北校区' },
    roomOccupationInfoVms: [],
  },
  {
    id: 2,
    nameZh: '北4-202',
    seats: 60,
    building: { nameZh: '北4号楼' },
    campus: { nameZh: '北校区' },
    roomOccupationInfoVms: [{ startTime: '0800', endTime: '0940', activityType: '授课' }],
  },
];

// 模拟 zzuEnergy 云函数返回结构（code/OK + data）
const MOCK_ENERGY = {
  code: 'OK',
  data: {
    energy: {
      light: { quantity: 47.97, price: 0.57, status: '正常' },
      ac: { quantity: 13.98, price: 0.57, status: '正常' },
    },
    card: { balance: 36.5 },
    lightRoom: '101-42--83-426',
    acRoom: '101-42--84-4426',
    lightLabel: '北校区 · 北区4号楼 · 426房间',
    acLabel: '北校区 · 北区4号楼 · 4426房间',
    // 演示数据的时间戳跟随运行时，避免写死日期过期后界面显示「很久以前」
    updatedAt: new Date().toISOString(),
  },
};

// 依据 URL 片段返回符合真实字段结构的完整响应体（即 wx.request 的 res.data）
(function alignMockTimetable() {
  const monday = dateUtil.getMonday(MOCK_TERM.startDate);
  monday.setDate(monday.getDate() + (MOCK_WEEK - 1) * 7);
  const day0 = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate());
  MOCK_TIMETABLE.forEach((cls) => (cls.schedules || []).forEach((s) => {
    s.weekIndex = MOCK_WEEK;
    s.date = dateUtil.formatDate(new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + Number(s.weekday) - 1));
  }));
})();

function getMockFor(url, method) {
  if (!isMockEnabled()) return null;
  if (url.includes('current-semester')) return { result: 0, data: MOCK_TERM };
  if (url.includes('getWeekOfTeaching')) return { result: 0, data: { data: { date: [MOCK_WEEK] } } };
  if (url.includes('course-table')) return { result: 0, data: MOCK_TIMETABLE };
  if (url.includes('grade/student/grades')) return { result: 0, data: MOCK_GRADES };
  if (url.includes('gpa-rank')) return { result: 0, data: MOCK_GPA };
  if (url.includes('exam/student/exam')) return { result: 0, data: MOCK_EXAMS };
  if (url.includes('user-info')) return { result: 0, data: MOCK_USER };
  if (url.includes('room/place/campus')) return { result: 0, data: MOCK_CAMPUSES };
  if (url.includes('room/place/building')) return { result: 0, data: MOCK_BUILDINGS };
  if (url.includes('room/place/rooms')) return { result: 0, data: MOCK_ROOMS };
  return null;
}

module.exports = { USE_MOCK_FALLBACK, isMockEnabled, getMockFor, MOCK_ENERGY, MOCK_TASKS };
