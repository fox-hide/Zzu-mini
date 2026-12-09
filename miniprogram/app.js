const request = require('./utils/request');
const cache = require('./utils/cache');

// 登录态持久化：只存 token / refreshToken / 过期时间，绝不存密码
const SESSION_KEY = 'auth:session';
const ACCOUNT_KEY = 'auth:account';
const SESSION_TTL = 120 * 60 * 60 * 1000; // 120 小时（5 天）
// 云开发环境 ID：在开发者工具「云开发」创建环境后填这里；只有一个环境可留空
const CLOUD_ENV_ID = 'cloud1-d1gjsenxm9b02e061';

const DEVICE_KEY = 'zzu:v1:deviceId';
const DEVICE_RE = /^zzu-mini-[0-9a-f]{12}$/;

// deviceId 用作可信设备标识，优先用 wx.getRandomValues（基础库 2.15.0+）的密码学随机源。
// 该 API 只有异步版本，而 ensureDeviceId/getDeviceId 是同步调用链，所以：
// 1) 首次启动先同步兜底生成一个临时 ID（Math.random），保证任何同步调用都有值；
// 2) 紧接着 initDeviceIdAsync() 用安全随机源重新生成并落盘，把临时 ID 换掉；
// 3) 已经绑定过的 ID（非本次启动的临时 ID）不会被替换，否则会丢学校侧的可信设备绑定。
// 临时 ID 只存在于本次启动的极短时间内，不会成为最终落盘值。
function randomHexFallback(len) {
  let s = '';
  for (let i = 0; i < len; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)];
  return s;
}

function bytesToHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += ('0' + bytes[i].toString(16)).slice(-2);
  return s;
}

// 取 len 个十六进制字符（len 为偶数时对齐整字节）
function randomHexSecure(len) {
  return new Promise((resolve) => {
    const api = typeof wx !== 'undefined' && wx && wx.getRandomValues;
    if (typeof api !== 'function') {
      resolve(randomHexFallback(len));
      return;
    }
    const byteLen = Math.ceil(len / 2);
    try {
      api.call(wx, {
        length: byteLen,
        success(res) {
          const raw = res && res.randomValues;
          if (!raw) {
            resolve(randomHexFallback(len));
            return;
          }
          const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
          if (!bytes.length) {
            resolve(randomHexFallback(len));
            return;
          }
          resolve(bytesToHex(bytes).slice(0, len));
        },
        fail() {
          resolve(randomHexFallback(len));
        },
      });
    } catch (e) {
      resolve(randomHexFallback(len));
    }
  });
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
    // 先同步取（已存在则直接命中），再异步用安全随机源补一次首次生成的 ID
    this.globalData.deviceId = this.ensureDeviceId();
    this.initDeviceIdAsync();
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

  // 跳登录页：登录页已在栈顶时不重复压栈；页面栈快满时用 redirectTo，避免跳转失败。
  // navigateTo/redirectTo 失败（栈满、页面未注册等）时兜底 reLaunch，保证一定能回到登录页。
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
      const fallback = () => {
        wx.reLaunch({
          url,
          fail: () => {
            // 连 reLaunch 都失败时不再重试，避免死循环
          },
        });
      };
      if (stack.length >= 9) wx.redirectTo({ url, fail: fallback });
      else wx.navigateTo({ url, fail: fallback });
    }, 300);
  },

  // 页面入口统一用它判断登录：已登录返回 true，否则跳登录页并返回 false
  requireLogin() {
    if (request.getUserToken()) return true;
    this.goLogin();
    return false;
  },

  // 读取已落盘的合法 deviceId（无则返回空串）
  readDeviceId() {
    try {
      const existing = wx.getStorageSync(DEVICE_KEY);
      if (existing && DEVICE_RE.test(existing)) return existing;
    } catch (e) {}
    return '';
  },

  // 首次启动用安全随机源生成 deviceId：zzu-mini-<12位十六进制>，禁止使用 ZZU.Py 公共默认值
  async initDeviceIdAsync() {
    const secure = await randomHexSecure(12);
    const existing = this.readDeviceId();
    // 本次启动内由 Math.random 兜底生成的临时 ID 不算「已绑定」，
    // 一旦安全随机源就绪就替换掉，保证落盘 ID 最终来自密码学随机源
    if (existing && !this._deviceIdProvisional) {
      this.globalData.deviceId = existing;
      return existing;
    }
    const id = 'zzu-mini-' + secure;
    try {
      wx.setStorageSync(DEVICE_KEY, id);
    } catch (e) {}
    this._deviceIdProvisional = false;
    this.globalData.deviceId = id;
    return id;
  },

  // 同步兜底：已有 ID 直接返回，否则生成并落盘（随后的异步结果会替换掉这个临时 ID）
  ensureDeviceId() {
    const existing = this.readDeviceId();
    if (existing) return existing;
    const id = 'zzu-mini-' + randomHexFallback(12);
    this._deviceIdProvisional = true;
    try {
      wx.setStorageSync(DEVICE_KEY, id);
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
