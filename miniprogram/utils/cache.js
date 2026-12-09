// 带 TTL 与版本号的 zzu:v1:* 本地缓存（支持 stale 旧快照兜底）
// 对齐 03 文档 3.2 节

const PREFIX = 'zzu:v1:';
// 「永不过期」用 Number.MAX_SAFE_INTEGER 表示。
// 不能写 Infinity：Storage 走 JSON 序列化，Infinity 会被存成 null，
// 读回来 ageMs > null（即 ageMs > 0）→ 永不过期的缓存反而立刻变 stale。
const TTL_FOREVER = Number.MAX_SAFE_INTEGER;

function writeCache(key, data, ttlMs) {
  const envelope = { v: 1, savedAt: Date.now(), ttl: ttlMs, data };
  try {
    wx.setStorageSync(PREFIX + key, envelope);
  } catch (e) {}
}

function readCache(key) {
  try {
    const raw = wx.getStorageSync(PREFIX + key);
    if (!raw || raw.v !== 1) return null;
    const ageMs = Date.now() - raw.savedAt;
    // 兼容历史数据：早期版本用 Infinity 写 ttl，落盘后被序列化成 null，
    // 这里把 null / 缺失 ttl 视为永不过期（与写入方意图一致，rooms / tasks 依赖该语义）。
    const ttl = raw.ttl === null || raw.ttl === undefined ? TTL_FOREVER : Number(raw.ttl);
    return { data: raw.data, stale: ageMs > ttl, savedAt: raw.savedAt, ageMs };
  } catch (e) {
    return null;
  }
}

function removeCache(key) {
  try {
    wx.removeStorageSync(PREFIX + key);
  } catch (e) {}
}

// 清空业务缓存，但保留 deviceId 与登录态/账号（清除缓存不应把用户踢下线）
function clearAllCache() {
  try {
    const info = wx.getStorageInfoSync();
    (info.keys || []).forEach((k) => {
      if (k.indexOf(PREFIX) !== 0) return;
      if (k === 'zzu:v1:deviceId') return;
      if (k === 'zzu:v1:scheduleTheme') return;
      if (k.indexOf('zzu:v1:auth:') === 0) return;
      wx.removeStorageSync(k);
    });
  } catch (e) {}
}

// 仅清业务快照（课表/成绩/考试/电费/目录），保留登录态、房间绑定与本地任务
// 「我的 → 清除数据缓存」用这个；退出登录才用 clearAllCache 全清
function clearDataCache() {
  const keep = ['zzu:v1:deviceId', 'zzu:v1:scheduleTheme', 'zzu:v1:rooms', 'zzu:v1:tasks'];
  try {
    const info = wx.getStorageInfoSync();
    (info.keys || []).forEach((k) => {
      if (k.indexOf(PREFIX) !== 0) return;
      if (keep.indexOf(k) >= 0) return;
      if (k.indexOf('zzu:v1:auth:') === 0) return;
      wx.removeStorageSync(k);
    });
  } catch (e) {}
}

module.exports = { writeCache, readCache, removeCache, clearAllCache, clearDataCache, PREFIX, TTL_FOREVER };
