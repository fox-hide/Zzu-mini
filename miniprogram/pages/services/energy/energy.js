const app = getApp();
const request = require('../../../utils/request');
const snapshot = require('../../../store/snapshot');
const dateUtil = require('../../../utils/date');

// 演示用选房器：全部是虚构的校区 / 楼栋 / 房间，避免示例数据里出现真实宿舍号
const MOCK_AREAS = [
  { id: '999', name: '演示校区' },
  { id: '998', name: '示例校区' },
];
const MOCK_BUILDINGS = [
  { id: '99', name: '演示楼栋' },
  { id: '98', name: '示例楼栋' },
];
const MOCK_LEVELS = [
  { id: '83', name: '照明用电' },
  { id: '84', name: '空调用电' },
];

function emptyPicker() {
  return {
    show: false,
    forType: 'light',
    step: 'area',
    crumbs: [{ type: 'area', name: '校区' }],
    list: [],
    filtered: [],
    selected: null,
    loading: false,
    error: '',
    keyword: '',
    area: '',
    areaName: '',
    building: '',
    buildingName: '',
    unit: '',
    level: '',
    levelName: '',
    tip: '先选择校区',
  };
}

function roomNameOf(code) {
  const text = String(code || '');
  const right = text.split('--')[1] || '';
  const parts = right.split('-');
  const room = parts.slice(1).join('-');
  return room ? room + '房间' : text;
}

function crumbsFor(picker, step) {
  const list = [];
  if (picker.area) list.push({ type: 'area', name: picker.areaName });
  if (picker.building) list.push({ type: 'building', name: picker.buildingName });
  if (picker.level) list.push({ type: 'level', name: picker.levelName });
  if (step === 'area') list.push({ type: 'area', name: '校区' });
  else if (step === 'building') list.push({ type: 'building', name: '楼栋' });
  else if (step === 'level') list.push({ type: 'level', name: '表类型' });
  else list.push({ type: 'room', name: '房间' });
  return list;
}

function mockLocations(locationType, parents) {
  if (locationType === 'area') {
    return { locationType, locationList: MOCK_AREAS, nextLocationType: 'building', end: false };
  }
  if (locationType === 'building') {
    return { locationType, locationList: MOCK_BUILDINGS, nextLocationType: 'level', end: false };
  }
  if (locationType === 'level') {
    return { locationType, locationList: MOCK_LEVELS, nextLocationType: 'room', end: false };
  }
  const isAc = String(parents.level || '') === '84';
  return {
    locationType,
    locationList: [{
      id: isAc ? '999-99--84-4101' : '999-99--83-101',
      name: isAc ? '4101房间' : '101房间',
    }],
    nextLocationType: '',
    end: true,
  };
}

Page({
  data: {
    lightRoom: '',
    acRoom: '',
    lightLabel: '',
    acLabel: '',
    energy: null,
    card: null,
    updatedText: '',
    error: '',
    loading: false,
    showManual: false,
    picker: emptyPicker(),
  },

  onShow() {
    // 换账号或重新登录后 token 会变，重置一次性自动刷新标记
    const token = request.getUserToken();
    if (token !== this._autoToken) {
      this._autoToken = token;
      this._autoTried = false;
    }
    const rooms = snapshot.getRooms();
    this.setData({
      lightRoom: rooms.lightRoom || '',
      acRoom: rooms.acRoom || '',
      lightLabel: rooms.lightLabel || '',
      acLabel: rooms.acLabel || '',
    });

    const cached = snapshot.readSnapshot('energy');
    if (cached) {
      this.setData({
        energy: cached.data.energy,
        card: cached.data.card,
        updatedText: dateUtil.formatRelative(cached.savedAt),
      });
    }

    if (request.isMockEnabled() && !this._autoTried) {
      this._autoTried = true;
      this.onRefresh();
      return;
    }

    if (!this._autoTried && request.getUserToken() && !request.isMockEnabled()) {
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

  toggleManual() {
    this.setData({ showManual: !this.data.showManual });
  },

  async onSaveRooms() {
    const light = (this.data.lightRoom || '').trim();
    const ac = (this.data.acRoom || '').trim();
    const old = snapshot.getRooms();
    // 手填房号时不要用原始编码覆盖已绑定房间的中文 label：
    // 房号没变就沿用旧 label，变了才用统一的 roomNameOf 重新格式化
    const lightLabel = light && light === (old.lightRoom || '') && old.lightLabel
      ? old.lightLabel
      : (light ? roomNameOf(light) : '');
    const acLabel = ac && ac === (old.acRoom || '') && old.acLabel
      ? old.acLabel
      : (ac ? '空调 · ' + roomNameOf(ac) : '');
    snapshot.saveRooms({
      lightRoom: light,
      acRoom: ac,
      lightLabel,
      acLabel,
    });
    this.setData({ showManual: false, error: '', lightLabel, acLabel });
    wx.showToast({ title: '已保存房间', icon: 'success' });
    this.onRefresh();
  },

  async onRefresh() {
    const light = (this.data.lightRoom || '').trim();
    const ac = (this.data.acRoom || '').trim();
    if (!request.isMockEnabled() && !app.requireLogin()) return;
    this.setData({ loading: true, error: '' });
    try {
      const data = await snapshot.fetchEnergy(request.getUserToken(), light, ac);
      const resolvedLight = (data && data.lightRoom) || light;
      const resolvedAc = data && typeof data.acRoom === 'string' ? data.acRoom : ac;
      // 房间变了就重算 label，否则沿用当前显示（避免换绑后仍显示旧房间名）
      const sameLightRoom = resolvedLight === (this.data.lightRoom || '');
      const lightLabel = sameLightRoom && this.data.lightLabel
        ? this.data.lightLabel
        : ((data && data.lightLabel) || (resolvedLight ? roomNameOf(resolvedLight) : ''));
      let acLabel = this.data.acLabel;
      if (!resolvedAc) {
        acLabel = '';
      } else if (!acLabel) {
        acLabel = (ac ? '空调 · ' : '自动推导 · ') + roomNameOf(resolvedAc);
      }
      this.setData({
        energy: data.energy,
        card: data.card,
        lightRoom: resolvedLight,
        acRoom: resolvedAc,
        lightLabel,
        acLabel,
        updatedText: '刚刚',
        loading: false,
        error: '',
      });
      if (resolvedLight) {
        const old = snapshot.getRooms();
        snapshot.saveRooms(Object.assign({}, old, {
          lightRoom: resolvedLight,
          acRoom: resolvedAc,
          lightLabel,
          acLabel,
        }));
      }
    } catch (e) {
      this.setData({ error: (e && e.message) || '电费更新失败', loading: false });
    }
  },

  openRoomPicker(e) {
    if (!request.isMockEnabled() && !app.requireLogin()) return;
    const forType = e.currentTarget.dataset.for === 'ac' ? 'ac' : 'light';
    const picker = emptyPicker();
    picker.show = true;
    picker.forType = forType;
    picker.loading = true;
    this.setData({ picker });
    this.loadPickerStep('area', picker);
  },

  closePicker() {
    this._pickerSeq = (this._pickerSeq || 0) + 1;
    this.setData({ picker: Object.assign({}, this.data.picker, { show: false, loading: false, error: '' }) });
  },

  async fetchLocations(locationType, parents) {
    if (request.isMockEnabled()) return mockLocations(locationType, parents);
    if (!wx.cloud) throw new Error('当前基础库不支持云开发');
    const token = request.getUserToken();
    if (!token) throw new Error('登录已过期，请重新登录');
    let res;
    try {
      res = await wx.cloud.callFunction({
        name: 'zzuEnergy',
        data: {
          action: 'locations',
          userToken: token,
          utilityType: 'electric',
          locationType,
          area: parents.area || '',
          building: parents.building || '',
          unit: parents.unit || '',
          level: parents.level || '',
        },
      });
    } catch (e) {
      throw new Error('云函数调用失败：请确认已重新部署 zzuEnergy');
    }
    const result = res && res.result;
    if (!result || result.code !== 'OK') {
      throw new Error((result && result.message) || '房间列表加载失败');
    }
    const data = result.data || {};
    if (!Array.isArray(data.locationList)) {
      throw new Error('云函数版本较旧，请重新部署 zzuEnergy');
    }
    return data;
  },

  async loadPickerStep(step, basePicker) {
    const seq = (this._pickerSeq || 0) + 1;
    this._pickerSeq = seq;
    const picker = Object.assign({}, basePicker || this.data.picker, {
      step,
      loading: true,
      error: '',
      list: [],
      filtered: [],
      selected: null,
    });
    picker.crumbs = crumbsFor(picker, step);
    picker.tip = step === 'area' ? '先选择校区'
      : step === 'building' ? '选择楼栋，再选表类型'
        : step === 'level' ? '选择照明或空调用电，再选房间'
          : '选择房间后点确定';
    this.setData({ picker });

    try {
      const data = await this.fetchLocations(step, {
        area: picker.area,
        building: picker.building,
        unit: picker.unit,
        level: picker.level,
      });
      if (seq !== this._pickerSeq) return;
      const list = (data.locationList || []).map((item) => ({
        id: String(item.id || ''),
        name: String(item.name || item.nameZh || ''),
      })).filter((item) => item.id && item.name);
      this.setData({
        picker: Object.assign({}, picker, {
          loading: false,
          list,
          filtered: list,
          tip: step === 'room' ? (list.length + ' 间房间，上下滑动查找') : picker.tip,
        }),
      });
    } catch (e) {
      if (seq !== this._pickerSeq) return;
      this.setData({
        picker: Object.assign({}, picker, {
          loading: false,
          error: (e && e.message) || '房间列表加载失败',
        }),
      });
    }
  },

  onCrumbTap(e) {
    const index = Number(e.currentTarget.dataset.index);
    const picker = Object.assign({}, this.data.picker);
    const crumb = (picker.crumbs || [])[index];
    if (!crumb) return;
    if (crumb.type === 'area') {
      picker.area = '';
      picker.areaName = '';
      picker.building = '';
      picker.buildingName = '';
      picker.level = '';
      picker.levelName = '';
      picker.selected = null;
      this.loadPickerStep('area', picker);
    } else if (crumb.type === 'building') {
      picker.building = '';
      picker.buildingName = '';
      picker.level = '';
      picker.levelName = '';
      picker.selected = null;
      this.loadPickerStep('building', picker);
    } else if (crumb.type === 'level') {
      picker.level = '';
      picker.levelName = '';
      picker.selected = null;
      this.loadPickerStep('level', picker);
    }
  },

  onPickerSearch(e) {
    const keyword = String(e.detail.value || '').trim().toLowerCase();
    const picker = this.data.picker;
    const filtered = (picker.list || []).filter((item) => !keyword || item.name.toLowerCase().indexOf(keyword) >= 0);
    this.setData({
      picker: Object.assign({}, picker, {
        keyword,
        filtered,
        tip: picker.step === 'room'
          ? (filtered.length ? filtered.length + ' 间匹配，上下滑动查找' : '没有匹配的房间')
          : picker.tip,
      }),
    });
  },

  onPickerSelect(e) {
    const id = String(e.currentTarget.dataset.id || '');
    const name = String(e.currentTarget.dataset.name || '');
    const picker = Object.assign({}, this.data.picker);
    const step = picker.step;
    if (step === 'area') {
      picker.area = id;
      picker.areaName = name;
      picker.building = '';
      picker.buildingName = '';
      picker.level = '';
      picker.levelName = '';
      picker.selected = null;
      this.loadPickerStep('building', picker);
    } else if (step === 'building') {
      picker.building = id;
      picker.buildingName = name;
      picker.level = '';
      picker.levelName = '';
      picker.selected = null;
      this.loadPickerStep('level', picker);
    } else if (step === 'level') {
      picker.level = id;
      picker.levelName = name;
      picker.selected = null;
      this.loadPickerStep('room', picker);
    } else {
      picker.selected = { id, name };
      this.setData({ picker });
    }
  },

  confirmPicker() {
    const picker = this.data.picker;
    const selected = picker.selected;
    if (!selected) {
      wx.showToast({ title: '请先选择房间', icon: 'none' });
      return;
    }
    const isAc = /空调/.test(picker.levelName) || (!/照明/.test(picker.levelName) && picker.forType === 'ac');
    const roomId = selected.id.indexOf('--') >= 0
      ? selected.id
      : picker.area + '-' + picker.building + '--' + picker.level + '-' + selected.id;
    const label = [picker.areaName, picker.buildingName, selected.name].filter(Boolean).join(' · ');
    const meta = {
      area: picker.area,
      areaName: picker.areaName,
      building: picker.building,
      buildingName: picker.buildingName,
      level: picker.level,
      levelName: picker.levelName,
    };
    const rooms = Object.assign({}, snapshot.getRooms());
    if (isAc) {
      rooms.acRoom = roomId;
      rooms.acLabel = label;
      rooms.acMeta = meta;
    } else {
      rooms.lightRoom = roomId;
      rooms.lightLabel = label;
      rooms.lightMeta = meta;
      // 换照明房间时把旧空调绑定清掉，交给 +4000 重新推导，避免跨楼错配
      rooms.acRoom = '';
      rooms.acLabel = '';
      rooms.acMeta = null;
    }
    snapshot.saveRooms(rooms);
    this.setData({
      lightRoom: rooms.lightRoom || '',
      acRoom: rooms.acRoom || '',
      lightLabel: rooms.lightLabel || '',
      acLabel: rooms.acLabel || '',
      picker: Object.assign({}, picker, { show: false, loading: false, error: '' }),
    });
    wx.showToast({ title: isAc ? '已绑定空调房间' : '已绑定照明房间', icon: 'success' });
    this.onRefresh();
  },

  noop() {},
});
