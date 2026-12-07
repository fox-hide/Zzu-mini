const app = getApp();
const request = require('../../../utils/request');
const snapshot = require('../../../store/snapshot');
const dateUtil = require('../../../utils/date');

const SEMESTER_CN = ['', '第一学期', '第二学期', '第三学期'];

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const cleaned = String(value).replace(/[^\d.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return null;
  const number = Number(cleaned);
  return isFinite(number) ? number : null;
}

function formatNumber(value, digits) {
  if (value === null || value === undefined || !isFinite(Number(value))) return '—';
  const rounded = Math.round(Number(value) * Math.pow(10, digits || 0)) / Math.pow(10, digits || 0);
  return String(rounded).replace(/\.0+$/, '');
}

function semesterNumber(text) {
  const value = String(text || '');
  if (/第一|1\s*学期|学期\s*1/.test(value)) return 1;
  if (/第二|2\s*学期|学期\s*2/.test(value)) return 2;
  if (/第三|3\s*学期|学期\s*3/.test(value)) return 3;
  // "2024-2025 1" / "2024-2025-1" 这种简写
  const tail = value.replace(/^.*?\d{4}\s*[-—~至]\s*\d{4}/, '').replace(/[^\d]/g, '');
  if (/^[123]$/.test(tail)) return Number(tail);
  return 0;
}

// "2024-2025学年第一学期" / "2024-2025 1" -> 2024-2025 第一学期
function parseSemester(name) {
  const text = String(name || '').trim();
  const yearMatch = text.match(/(\d{4})\s*[-—~至]\s*(\d{4})/);
  const sem = semesterNumber(text);
  if (yearMatch) {
    const year1 = Number(yearMatch[1]);
    const year2 = Number(yearMatch[2]);
    const suffix = sem ? ' ' + SEMESTER_CN[sem] : '';
    return {
      key: year1 + '-' + year2 + '-' + (sem || 0),
      label: year1 + '-' + year2 + suffix,
      year1,
      year2,
      sem,
      raw: text,
    };
  }
  if (text) {
    return { key: 'raw:' + text, label: text, year1: 0, year2: 0, sem, raw: text };
  }
  return { key: 'unknown', label: '其他学期', year1: 0, year2: 0, sem: 0, raw: '' };
}

function gradeTone(grade) {
  const text = String(grade || '').trim();
  const number = toNumber(text);
  if (number !== null) {
    if (number >= 90) return 'excellent';
    if (number >= 80) return 'good';
    if (number >= 70) return 'mid';
    if (number >= 60) return 'pass';
    return 'fail';
  }
  if (/优秀/.test(text)) return 'excellent';
  if (/良好/.test(text)) return 'good';
  if (/中等/.test(text)) return 'mid';
  if (/及格|通过/.test(text)) return 'pass';
  if (/不及格|未通过|fail/i.test(text)) return 'fail';
  return 'plain';
}

function normalizeGrades(list) {
  return (list || []).map((g, index) => {
    const finalGrade = g.finalGrade === null || g.finalGrade === undefined || g.finalGrade === '' ? '—' : String(g.finalGrade);
    return {
      id: 'g' + index,
      order: index,
      courseNameZh: g.courseNameZh || g.courseNameEn || '未命名课程',
      credits: g.credits === null || g.credits === undefined ? '—' : g.credits,
      finalGrade,
      gradeTone: gradeTone(finalGrade),
      gp: g.gp,
      gpText: g.gp === null || g.gp === undefined || g.gp === '' ? '' : String(g.gp),
      passed: g.passed,
      semesterName: g.semester
        ? (typeof g.semester === 'string' ? g.semester : (g.semester.nameZh || g.semester.name || ''))
        : '',
      studyType: g.studyType ? (g.studyType.textZh || g.studyType.text || g.studyType) : '',
    };
  });
}

function buildGroups(grades, termName) {
  const normalized = normalizeGrades(grades);
  const current = parseSemester(termName);
  const map = {};

  normalized.forEach((course) => {
    const info = parseSemester(course.semesterName);
    if (!map[info.key]) {
      map[info.key] = {
        key: info.key,
        label: info.label,
        year1: info.year1,
        sem: info.sem,
        courses: [],
        credits: 0,
        gpWeighted: 0,
        gpCredits: 0,
      };
    }
    const group = map[info.key];
    group.courses.push(course);
    const credits = toNumber(course.credits);
    if (credits !== null && credits > 0) group.credits += credits;
    const gp = toNumber(course.gp);
    if (gp !== null && credits !== null && credits > 0) {
      group.gpWeighted += gp * credits;
      group.gpCredits += credits;
    }
  });

  const groups = Object.keys(map).map((key) => {
    const group = map[key];
    return Object.assign({}, group, {
      count: group.courses.length,
      creditsText: formatNumber(group.credits, 1),
      gpaText: group.gpCredits > 0 ? (Math.round((group.gpWeighted / group.gpCredits) * 100) / 100).toFixed(2) : '',
      isCurrent: current.key === group.key,
    });
  });

  // 从最近的学年/学期往前倒序；没有学年信息的放最后
  groups.sort((a, b) => {
    if (a.year1 !== b.year1) return b.year1 - a.year1;
    if (a.sem !== b.sem) return b.sem - a.sem;
    return String(a.label).localeCompare(String(b.label), 'zh-CN');
  });

  return { groups, courses: normalized };
}

function totalCreditsOf(courses) {
  let sum = 0;
  courses.forEach((course) => {
    const credits = toNumber(course.credits);
    if (credits !== null && credits > 0) sum += credits;
  });
  return sum;
}

Page({
  data: {
    gpa: null,
    rank: null,
    total: null,
    groups: [],
    totalCourses: 0,
    totalCreditsText: '—',
    termName: '',
    updatedText: '',
    loading: false,
    error: '',
  },

  onShow() {
    const termC = snapshot.readSnapshot('term');
    const termName = termC && termC.data ? termC.data.name : '';
    this._termName = termName;

    const gradesC = snapshot.readSnapshot('grades');
    if (gradesC) {
      const built = buildGroups(gradesC.data, termName);
      this.setData({
        groups: built.groups,
        totalCourses: built.courses.length,
        totalCreditsText: formatNumber(totalCreditsOf(built.courses), 1),
        termName,
        updatedText: dateUtil.formatRelative(gradesC.savedAt),
      });
    }

    const gpaC = snapshot.readSnapshot('gpa');
    if (gpaC) {
      this.setData({ gpa: gpaC.data.gpa, rank: gpaC.data.rank, total: gpaC.data.total });
    }

    this.refresh();
  },

  async refresh() {
    if (!request.getUserToken() && !request.isMockEnabled()) {
      wx.navigateTo({ url: '/pages/login/login' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const [grades, gpa] = await Promise.all([snapshot.fetchGrades(), snapshot.fetchGpa()]);
      const built = buildGroups(grades, this._termName);
      this.setData({
        groups: built.groups,
        totalCourses: built.courses.length,
        totalCreditsText: formatNumber(totalCreditsOf(built.courses), 1),
        gpa: gpa.gpa,
        rank: gpa.rank,
        total: gpa.total,
        updatedText: '刚刚',
        loading: false,
      });
    } catch (e) {
      this.setData({ error: '成绩更新失败，显示上次快照', loading: false });
    }
  },
});
