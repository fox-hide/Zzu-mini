const app = getApp();
const request = require('../../../utils/request');
const snapshot = require('../../../store/snapshot');
const dateUtil = require('../../../utils/date');

Page({
  data: {
    balance: null,
    updatedText: '',
    loading: false,
    error: '',
  },

  onShow() {
    this.renderCache();
    // 换账号或重新登录后 token 会变，重置一次性自动刷新标记
    const token = request.getUserToken();
    if (token !== this._autoToken) {
      this._autoToken = token;
      this._autoTried = false;
    }
    // 演示模式直接拉示例余额；真实模式首次进入也自动刷一次，
    // 否则从没进过电费页的用户余额永远是「暂无数据」
    if (!this._autoTried && (request.isMockEnabled() || token)) {
      this._autoTried = true;
      this.onRefresh();
    }
  },

  renderCache() {
    const cached = snapshot.readSnapshot('energy');
    if (cached && cached.data.card && cached.data.card.balance != null) {
      this.setData({
        balance: cached.data.card.balance,
        updatedText: dateUtil.formatRelative(cached.savedAt),
      });
    } else {
      this.setData({ balance: null, updatedText: '' });
    }
  },

  // 卡余额与电费共用 zzuEnergy 云函数；这里允许直接刷新，不必先去电费页
  async onRefresh() {
    if (!request.isMockEnabled() && !app.requireLogin()) return;
    this.setData({ loading: true, error: '' });
    const rooms = snapshot.getRooms();
    try {
      const data = await snapshot.fetchEnergy(request.getUserToken(), rooms.lightRoom, rooms.acRoom);
      const resolvedLight = (data && data.lightRoom) || rooms.lightRoom;
      const resolvedAc = data && typeof data.acRoom === 'string' ? data.acRoom : rooms.acRoom;
      if (resolvedLight && (resolvedLight !== rooms.lightRoom || resolvedAc !== rooms.acRoom)) {
        // 合并写入，避免把房间名称等字段覆盖掉
        snapshot.saveRooms(Object.assign({}, rooms, { lightRoom: resolvedLight, acRoom: resolvedAc }));
      }
      this.setData({
        balance: data.card ? data.card.balance : null,
        updatedText: '刚刚',
        loading: false,
        error: '',
      });
    } catch (e) {
      this.setData({ error: (e && e.message) || '余额刷新失败', loading: false });
    }
  },

  goEnergy() {
    wx.navigateTo({ url: '/pages/services/energy/energy' });
  },
});
