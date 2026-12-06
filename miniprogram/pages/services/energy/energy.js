const app = getApp();
const request = require('../../../utils/request');
const snapshot = require('../../../store/snapshot');
const dateUtil = require('../../../utils/date');

Page({
  data: {
    lightRoom: '',
    acRoom: '',
    energy: null,
    card: null,
    updatedText: '',
    error: '',
    loading: false,
  },

  onShow() {
    const rooms = snapshot.getRooms();
    this.setData({ lightRoom: rooms.lightRoom || '', acRoom: rooms.acRoom || '' });

    const cached = snapshot.readSnapshot('energy');
    if (cached) {
      this.setData({
        energy: cached.data.energy,
        card: cached.data.card,
        updatedText: dateUtil.formatRelative(cached.savedAt),
      });
    }

    // 演示模式：直接拉示例电费，保证审核员一进来就能看到数据
    if (request.isMockEnabled() && !this._autoTried) {
      this._autoTried = true;
      this.onRefresh();
      return;
    }

    // 没有绑定房间时，进入页面自动尝试用账号默认房间同步一次
    if (!rooms.lightRoom && !this._autoTried && request.getUserToken() && !request.isMockEnabled()) {
      this._autoTried = true;
      this.onRefresh();
    }
  },

  onLightInput(e) {
    this.setData({ lightRoom: e.detail.value });
  },
  onAcInput(e) {
    this.setData({ acRoom: e.detail.value });
  },

  async onSaveRooms() {
    const { lightRoom, acRoom } = this.data;
    snapshot.saveRooms({ lightRoom: lightRoom.trim(), acRoom: acRoom.trim() });
    this.setData({ error: '' });
    wx.showToast({ title: '已保存', icon: 'success' });
  },

  async onRefresh() {
    const { lightRoom, acRoom } = this.data;
    if (!request.getUserToken() && !request.isMockEnabled()) {
      wx.navigateTo({ url: '/pages/login/login' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const data = await snapshot.fetchEnergy(request.getUserToken(), lightRoom.trim(), acRoom.trim());
      const resolvedLight = (data && data.lightRoom) || lightRoom.trim();
      const resolvedAc = data && typeof data.acRoom === 'string' ? data.acRoom : acRoom.trim();
      this.setData({
        energy: data.energy,
        card: data.card,
        lightRoom: resolvedLight,
        acRoom: resolvedAc,
        updatedText: '刚刚',
        loading: false,
        error: '',
      });
      // 自动获取到的照明/空调房间号回填并保存，方便首页快捷卡直接刷新
      if (resolvedLight && (resolvedLight !== lightRoom.trim() || resolvedAc !== acRoom.trim())) {
        snapshot.saveRooms({ lightRoom: resolvedLight, acRoom: resolvedAc });
      }
    } catch (e) {
      this.setData({ error: (e && e.message) || '电费更新失败', loading: false });
    }
  },
});
