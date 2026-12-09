// 课表页：蓝色周卡 + 7 列时间轴网格（对齐 zzu-miniprogram01 的展示形式）
// 数据仍走 store/snapshot 快照层，先读本地缓存秒开，再后台刷新。
const request = require('../../utils/request');
const snapshot = require('../../store/snapshot');
const dateUtil = require('../../utils/date');
const theme = require('../../utils/theme');

const UNIT_HEIGHT = 96; // 单节课在网格中的高度（rpx）
const MIN_UNIT_COUNT = 10; // 至少展示 1-10 节，和截图一致
const MAX_UNIT_COUNT = dateUtil.UNIT_TIMES.length; // 有晚课时自动扩展到 12 节

function truncate(text, maxLength) {
  const value = String(text || '');
  if (value.length <= maxLength) return value;
  return value.slice(0, maxLength - 1) + '…';
}

Page({
  data: {
    loading: true,
    currentWeek: 1,
    viewWeek: 1,
    maxWeek: 20,
    weekRangeLabel: '',
    days: [],
    unitTimes: [],
    unitHeight: UNIT_HEIGHT,
    gridHeight: UNIT_HEIGHT * MIN_UNIT_COUNT,
    total: 0,
    sourceText: '读取中',
    stale: false,
    updatedText: '',
    errorText: '',
    showDetail: false,
    detail: null,
    theme: theme.getTheme(),
  },

  onLoad() {
    this._sessions = [];
    this._days = [];
    this._term = null;
    this.setData({ unitTimes: dateUtil.UNIT_TIMES.slice(0, MIN_UNIT_COUNT) });
  },

  onShow() {
    this.setData({ theme: theme.getTheme() });
    this.load(false);
  },

  onPullDownRefresh() {
    const done = () => wx.stopPullDownRefresh();
    this.load(true).then(done, done);
  },

  async load(force) {
    if (this._loading) return;
    this._loading = true;
    try {
      let term = null;
      try {
        // 总是拉最新学期 + 当前周，避免用 mock / 旧学期缓存
        term = await snapshot.loadTermWithWeek();
      } catch (e) {
        const cachedTerm = snapshot.readSnapshot('term');
        term = cachedTerm ? cachedTerm.data : null;
      }

      if (!term) {
        this.setData({
          loading: false,
          days: [],
          total: 0,
          sourceText: '暂无数据',
          errorText: '未获取到学期信息，请先登录后再试',
        });
        return;
      }

      const currentWeek = Number(term.currentWeek) || 1;
      const maxWeek = this.maxWeekOf(term);
      // 同一学期内从别的页面回来时，保留用户正在看的那一周；学期变化才回到本周
      const sameTerm = !!(term && this._term && this._term.id != null && this._term.id === term.id && term.id != null);
      const keepWeek = (force || sameTerm) ? (this.data.viewWeek || currentWeek) : currentWeek;
      const viewWeek = Math.min(Math.max(keepWeek, 1), maxWeek);

      this._term = term;
      this.setData({ currentWeek, maxWeek, viewWeek });
      this.applyDays(term.startDate, viewWeek);
      await this.loadWeek(viewWeek);
    } finally {
      this._loading = false;
      this.setData({ loading: false });
    }
  },

  // 学期结束日期 -> 总周数；缺失时按 20 周
  maxWeekOf(term) {
    if (term && term.startDate && term.endDate) {
      const monday = dateUtil.getMonday(term.startDate);
      const end = dateUtil.parseDate(term.endDate);
      if (monday && end) {
        const weeks = Math.floor((end.getTime() - monday.getTime()) / (7 * 86400000)) + 1;
        return Math.min(Math.max(weeks, 1), 30);
      }
    }
    return 20;
  },

  applyDays(startDate, week) {
    const monday = dateUtil.getMonday(startDate || new Date());
    const today = new Date();
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      const date = new Date(monday.getTime() + ((week - 1) * 7 + i) * 86400000);
      days.push({
        weekday: i + 1,
        label: dateUtil.weekdayCn(i + 1),
        dateLabel: dateUtil.formatMonthDay(date),
        isToday: dateUtil.isSameDay(date, today),
        courses: [],
      });
    }
    this._days = days;
    this.setData({
      days,
      weekRangeLabel: dateUtil.getWeekRangeLabel(week, startDate),
    });
  },

  // 把本周课程挂到对应星期列，计算绝对定位的 top/height
  renderWeek(sessions, meta) {
    const courses = sessions || [];
    let maxEnd = 0;
    courses.forEach((item) => {
      if (Number(item.endUnit) > maxEnd) maxEnd = Number(item.endUnit);
    });
    const unitCount = Math.min(Math.max(maxEnd, MIN_UNIT_COUNT), MAX_UNIT_COUNT);

    const days = (this._days || []).map((day) => {
      const list = courses
        .filter((item) => Number(item.weekday) === day.weekday)
        .sort((a, b) => a.startUnit - b.startUnit)
        .map((item) => {
          const color = theme.gradientFor(item.name, this.data.theme);
          return Object.assign({}, item, {
            color,
            shortName: truncate(item.name, 9),
            roomShort: truncate((item.rooms && item.rooms[0]) || '', 9),
            style: `background:${color};top:${(item.startUnit - 1) * UNIT_HEIGHT + 4}rpx;height:${(item.endUnit - item.startUnit + 1) * UNIT_HEIGHT - 8}rpx;`,
          });
        });
      return Object.assign({}, day, { courses: list });
    });

    this._sessions = courses;
    this.setData(Object.assign({
      days,
      total: courses.length,
      unitTimes: dateUtil.UNIT_TIMES.slice(0, unitCount),
      gridHeight: unitCount * UNIT_HEIGHT,
    }, meta));
  },

  async loadWeek(week) {
    const term = this._term;
    if (!term || term.id == null) return;
    const key = `timetable:${term.id}:${week}`;
    const cached = snapshot.readSnapshot(key);

    if (cached) {
      this.renderWeek(snapshot.parseTimetable(cached.data, week, term.startDate), {
        sourceText: request.isMockEnabled() ? '示例数据' : (cached.stale ? '离线快照' : '本地快照'),
        stale: !!cached.stale,
        updatedText: dateUtil.formatRelative(cached.savedAt),
        errorText: '',
      });
    }

    try {
      const raw = await snapshot.fetchTimetable(term.id, week);
      if (this.data.viewWeek !== week) return; // 周已切换，丢弃旧响应
      this.renderWeek(snapshot.parseTimetable(raw, week, term.startDate), {
        sourceText: request.isMockEnabled() ? '示例数据' : '已同步',
        stale: false,
        updatedText: '刚刚',
        errorText: '',
      });
    } catch (e) {
      if (this.data.viewWeek !== week) return;
      if (cached) {
        this.setData({ sourceText: '离线快照', stale: true, errorText: '刷新失败，已展示本地快照' });
      } else {
        this.renderWeek([], {
          sourceText: '加载失败',
          stale: false,
          updatedText: '',
          errorText: '课表加载失败，请下拉刷新重试',
        });
      }
    }
  },

  switchWeek(week) {
    const maxWeek = this.data.maxWeek || 20;
    const target = Math.min(Math.max(week, 1), maxWeek);
    if (target === this.data.viewWeek) return;
    this.setData({ viewWeek: target, total: 0, errorText: '' });
    this.applyDays(this._term && this._term.startDate, target);
    this.loadWeek(target);
  },

  prevWeek() {
    this.switchWeek(this.data.viewWeek - 1);
  },

  nextWeek() {
    this.switchWeek(this.data.viewWeek + 1);
  },

  goCurrentWeek() {
    this.switchWeek(this.data.currentWeek);
  },

  openDetail(event) {
    const id = event.currentTarget.dataset.id;
    let target = null;
    (this.data.days || []).forEach((day) => {
      day.courses.forEach((course) => {
        if (course.id === id) target = course;
      });
    });
    if (!target) return;

    const start = dateUtil.unitTime(target.startUnit) || {};
    const end = dateUtil.unitTime(target.endUnit) || {};
    this.setData({
      showDetail: true,
      detail: {
        id: target.id,
        courseId: target.courseId,
        name: target.name,
        color: target.color,
        timeText: `第${target.startUnit}-${target.endUnit}节 · ${start.start || '--:--'}-${end.end || '--:--'}`,
        rooms: (target.rooms && target.rooms.length) ? target.rooms : ['未标注地点'],
        teacherName: target.teacher || '未标注',
        weekText: `第 ${this.data.viewWeek} 周`,
      },
    });
  },

  closeDetail() {
    this.setData({ showDetail: false, detail: null });
  },

  addTaskFromCourse() {
    const detail = this.data.detail;
    if (!detail) return;
    try {
      const tasks = snapshot.getTasks();
      tasks.unshift({
        id: 't' + Date.now(),
        title: '复习 ' + detail.name,
        done: false,
        courseId: detail.courseId,
        due: dateUtil.todayStr(),
        priority: 'normal',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      snapshot.saveTasks(tasks);
      wx.showToast({ title: '已加入今日任务', icon: 'success' });
      this.closeDetail();
    } catch (e) {
      wx.showToast({ title: '添加失败，请重试', icon: 'none' });
    }
  },

  noop() {},
});
