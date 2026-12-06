const app = getApp();
const request = require('../../../utils/request');
const snapshot = require('../../../store/snapshot');
const dateUtil = require('../../../utils/date');

// 上游 studyType 是对象（{textZh/textEn/text}），semester 是对象；这里扁平化为展示字段
function normalizeGrades(list) {
  return (list || []).map((g) => ({
    courseNameZh: g.courseNameZh || g.courseNameEn || '',
    credits: g.credits,
    finalGrade: g.finalGrade,
    gp: g.gp,
    passed: g.passed,
    semesterName: g.semester ? g.semester.nameZh : '',
    studyType: g.studyType ? g.studyType.textZh || g.studyType.text || g.studyType : '',
  }));
}

Page({
  data: {
    gpa: null,
    rank: null,
    total: null,
    grades: [],
    updatedText: '',
    loading: false,
    error: '',
  },

  onShow() {
    const gradesC = snapshot.readSnapshot('grades');
    if (gradesC) {
      this.setData({ grades: normalizeGrades(gradesC.data), updatedText: dateUtil.formatRelative(gradesC.savedAt) });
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
      this.setData({
        grades: normalizeGrades(grades),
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
