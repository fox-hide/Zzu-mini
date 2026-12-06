const app = getApp();
const request = require('../../../utils/request');
const snapshot = require('../../../store/snapshot');
const dateUtil = require('../../../utils/date');

Page({
  data: {
    exams: [],
    updatedText: '',
    loading: false,
    error: '',
  },

  onShow() {
    const cached = snapshot.readSnapshot('exams');
    if (cached) {
      this.setData({ exams: cached.data || [], updatedText: dateUtil.formatRelative(cached.savedAt) });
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
      const list = await snapshot.fetchExams();
      // result=0 && data=[] 是合法空状态，不是错误
      this.setData({ exams: list || [], updatedText: '刚刚', loading: false });
    } catch (e) {
      this.setData({ error: '考试更新失败，显示上次快照', loading: false });
    }
  },
});
