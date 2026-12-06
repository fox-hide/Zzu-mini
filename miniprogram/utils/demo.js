// 运行时演示模式：不登录，所有查询走 utils/mock.js 的示例数据
// 仅用于审核 / 预览；设置页可退出
const KEY = 'zzu:v1:demo';

function isDemoMode() {
  try {
    return wx.getStorageSync(KEY) === true;
  } catch (e) {
    return false;
  }
}

// 进入/退出演示时清掉业务快照，避免真实数据和演示数据互相串
function clearDemoData() {
  const exact = [
    'zzu:v1:term',
    'zzu:v1:energy',
    'zzu:v1:exams',
    'zzu:v1:grades',
    'zzu:v1:gpa',
    'zzu:v1:user',
  ];
  const prefixes = ['zzu:v1:timetable:', 'zzu:v1:classroom:'];
  try {
    const info = wx.getStorageInfoSync();
    (info.keys || []).forEach((key) => {
      if (exact.indexOf(key) >= 0) {
        wx.removeStorageSync(key);
        return;
      }
      if (prefixes.some((p) => key.indexOf(p) === 0)) {
        wx.removeStorageSync(key);
      }
    });
  } catch (e) {}
}

function enableDemo() {
  try {
    wx.setStorageSync(KEY, true);
  } catch (e) {}
  clearDemoData();
}

function disableDemo() {
  // 只有确实处于演示模式时才清数据，避免真实登录时误清正常缓存
  const wasDemo = isDemoMode();
  try {
    wx.removeStorageSync(KEY);
  } catch (e) {}
  if (wasDemo) clearDemoData();
}

module.exports = { isDemoMode, enableDemo, disableDemo, clearDemoData };
