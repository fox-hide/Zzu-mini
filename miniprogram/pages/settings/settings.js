const app = getApp();
const request = require('../../utils/request');
const cache = require('../../utils/cache');
const snapshot = require('../../store/snapshot');
const auth = require('../../utils/auth');
const privacy = require('../../utils/privacy');
const demo = require('../../utils/demo');
const theme = require('../../utils/theme');

function sessionLeftText(expireAt) {
  const left = Number(expireAt) - Date.now();
  if (!left || left <= 0) return '';
  const hours = Math.ceil(left / 3600000);
  if (hours >= 48) return Math.ceil(hours / 24) + ' 天';
  if (hours >= 1) return hours + ' 小时';
  return Math.max(1, Math.ceil(left / 60000)) + ' 分钟';
}

Page({
  data: {
    loggedIn: false,
    demoMode: false,
    deviceLast4: '',
    trustStatus: null,
    sessionText: '',
    syncing: false,
    userName: '',
    identity: '',
    themeOptions: theme.options(),
    themeIndex: 0,
  },

  onShow() {
    const token = request.getUserToken();
    const demoMode = demo.isDemoMode();
    this.setData({
      demoMode,
      themeIndex: theme.indexOf(theme.getTheme()),
      loggedIn: !!token && !demoMode,
      deviceLast4: app.getDeviceId().slice(-4),
      sessionText: token && !demoMode ? sessionLeftText(app.getSessionExpireAt()) : '',
    });
    if (token && !demoMode) {
      this.loadTrustStatus(token);
      this.loadUserInfo();
    }
  },

  async loadUserInfo() {
    try {
      const data = await snapshot.fetchUserInfo();
      this.setData({
        userName: (data && data.user && data.user.nameZh) || '',
        identity: (data && data.identity) || '',
      });
    } catch (e) {}
  },

  async loadTrustStatus(token) {
    try {
      const agents = await auth.listAgents(token);
      const deviceId = app.getDeviceId();
      const mine = agents.find((a) => a.agentId === deviceId);
      this.setData({ trustStatus: mine ? !!mine.agentTrust : false });
    } catch (e) {
      this.setData({ trustStatus: null });
    }
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  onPrivacy() {
    privacy.openPrivacyContract();
  },

  onThemeChange(e) {
    const index = Number(e.detail.value);
    const option = this.data.themeOptions[index];
    if (!option) return;
    theme.setTheme(option.key);
    this.setData({ themeIndex: index });
    wx.showToast({ title: '已切换为' + option.name, icon: 'none' });
  },

  onExitDemo() {
    demo.disableDemo();
    if (request.getUserToken()) {
      wx.switchTab({ url: '/pages/home/home' });
    } else {
      wx.reLaunch({ url: '/pages/login/login' });
    }
  },

  async onTrustToggle() {
    const token = request.getUserToken();
    if (!token) return;
    const target = !this.data.trustStatus;
    try {
      await auth.trustDevice(token, app.getDeviceId(), target);
      this.setData({ trustStatus: target });
      wx.showToast({ title: target ? '已设为可信' : '已取消信任', icon: 'success' });
    } catch (e) {
      wx.showToast({ title: '信任设置失败', icon: 'none' });
    }
  },

  async onSync() {
    if (!request.isMockEnabled() && !app.requireLogin()) return;
    this.setData({ syncing: true });
    try {
      const term = await snapshot.loadTermWithWeek();
      if (term && term.id != null && term.currentWeek != null) {
        await snapshot.fetchTimetable(term.id, term.currentWeek);
      }
      await snapshot.fetchExams();
      wx.showToast({ title: '同步完成', icon: 'success' });
    } catch (e) {
      wx.showToast({ title: '同步失败', icon: 'none' });
    }
    this.setData({ syncing: false });
  },

  onClearCache() {
    // 只清业务快照：房间绑定、本地任务和登录态都保留
    cache.clearDataCache();
    wx.showToast({ title: '已清除数据缓存', icon: 'success' });
  },

  onResetDevice() {
    wx.showModal({
      title: '重置设备标识',
      content: '重置后将生成新的设备 ID，重新登录会再次触发短信验证。是否继续？',
      success: (res) => {
        if (res.confirm) {
          cache.removeCache('deviceId');
          app.globalData.deviceId = app.ensureDeviceId();
          this.setData({ deviceLast4: app.getDeviceId().slice(-4) });
          wx.showToast({ title: '已重置设备标识', icon: 'success' });
        }
      },
    });
  },

  onLogout() {
    app.logout();
    this.setData({ loggedIn: false, trustStatus: null });
    wx.showToast({ title: '已退出登录', icon: 'success' });
    setTimeout(() => wx.switchTab({ url: '/pages/home/home' }), 600);
  },
});
