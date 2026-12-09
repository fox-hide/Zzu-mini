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
    this.setData({ mfaNeeded: true, loading: false });
    return new Promise((resolve) => {
      this._mfaResolve = resolve;
    });
  },

  async onMfaSubmit() {
    const code = this.data.mfaCode;
    if (!code) {
      this.setData({ error: '请输入验证码' });
      return;
    }
    this.setData({ loading: true, error: '', mfaNeeded: false });
    if (this._mfaResolve) {
      this._mfaResolve(code);
      this._mfaResolve = null;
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
