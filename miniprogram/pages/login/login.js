const app = getApp();
const auth = require('../../utils/auth');
const privacy = require('../../utils/privacy');
const demo = require('../../utils/demo');

Page({
  data: {
    studentId: '',
    password: '',
    trust: false,
    agreed: false,
    mfaNeeded: false,
    mfaCode: '',
    loading: false,
    error: '',
  },

  onLoad() {
    // 只预填学号，密码始终由用户自己输入
    const savedId = app.getSavedAccount();
    if (savedId) this.setData({ studentId: savedId });
  },

  onInput(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
  },

  onTrustChange(e) {
    this.setData({ trust: e.detail.value });
  },

  toggleAgree() {
    this.setData({ agreed: !this.data.agreed });
  },

  openPrivacy() {
    privacy.openPrivacyContract();
  },

  // 审核 / 预览：不登录，直接看示例数据
  enterDemo() {
    wx.showModal({
      title: '演示模式',
      content: '将使用示例数据浏览全部页面，不会读取或上传你的账号信息。',
      confirmText: '进入演示',
      success: (res) => {
        if (!res.confirm) return;
        demo.enableDemo();
        wx.switchTab({ url: '/pages/home/home' });
      },
    });
  },

  async onLogin() {
    const { studentId, password, trust } = this.data;
    if (!this.data.agreed) {
      wx.showToast({ title: '请先勾选同意隐私保护指引', icon: 'none' });
      return;
    }
    if (!studentId || !password) {
      this.setData({ error: '请输入学号和密码' });
      return;
    }
    this.setData({ loading: true, error: '', mfaNeeded: false });
    const inputPassword = password;
    // 密码只在本次登录流程的内存里使用，不留在页面数据中
    this.setData({ password: '' });
    try {
      const tokens = await auth.login({
        studentId,
        password: inputPassword,
        deviceId: app.getDeviceId(),
        onMfaCode: () => this.waitForMfaCode(),
      });
      await this.finishLogin(tokens, trust, studentId);
    } catch (e) {
      // 不把内部错误码（如 UPSTREAM_HTTP_ERROR）直接展示给用户
      this.setData({ loading: false, password: '', error: (e && e.message) || '登录失败' });
    }
  },

  waitForMfaCode() {
    this.setData({ mfaNeeded: true, loading: false, mfaCode: '' });
    return new Promise((resolve, reject) => {
      this._mfaResolve = resolve;
      this._mfaReject = reject;
    });
  },

  // 结束 MFA 等待：无论提交还是取消都要清掉引用，避免页面卸载后仍挂着 Promise
  settleMfa(err, code) {
    const resolve = this._mfaResolve;
    const reject = this._mfaReject;
    this._mfaResolve = null;
    this._mfaReject = null;
    if (err) {
      if (reject) reject(err);
    } else if (resolve) {
      resolve(code);
    }
  },

  async onMfaSubmit() {
    if (!this._mfaResolve) {
      // 没有待处理的验证码请求（例如已取消或页面已卸载），不要进入 loading 死状态
      this.setData({ loading: false, mfaNeeded: false, error: '验证已结束，请重新登录' });
      return;
    }
    const code = this.data.mfaCode;
    if (!code) {
      this.setData({ error: '请输入验证码' });
      return;
    }
    this.setData({ loading: true, error: '', mfaNeeded: false });
    this.settleMfa(null, code);
  },

  // 放弃短信验证：reject 掉登录 Promise，回到可重新登录的状态
  onMfaCancel() {
    this.setData({ loading: false, mfaNeeded: false, mfaCode: '', error: '' });
    this.settleMfa({ message: '已取消短信验证，可重新登录' });
  },

  onUnload() {
    // 用户离开页面时兜底，否则 auth.login 会一直等这个 Promise
    if (this._mfaResolve || this._mfaReject) {
      this.settleMfa({ message: '登录已取消' });
    }
  },

  async finishLogin(tokens, trust, studentId) {
    // 真实登录时退出演示模式，避免示例数据混入
    demo.disableDemo();
    // 持久化登录态 120 小时，并记住学号
    app.setUserToken(tokens.idToken, tokens.refreshToken, studentId);
    if (trust) {
      try {
        await auth.trustDevice(tokens.idToken, app.getDeviceId(), true);
      } catch (e) {
        // 信任失败不阻塞登录
      }
    }
    this.setData({ loading: false });
    wx.switchTab({ url: '/pages/home/home' });
  },
});
