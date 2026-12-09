// 空教室：按“今天 + 1-12 节”展示每间教室的占用情况（对齐截图里的教室 × 节次网格）
// 查询逻辑仍走教务 /room/place/rooms，只取当日数据；占用信息由 roomOccupationInfoVms 解析。
const request = require('../../../utils/request');
const cache = require('../../../utils/cache');
const dateUtil = require('../../../utils/date');
const snapshot = require('../../../store/snapshot');

const JWXT = request.DOMAINS.jwxt;
const PAGE_SIZE = 44;
const UNITS = dateUtil.UNIT_TIMES;
const DAY_UNITS = UNITS.length;
const ROOM_CACHE_TTL = snapshot.TTL.rooms;
// 校区/楼栋目录变化很慢，复用 snapshot 里统一的 7 天目录 TTL，避免页面里再写一份魔数
const CATALOG_CACHE_TTL = snapshot.TTL.catalog;

const UNIT_START_KEYS = ['startUnit', 'startUnitNo', 'start_unit', 'startSection', 'startSectionNo', 'beginUnit', 'startLesson', 'unitStart'];
const UNIT_END_KEYS = ['endUnit', 'endUnitNo', 'end_unit', 'endSection', 'endSectionNo', 'endLesson', 'unitEnd'];
const CLOCK_START_KEYS = ['startTime', 'beginTime', 'startClock', 'timeStart', 'start'];
const CLOCK_END_KEYS = ['endTime', 'finishTime', 'endClock', 'timeEnd', 'end'];
const DATE_KEYS = ['date', 'occupationDate', 'courseDate', 'teachingDate', 'occupyDate'];
const WEEKDAY_KEYS = ['weekday', 'weekDay', 'dayOfWeek'];
// 有的接口把时间塞在一个字段里：“08:00-09:40” / “第1-2节”
const RANGE_KEYS = ['timeRange', 'occupationTime', 'time', 'period', 'section', 'unitRange'];

function pad2(n) {
  const v = Number(n);
  return v < 10 ? '0' + v : '' + v;
}

function firstOf(obj, keys) {
  for (let i = 0; i < keys.length; i += 1) {
    const value = obj[keys[i]];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function toUnit(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!isFinite(n) || n < 1 || n > DAY_UNITS) return null;
  return Math.round(n);
}

// 只有「3」「12」「08」这种短数字才可能是节次，0800 / 08:00 是时间
function looksLikeUnit(value) {
  if (value === undefined || value === null || value === '') return false;
  const text = String(value).trim();
  return /^\d{1,2}$/.test(text) && Number(text) >= 1 && Number(text) <= DAY_UNITS;
}

// 08:00 / 0800 / 2026-12-03T08:00:00 -> 当天分钟数
function parseClock(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  const matched = text.match(/(\d{1,2}):(\d{2})/);
  if (matched) {
    const h = Number(matched[1]);
    const m = Number(matched[2]);
    if (h <= 23 && m <= 59) return h * 60 + m;
  }
  const digits = text.replace(/\D/g, '');
  if (digits.length === 4) {
    const h = Number(digits.slice(0, 2));
    const m = Number(digits.slice(2));
    if (h <= 23 && m <= 59) return h * 60 + m;
  }
  if (digits.length === 3) {
    const h = Number(digits.slice(0, 1));
    const m = Number(digits.slice(1));
    if (h <= 23 && m <= 59) return h * 60 + m;
  }
  return null;
}

function dateKeyOf(value) {
  const text = String(value || '');
  const full = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (full) return full[1] + '-' + pad2(full[2]) + '-' + pad2(full[3]);
  const digits = text.replace(/\D/g, '');
  if (digits.length === 8) return digits.slice(0, 4) + '-' + digits.slice(4, 6) + '-' + digits.slice(6, 8);
  return '';
}

function weekdayOf(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (isFinite(n) && n >= 1 && n <= 7) return Math.round(n);
  const text = String(value);
  const hit = text.match(/[一二三四五六日天]/);
  if (!hit) return null;
  return '一二三四五六日'.indexOf(hit[0]) + 1 || 7;
}

// 只保留今天的占用记录，避免接口返回整周数据时误判
function isTodayOccupation(item, todayKey) {
  const rawDate = firstOf(item, DATE_KEYS);
  const parsedKey = rawDate ? dateKeyOf(rawDate) : '';
  if (parsedKey) return parsedKey === todayKey;

  const rawWeekday = firstOf(item, WEEKDAY_KEYS);
  const weekday = weekdayOf(rawWeekday);
  if (weekday) return weekday === dateUtil.todayWeekday();
  return true;
}

// 一条占用记录 -> [起始节, 结束节]；支持节次字段或 HH:mm/0800 时间字段
function occupationRange(item) {
  if (!item || typeof item !== 'object') return null;

  const startUnit = toUnit(firstOf(item, UNIT_START_KEYS));
  const endUnit = toUnit(firstOf(item, UNIT_END_KEYS));
  if (startUnit !== null) {
    const safeEnd = endUnit !== null && endUnit >= startUnit ? endUnit : startUnit;
    return [startUnit, Math.min(safeEnd, DAY_UNITS)];
  }

  let rawStart = firstOf(item, CLOCK_START_KEYS);
  let rawEnd = firstOf(item, CLOCK_END_KEYS);

  if (rawStart === null || rawEnd === null) {
    const rawRange = firstOf(item, RANGE_KEYS);
    if (rawRange !== null) {
      const text = String(rawRange);
      const clockPair = text.match(/(\d{1,2}:?\d{2})\s*[-~至]\s*(\d{1,2}:?\d{2})/);
      if (clockPair) {
        rawStart = clockPair[1];
        rawEnd = clockPair[2];
      } else {
        const unitPair = text.match(/(\d{1,2})\s*[-~至]\s*(\d{1,2})/);
        if (unitPair && Number(unitPair[1]) >= 1 && Number(unitPair[2]) <= DAY_UNITS) {
          return [Number(unitPair[1]), Number(unitPair[2])];
        }
      }
    }
  }

  // 有些接口直接把节次放在 startTime/endTime 里
  if (looksLikeUnit(rawStart) && (rawEnd === null || looksLikeUnit(rawEnd))) {
    const start = Number(rawStart);
    const end = rawEnd === null ? start : Number(rawEnd);
    return [start, Math.max(start, Math.min(end, DAY_UNITS))];
  }

  const startMin = parseClock(rawStart);
  const endMin = parseClock(rawEnd);
  if (startMin === null && endMin === null) return null;

  const from = startMin !== null ? startMin : endMin;
  const to = endMin !== null && endMin > from ? endMin : from + 45;

  const hitUnits = [];
  UNITS.forEach((unit) => {
    const unitStart = parseClock(unit.start);
    const unitEnd = parseClock(unit.end);
    if (unitStart === null || unitEnd === null) return;
    if (unitStart < to && unitEnd > from) hitUnits.push(unit.unit);
  });
  if (!hitUnits.length) return null;
  return [hitUnits[0], hitUnits[hitUnits.length - 1]];
}

// 把单元格里的节次合并成 “1-2、6-8”
function rangesText(units) {
  if (!units || !units.length) return '';
  const parts = [];
  let start = units[0];
  let prev = units[0];
  for (let i = 1; i <= units.length; i += 1) {
    const current = units[i];
    if (current === prev + 1) {
      prev = current;
      continue;
    }
    parts.push(start === prev ? String(start) : start + '-' + prev);
    start = current;
    prev = current;
  }
  return parts.join('、');
}

function normalizeRoom(raw, todayKey) {
  const name = String(raw.nameZh || raw.name || raw.roomName || '未命名教室').trim();
  const campus = (raw.campus && (raw.campus.nameZh || raw.campus.name)) || raw.campusNameZh || '';
  const building = (raw.building && (raw.building.nameZh || raw.building.name)) || raw.buildingNameZh || '';
  const seatValue = firstOf(raw, ['seatsForLesson', 'seats', 'seatNumber', 'capacity', 'seatCount']);
  const seats = Number(seatValue) || 0;
  const list = raw.roomOccupationInfoVms || raw.roomOccupationInfo || raw.occupationInfo || [];

  const occupied = {};
  let known = 0;
  let unknown = 0;
  const items = Array.isArray(list) ? list : [];
  items.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    if (!isTodayOccupation(item, todayKey)) return;
    const range = occupationRange(item);
    if (!range) {
      unknown += 1;
      return;
    }
    known += 1;
    for (let unit = range[0]; unit <= range[1]; unit += 1) occupied[unit] = true;
  });

  // 接口给了占用记录但字段完全无法识别时，按“全天占用”保守处理，避免误报空教室
  if (!known && unknown) {
    for (let unit = 1; unit <= DAY_UNITS; unit += 1) occupied[unit] = true;
  }

  const freeUnits = [];
  for (let unit = 1; unit <= DAY_UNITS; unit += 1) {
    if (!occupied[unit]) freeUnits.push(unit);
  }

  return {
    id: raw.id !== undefined ? raw.id : (raw.roomId !== undefined ? raw.roomId : name),
    name,
    campus,
    building,
    seats,
    occupied,
    freeUnits,
  };
}

function resolveFocus() {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  for (let i = 0; i < UNITS.length; i += 1) {
    const unit = UNITS[i];
    const start = dateUtil.timeToMinutes(unit.start);
    const end = dateUtil.timeToMinutes(unit.end);
    if (start === null || end === null) continue;
    if (minutes >= start && minutes < end) return { unit: unit.unit, live: true };
    if (minutes < start) return { unit: unit.unit, live: false };
  }
  return { unit: null, live: false };
}

function focusLabelOf(focus) {
  if (!focus || !focus.unit) return '今日课程已结束';
  return focus.live ? '正在上第 ' + focus.unit + ' 节' : '下一节：第 ' + focus.unit + ' 节';
}

function decorateRoom(room, focus) {
  const occupied = room.occupied || {};
  const slots = [];
  let freeCount = 0;
  for (let unit = 1; unit <= DAY_UNITS; unit += 1) {
    const busy = !!occupied[unit];
    if (!busy) freeCount += 1;
    slots.push({ unit, occupied: busy, now: !!focus.unit && focus.unit === unit });
  }

  const allFree = freeCount === DAY_UNITS;
  const allBusy = freeCount === 0;
  const isNowFree = focus.unit ? !occupied[focus.unit] : allFree;

  let statusText = '空闲 ' + freeCount + ' 节';
  let statusClass = 'partial';
  if (allBusy) {
    statusText = '今日满课';
    statusClass = 'busy';
  } else if (allFree) {
    statusText = '全天空闲';
    statusClass = 'free';
  }

  let freeText = '空闲时段 ' + rangesText(room.freeUnits);
  if (allFree) freeText = '1-' + DAY_UNITS + ' 节全天空闲';
  if (allBusy) freeText = '今天没有空闲节次';

  return Object.assign({}, room, {
    slots,
    freeCount,
    allFree,
    isNowFree,
    statusText,
    statusClass,
    freeText,
    seatText: room.seats ? room.seats + ' 座' : '座位未知',
  });
}

function compareRooms(a, b) {
  if (a.isNowFree !== b.isNowFree) return a.isNowFree ? -1 : 1;
  if (a.freeCount !== b.freeCount) return b.freeCount - a.freeCount;
  return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
}

Page({
  data: {
    todayLabel: '',
    todayKey: '',
    campuses: [],
    campusIndex: -1,
    buildings: [],
    buildingIndex: -1,
    buildingName: '',
    rooms: [],
    filter: 'all',
    countAll: 0,
    countNow: 0,
    countFree: 0,
    unitHeaders: [],
    focusLabel: '',
    nowChipText: '现在空闲',
    hasFocus: false,
    loading: false,
    loadingMore: false,
    queried: false,
    error: '',
    updatedText: '',
    total: 0,
    canLoadMore: false,
    remaining: 0,
  },

  onLoad() {
    this._base = [];
    this._decorated = [];
    this._page = 0;
    this._total = 0;
    this._updatedAt = 0;

    const focus = resolveFocus();
    this.setData({
      todayKey: dateUtil.todayStr(),
      todayLabel: dateUtil.formatDayLabel(new Date()),
      focusLabel: focusLabelOf(focus),
      nowChipText: focus.live ? '现在空闲' : '下节空闲',
      hasFocus: !!focus.unit,
      unitHeaders: UNITS.map((unit) => ({ unit: unit.unit, now: unit.unit === focus.unit })),
    });
  },

  onShow() {
    this.loadCampuses();
    if (this._base && this._base.length) {
      // 跨节次回到页面时，重新标记“当前节”
      this.applyRooms(this._updatedAt || Date.now());
      // 占用数据超过缓存时长，自动静默刷新一次
      if (Date.now() - (this._updatedAt || 0) > ROOM_CACHE_TTL) this.runQuery();
      return;
    }
    // 首次进入（真实模式）：目录已经选好但还没查询过，自动查一次，
    // 免得用户以为页面坏了；演示模式仍由 applyBuildings 里的自动查询负责
    if (
      !this._userPicked &&
      !this.data.queried &&
      !this._autoQuerying &&
      this.data.campusIndex >= 0 &&
      this.data.buildingIndex >= 0
    ) {
      this._autoQuerying = true;
      this.runQuery();
    }
  },

  onPullDownRefresh() {
    const done = () => wx.stopPullDownRefresh();
    if (!this.data.queried) {
      done();
      return;
    }
    this.runQuery().then(done, done);
  },

  async loadCampuses() {
    const cached = cache.readCache('classroom:catalog:campus');
    if (cached && !cached.stale) this.applyCampuses(cached.data);
    try {
      const data = await request.get(JWXT + '/eams-micro-server/api/v1/room/place/campus');
      cache.writeCache('classroom:catalog:campus', data || [], CATALOG_CACHE_TTL);
      this.applyCampuses(data);
    } catch (e) {
      // 目录失败保留缓存，不打断页面
    }
  },

  applyCampuses(raw) {
    const list = (raw || []).map((item) => ({
      id: item.id,
      name: item.nameZh || item.name || '',
    })).filter((item) => item.name);
    if (!list.length) return;
    const current = this.data.campuses[this.data.campusIndex];
    let index = -1;
    if (current) index = list.findIndex((item) => item.id === current.id);
    // 没有已选校区时默认选第一个：真实模式也需要一个默认值，
    // 否则 campusIndex 恒为 -1，下面的首次自动查询分支永远不可达
    if (index < 0) index = 0;
    this.setData({ campuses: list, campusIndex: index });
    if (index >= 0) this.loadBuildings(list[index].id);
  },

  onCampusChange(e) {
    const index = Number(e.detail.value);
    const campus = this.data.campuses[index];
    // 用户手动选过之后不再自动查询，交给用户点「查询」
    this._userPicked = true;
    this.resetResults();
    this.setData({ campusIndex: index, buildings: [], buildingIndex: -1, buildingName: '' });
    if (campus) this.loadBuildings(campus.id);
  },

  async loadBuildings(campusId) {
    const key = 'classroom:catalog:building:' + campusId;
    const cached = cache.readCache(key);
    if (cached && !cached.stale) this.applyBuildings(cached.data);
    try {
      const data = await request.get(
        JWXT + '/eams-micro-server/api/v1/room/place/building?campusAssoc=' + campusId
      );
      cache.writeCache(key, data || [], CATALOG_CACHE_TTL);
      this.applyBuildings(data);
    } catch (e) {
      // 目录失败保留缓存
    }
  },

  applyBuildings(raw) {
    const list = (raw || []).map((item) => ({
      id: item.id,
      name: item.nameZh || item.name || '',
    })).filter((item) => item.name);
    const current = this.data.buildings[this.data.buildingIndex];
    let index = -1;
    if (current) index = list.findIndex((item) => item.id === current.id);
    if (index < 0) index = 0;
    this.setData({
      buildings: list,
      buildingIndex: index,
      buildingName: index >= 0 ? list[index].name : '',
    });
    // 目录刚加载好时自动查询一次：演示模式让审核员直接看到数据，
    // 真实模式也避免用户以为页面坏了；用户手动切过校区/楼栋后不再自动查
    if (index >= 0 && !this.data.queried && !this._autoQuerying && !this._userPicked) {
      this._autoQuerying = true;
      this.onQuery();
    }
  },

  onBuildingChange(e) {
    const index = Number(e.detail.value);
    const building = this.data.buildings[index];
    this._userPicked = true;
    this.resetResults();
    this.setData({
      buildingIndex: index,
      buildingName: building ? building.name : '',
    });
  },

  resetResults() {
    // 切换校区/楼栋时让在途请求失效
    this._seq = (this._seq || 0) + 1;
    this._base = [];
    this._decorated = [];
    this._page = 0;
    this._total = 0;
    this._updatedAt = 0;
    this.setData({
      rooms: [],
      queried: false,
      loading: false,
      filter: 'all',
      countAll: 0,
      countNow: 0,
      countFree: 0,
      total: 0,
      canLoadMore: false,
      remaining: 0,
      updatedText: '',
      error: '',
    });
  },

  onQuery() {
    this.runQuery();
  },

  onRefresh() {
    this.runQuery();
  },

  async runQuery() {
    if (this.data.loading) return;
    const campus = this.data.campuses[this.data.campusIndex];
    const building = this.data.buildings[this.data.buildingIndex];
    if (!campus || !building) {
      // 目录还没就绪就提前退出时，必须放开自动查询锁，否则目录加载完也不会再自动查
      this._autoQuerying = false;
      this.setData({ error: '请先选择校区和楼栋' });
      return;
    }

    const todayKey = dateUtil.todayStr();
    const cacheKey = 'classroom:rooms:' + building.id + ':' + todayKey;
    // 先渲染上次结果，避免刷新时整页空白
    const cached = cache.readCache(cacheKey);
    if (cached && !this._base.length) {
      this._base = cached.data.rooms || [];
      this._total = cached.data.total || this._base.length;
      this._page = 1;
      this._updatedAt = cached.savedAt;
      this.applyRooms(cached.savedAt);
    }

    const seq = (this._seq || 0) + 1;
    this._seq = seq;
    this.setData({ loading: true, error: '', queried: true });

    try {
      const result = await this.fetchPage(1, campus.id, building.id, todayKey);
      if (seq !== this._seq) return; // 已切换楼栋，丢弃旧响应
      this._base = result.rooms;
      this._total = result.total || result.rooms.length;
      this._page = 1;
      this._updatedAt = Date.now();
      cache.writeCache(cacheKey, { rooms: this._base, total: this._total }, ROOM_CACHE_TTL);
      this.applyRooms(this._updatedAt);
    } catch (e) {
      if (seq !== this._seq) return;
      const fallback = this._base.length > 0;
      this.setData({
        loading: false,
        queried: true,
        error: fallback
          ? '刷新失败，正在显示上次结果'
          : ((e && e.message) || '空教室查询失败，请稍后重试'),
      });
      if (!fallback) this._decorated = [];
    } finally {
      this._autoQuerying = false;
    }
  },

  async fetchPage(page, campusId, buildingId, todayKey) {
    const res = await request.post(
      JWXT + '/eams-micro-server/api/v1/room/place/rooms',
      {
        currentPage: page,
        pageSize: PAGE_SIZE,
        campusAssoc: campusId,
        buildingIds: [buildingId],
        roomTypeIds: [],
        floors: [],
        minSeat: null,
        maxSeat: null,
        date: todayKey,
      }
    );

    const rows = Array.isArray(res) ? res : (res && res.data) || [];
    const pageInfo = res && (res._page_ || res.page || res.pageInfo);
    let total = 0;
    if (pageInfo) {
      total = Number(pageInfo.total || pageInfo.totalCount || pageInfo.totalElements || pageInfo.recordCount) || 0;
    }

    return {
      rooms: (Array.isArray(rows) ? rows : []).map((item) => normalizeRoom(item, todayKey)),
      total,
    };
  },

  applyRooms(timestamp) {
    const focus = resolveFocus();
    const decorated = (this._base || []).map((room) => decorateRoom(room, focus));
    decorated.sort(compareRooms);
    this._decorated = decorated;

    const counts = {
      all: decorated.length,
      now: decorated.filter((room) => room.isNowFree).length,
      free: decorated.filter((room) => room.allFree).length,
    };

    this.setData({
      queried: true,
      loading: false,
      error: '',
      rooms: this.filterList(decorated, this.data.filter),
      countAll: counts.all,
      countNow: counts.now,
      countFree: counts.free,
      total: this._total || decorated.length,
      canLoadMore: (this._total || 0) > (this._base || []).length,
      remaining: Math.max(0, (this._total || 0) - (this._base || []).length),
      updatedText: dateUtil.formatRelative(timestamp),
      unitHeaders: UNITS.map((unit) => ({ unit: unit.unit, now: unit.unit === focus.unit })),
      focusLabel: focusLabelOf(focus),
      nowChipText: focus.live ? '现在空闲' : '下节空闲',
      hasFocus: !!focus.unit,
    });
  },

  filterList(list, filter) {
    if (filter === 'now') return list.filter((room) => room.isNowFree);
    if (filter === 'free') return list.filter((room) => room.allFree);
    return list;
  },

  onFilterTap(e) {
    const key = e.currentTarget.dataset.key;
    if (!key || key === this.data.filter) return;
    this.setData({ filter: key });
    this.setData({ rooms: this.filterList(this._decorated || [], key) });
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.canLoadMore) return;
    const campus = this.data.campuses[this.data.campusIndex];
    const building = this.data.buildings[this.data.buildingIndex];
    if (!campus || !building) return;

    this.setData({ loadingMore: true });
    const seq = this._seq || 0;
    try {
      const page = this._page + 1;
      const result = await this.fetchPage(page, campus.id, building.id, dateUtil.todayStr());
      if (seq !== this._seq) return;
      this._page = page;
      this._base = (this._base || []).concat(result.rooms);
      if (result.total) this._total = Math.max(this._total, result.total);
      this._updatedAt = Date.now();
      this.applyRooms(this._updatedAt);
    } catch (e) {
      wx.showToast({ title: '加载更多失败，请重试', icon: 'none' });
    } finally {
      this.setData({ loadingMore: false });
    }
  },
});
