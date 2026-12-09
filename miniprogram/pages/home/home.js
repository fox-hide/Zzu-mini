const app = getApp();
const request = require('../../utils/request');
const snapshot = require('../../store/snapshot');
const dateUtil = require('../../utils/date');
const theme = require('../../utils/theme');

const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六'];

function colorFor(s) {
  return theme.solidFor(s);
}

function greetingFor(hour) {
  if (hour < 6) return '夜深了';
  if (hour < 9) return '早上好';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function avatarOf(name) {
  const text = String(name || '').trim();
  return text ? text.slice(0, 1) : '同';
}

async function safe(fn) {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: e };
  }
}

Page({
  data: {
    greeting: '你好',
    todayLabel: '',
    avatarText: '同',
    weekIndex: null,
    termName: '',
    userName: '',
    updatedText: '',
    isOffline: false,
    nextClass: null,
    timeline: [],
    energy: null,
    card: null,
    examCount: 0,
    tasks: [],
    newTaskTitle: '',
    loading: false,
  },

  onShow() {
    const now = new Date();
    this.setData({
      greeting: greetingFor(now.getHours()),
      todayLabel: dateUtil.formatDayLabel(now),
    });
    this.renderCache();
    this.refresh();
  },

  onPullDownRefresh() {
    const done = () => wx.stopPullDownRefresh();
    this.refresh().then(done, done);
  },

  // 先读本地缓存秒开渲染（离线快照模式）
  renderCache() {
    const termC = snapshot.readSnapshot('term');
    const term = termC ? termC.data : null;
    const week = term ? term.currentWeek : null;

    let sessions = [];
    if (term && week != null) {
      const ttC = snapshot.readSnapshot(`timetable:${term.id}:${week}`);
      if (ttC) sessions = snapshot.parseTimetable(ttC.data, week, term.startDate);
    }

    const energyC = snapshot.readSnapshot('energy');
    const examsC = snapshot.readSnapshot('exams');
    const userC = snapshot.readSnapshot('user');
    const tasks = snapshot.getTasks();
    const userName = userC && userC.data && userC.data.user ? userC.data.user.nameZh : '';

    this.setData({
      weekIndex: week,
      termName: term ? term.name : '',
      userName,
      avatarText: avatarOf(userName),
      updatedText: termC ? dateUtil.formatRelative(termC.savedAt) : '',
      isOffline: !!termC && termC.stale,
      energy: energyC ? energyC.data.energy : null,
      card: energyC ? energyC.data.card : null,
      examCount: examsC ? (examsC.data || []).length : 0,
      tasks,
    });
    this.computeDerived(sessions, examsC ? examsC.data || [] : [], tasks);
  },

  async refresh() {
    if (!request.isMockEnabled() && !app.requireLogin()) return;
    this.setData({ loading: true });

    const termR = await safe(() => snapshot.loadTermWithWeek());
    let sessions = [];
    if (termR.ok && termR.data) {
      const term = termR.data;
      this.setData({
        weekIndex: term.currentWeek,
        termName: term.name || '',
        updatedText: '刚刚',
        isOffline: false,
      });
      if (term.id != null && term.currentWeek != null) {
        const ttR = await safe(() => snapshot.fetchTimetable(term.id, term.currentWeek));
        if (ttR.ok) {
          sessions = snapshot.parseTimetable(ttR.data, term.currentWeek, term.startDate);
        }
      }
    }

    const examsR = await safe(() => snapshot.fetchExams());
    if (examsR.ok) this.setData({ examCount: (examsR.data || []).length });

    const userR = await safe(() => snapshot.fetchUserInfo());
    if (userR.ok && userR.data && userR.data.user) {
      const name = userR.data.user.nameZh || '';
      this.setData({ userName: name, avatarText: avatarOf(name) });
    }

    const rooms = snapshot.getRooms();
    if (rooms.lightRoom) {
      const enR = await safe(() => snapshot.fetchEnergy(request.getUserToken(), rooms.lightRoom, rooms.acRoom));
      if (enR.ok) {
        this.setData({ energy: enR.data.energy, card: enR.data.card, updatedText: '刚刚', isOffline: false });
      } else {
        this.setData({ isOffline: true });
      }
    }

    const tasks = snapshot.getTasks();
    this.setData({ tasks });
    this.computeDerived(sessions, examsR.ok ? examsR.data || [] : [], tasks);

    this.setData({ loading: false });
  },

  computeDerived(sessions, exams, tasks) {
    const wd = dateUtil.todayWeekday();
    const today = sessions.filter((s) => s.weekday === wd).sort((a, b) => a.startUnit - b.startUnit);

    // 下一节课
    let nextClass = null;
    for (const s of today) {
      const startT = dateUtil.unitTime(s.startUnit);
      const endT = dateUtil.unitTime(s.endUnit);
      // 节次超出 1-12（上游脏数据）时算不出上下课时间，直接跳过；
      // 否则 endMin 为 null 会被当成「还没下课」，已结束的课仍显示为下一节课
      if (!startT || !endT) continue;
      const endMin = dateUtil.minutesUntil(endT.end);
      if (endMin != null && endMin > 0) {
        const startMin = dateUtil.minutesUntil(startT.start);
        const startClock = startT.start;
        const endClock = endT.end;
        let status = '待上课';
        let state = 'soon';
        if (startMin !== null) {
          if (startMin <= 0) {
            status = '进行中';
            state = 'live';
          } else if (startMin < 60) {
            status = startMin + ' 分钟后';
          } else {
            const hour = Math.floor(startMin / 60);
            const minute = startMin % 60;
            status = minute ? hour + ' 小时 ' + minute + ' 分后' : hour + ' 小时后';
          }
        }
        nextClass = {
          name: s.name,
          place: (s.rooms || []).join(' / ') || s.building || '地点待定',
          unit: `第${s.startUnit}-${s.endUnit}节`,
          time: endClock ? startClock + '-' + endClock : startClock,
          status,
          state,
          color: colorFor(s.courseId || s.name),
        };
        break;
      }
    }

    // 今天已无课：改为提示本周内最近的一节课，避免卡片直接消失
    if (!nextClass) {
      const todayStr = dateUtil.todayStr();
      const upcoming = sessions
        .filter((s) => s.date && s.date > todayStr)
        .sort((a, b) => a.date.localeCompare(b.date) || a.startUnit - b.startUnit);
      if (upcoming.length) {
        const s = upcoming[0];
        const diff = (Number(s.weekday) - wd + 7) % 7;
        const startClock = dateUtil.unitStartLabel(s.startUnit);
        const endClock = (dateUtil.unitTime(s.endUnit) || {}).end || '';
        nextClass = {
          name: s.name,
          place: (s.rooms || []).join(' / ') || s.building || '地点待定',
          unit: '周' + WEEKDAY_CN[s.weekday % 7] + ' · 第' + s.startUnit + '-' + s.endUnit + '节',
          time: endClock ? startClock + '-' + endClock : startClock,
          status: diff === 1 ? '明天' : s.date.slice(5).replace('-', '/'),
          state: 'later',
          color: colorFor(s.courseId || s.name),
        };
      }
    }

    // 今日时间轴：课程 + 考试 + 今日/逾期任务（带完整年月日 + 时分）
    const todayStr = dateUtil.todayStr();
    const timeline = today.map((s) => ({
      id: 'course-' + s.id,
      type: 'course',
      time: dateUtil.unitStartLabel(s.startUnit),
      dateTime: `${s.date || todayStr} ${dateUtil.unitStartLabel(s.startUnit)}-${(dateUtil.unitTime(s.endUnit) || {}).end || ''}`,
      title: s.name,
      subtitle: (s.rooms || []).join(' / ') || s.building || '',
      color: colorFor(s.courseId || s.name),
    }));

    for (const e of exams) {
      if (e.examDate === todayStr || e.date === todayStr) {
        timeline.push({
          id: 'exam-' + (e.id != null ? e.id : (e.courseNameZh || '') + '-' + (e.examDate || e.date || '') + '-' + (e.startTime || '')),
          type: 'exam',
          time: e.startTime || '',
          dateTime: `${e.examDate || e.date} ${e.startTime || ''}-${e.endTime || ''}`,
          title: e.courseNameZh,
          subtitle: e.place,
          color: '#db4437',
        });
      }
    }
    for (const t of tasks) {
      if (!t.done && (!t.due || t.due <= todayStr)) {
        timeline.push({ id: t.id, type: 'task', time: '', dateTime: t.due || '今天', title: t.title, subtitle: '', color: '#fb8c00' });
      }
    }
    timeline.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));

    this.setData({ nextClass, timeline });
  },

  // 今日任务
  onTaskInput(e) {
    this.setData({ newTaskTitle: e.detail.value });
  },
  onAddTask() {
    const title = (this.data.newTaskTitle || '').trim();
    if (!title) return;
    const tasks = snapshot.getTasks();
    tasks.unshift({
      id: 't' + Date.now(),
      title,
      done: false,
      due: dateUtil.todayStr(),
      priority: 'normal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    snapshot.saveTasks(tasks);
    this.renderTasks(tasks);
    this.setData({ newTaskTitle: '' });
  },

  onToggleTask(e) {
    const id = e.currentTarget.dataset.id;
    const tasks = snapshot.getTasks().map((t) => {
      if (t.id === id) {
        t.done = !t.done;
        t.updatedAt = new Date().toISOString();
      }
      return t;
    });
    snapshot.saveTasks(tasks);
    this.renderTasks(tasks);
  },

  // 删除单条事务：点任务后面的小叉号，catchtap 防止触发整行的完成切换
  onDeleteTask(e) {
    const id = e.currentTarget.dataset.id;
    const tasks = snapshot.getTasks().filter((t) => t.id !== id);
    snapshot.saveTasks(tasks);
    this.renderTasks(tasks);
    wx.showToast({ title: '已删除', icon: 'none' });
  },

  // 任务增删改后同步「今日任务」与「今日时间轴」，避免删了任务时间轴还留着
  renderTasks(tasks) {
    const todayStr = dateUtil.todayStr();
    const base = (this.data.timeline || []).filter((item) => item.type !== 'task');
    const taskItems = tasks
      .filter((t) => !t.done && (!t.due || t.due <= todayStr))
      .map((t) => ({
        id: t.id,
        type: 'task',
        time: '',
        dateTime: t.due || '今天',
        title: t.title,
        subtitle: '',
        color: '#fb8c00',
      }));
    const timeline = base
      .concat(taskItems)
      .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    this.setData({ tasks, timeline });
  },

  goSchedule() {
    wx.switchTab({ url: '/pages/schedule/schedule' });
  },
  goEnergy() {
    wx.navigateTo({ url: '/pages/services/energy/energy' });
  },
  goCard() {
    wx.navigateTo({ url: '/pages/services/card/card' });
  },
  goExams() {
    wx.navigateTo({ url: '/pages/services/exams/exams' });
  },
});
