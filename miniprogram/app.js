const request = require('./utils/request');
const cache = require('./utils/cache');

// 登录态持久化：只存 token / refreshToken / 过期时间，绝不存密码
const SESSION_KEY = 'auth:session';
const ACCOUNT_KEY = 'auth:account';
const SESSION_TTL = 120 * 60 * 60 * 1000; // 120 小时（5 天）
// 云开发环境 ID：在开发者工具「云开发」创建环境后填这里；只有一个环境可留空
const CLOUD_ENV_ID = 'cloud1-d1gjsenxm9b02e061';

function randomHex(len) {
  let s = '';
  for (let i = 0; i < len; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return s;
}

App({
  globalData: {
    userToken: null,
    refreshToken: null,
    loginExpireAt: 0,
    deviceId: '',
  },

  onLaunch() {
    if (wx.cloud) {
      try {
        const cloudOptions = { traceUser: true };
        if (CLOUD_ENV_ID) cloudOptions.env = CLOUD_ENV_ID;
        wx.cloud.init(cloudOptions);
      } catch (e) {
        // 云环境未开通时降级：仅影响 zzuEnergy 云函数，直连功能不受影响
      }
    }
    this.globalData.deviceId = this.ensureDeviceId();
    // 冷启动恢复本地登录态，120 小时内不用重新登录
    this.restoreSession();
  },

  // 冷启动时从本地恢复 token，并交给 request 层
  restoreSession() {
    const saved = cache.readCache(SESSION_KEY);
    if (!saved) return false;
    const data = saved.data || {};
    const expireAt = Number(data.expireAt) || (saved.savedAt + SESSION_TTL);
    if (!data.token || saved.stale || Date.now() >= expireAt) {
      // 过期只清 token，保留账号用于登录页预填
      cache.removeCache(SESSION_KEY);
      return false;
    }
    this.globalData.userToken = data.token;
    this.globalData.refreshToken = data.refreshToken || null;
    this.globalData.loginExpireAt = expireAt;
    request.setUserToken(data.token);
    return true;
  },

  isLoggedIn() {
    return !!request.getUserToken();
  },

  // 登录成功后写入本地：token + 120 小时有效期 + 学号（仅用于下次预填）
  setUserToken(token, refreshToken, studentId) {
    if (!token) {
      this.globalData.userToken = null;
      this.globalData.refreshToken = null;
      this.globalData.loginExpireAt = 0;
      request.setUserToken(null);
      cache.removeCache(SESSION_KEY);
      return;
    }
    const expireAt = Date.now() + SESSION_TTL;
    this.globalData.userToken = token;
    this.globalData.refreshToken = refreshToken || null;
    this.globalData.loginExpireAt = expireAt;
    request.setUserToken(token);
    cache.writeCache(SESSION_KEY, {
      token,
      refreshToken: refreshToken || '',
      expireAt,
    }, SESSION_TTL);
    if (studentId) this.saveAccount(studentId);
  },

  // 只记学号，不记密码
  saveAccount(studentId) {
    const id = String(studentId || '').trim();
    if (!id) return;
    cache.writeCache(ACCOUNT_KEY, { studentId: id }, 10 * 365 * 24 * 3600 * 1000);
  },

  getSavedAccount() {
    const saved = cache.readCache(ACCOUNT_KEY);
    return saved && saved.data && saved.data.studentId ? saved.data.studentId : '';
  },

  getSessionExpireAt() {
    return this.globalData.loginExpireAt || 0;
  },

  // 上游返回 401/403 时清掉本地登录态，并引导重新登录（账号仍会预填）
  handleAuthExpired() {
    this.globalData.userToken = null;
    this.globalData.refreshToken = null;
    this.globalData.loginExpireAt = 0;
    request.setUserToken(null);
    cache.removeCache(SESSION_KEY);

    this.goLogin();
  },

  // 跳登录页：登录页已在栈顶时不重复压栈；页面栈快满时用 redirectTo，避免跳转失败
  goLogin() {
    if (this._loginRedirecting) return;
    const pages = getCurrentPages();
    const current = pages.length ? pages[pages.length - 1] : null;
    if (current && current.route === 'pages/login/login') return;
    this._loginRedirecting = true;
    setTimeout(() => {
      this._loginRedirecting = false;
      const stack = getCurrentPages();
      const url = '/pages/login/login';
      if (stack.length >= 9) wx.redirectTo({ url });
      else wx.navigateTo({ url });
    }, 300);
  },

  // 页面入口统一用它判断登录：已登录返回 true，否则跳登录页并返回 false
  requireLogin() {
    if (request.getUserToken()) return true;
    this.goLogin();
    return false;
  },

  // 首次启动生成唯一 deviceId：zzu-mini-<12位十六进制>，禁止使用 ZZU.Py 公共默认值
  ensureDeviceId() {
    const KEY = 'zzu:v1:deviceId';
    const existing = wx.getStorageSync(KEY);
    if (existing && /^zzu-mini-[0-9a-f]{12}$/.test(existing)) {
      return existing;
    }
    const id = 'zzu-mini-' + randomHex(12);
    try {
      wx.setStorageSync(KEY, id);
    } catch (e) {}
    return id;
  },

  getDeviceId() {
    return this.globalData.deviceId || this.ensureDeviceId();
  },

  logout() {
    this.globalData.userToken = null;
    this.globalData.refreshToken = null;
    this.globalData.loginExpireAt = 0;
    request.setUserToken(null);
    cache.removeCache(SESSION_KEY);
    // 保留账号（下次预填学号）与 deviceId（可信设备标识）
    cache.clearAllCache();
  },
});
