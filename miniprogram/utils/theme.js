// 课表配色：科研低饱和（默认）/ 清亮高对比；只影响展示，不改数据
const STORAGE_KEY = 'zzu:v1:scheduleTheme';

const THEMES = [
  {
    key: 'default',
    name: '清亮配色',
    colors: ['#2f6bea', '#169b6c', '#e08a00', '#7554e8', '#e5484d'],
    gradients: [
      'linear-gradient(160deg, #4f8cff, #2f6bea)',
      'linear-gradient(160deg, #2fc28d, #169b6c)',
      'linear-gradient(160deg, #ffad4d, #e08a00)',
      'linear-gradient(160deg, #9b7bff, #7554e8)',
      'linear-gradient(160deg, #ff7b72, #e5484d)',
    ],
  },
  {
    key: 'research',
    name: '科研配色',
    colors: ['#5f7f9f', '#607a69', '#967847', '#7b668e', '#956363'],
    gradients: [
      'linear-gradient(160deg, #6a89a6, #5f7f9f)',
      'linear-gradient(160deg, #6f8a78, #607a69)',
      'linear-gradient(160deg, #a88754, #967847)',
      'linear-gradient(160deg, #877397, #7b668e)',
      'linear-gradient(160deg, #a27373, #956363)',
    ],
  },
];

function themeOf(key) {
  return THEMES.find((item) => item.key === key) || THEMES[0];
}

function getTheme() {
  try {
    const value = wx.getStorageSync(STORAGE_KEY);
    return THEMES.some((item) => item.key === value) ? value : 'research';
  } catch (e) {
    return 'research';
  }
}

function setTheme(key) {
  const next = THEMES.some((item) => item.key === key) ? key : 'research';
  try {
    wx.setStorageSync(STORAGE_KEY, next);
  } catch (e) {}
  return next;
}

function options() {
  return THEMES.map((item) => ({ key: item.key, name: item.name }));
}

function indexOf(key) {
  const index = THEMES.findIndex((item) => item.key === key);
  return index < 0 ? 0 : index;
}

function hashIndex(text, length) {
  const value = String(text || '');
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash % length;
}

function gradientFor(name, key) {
  const theme = themeOf(key || getTheme());
  return theme.gradients[hashIndex(name, theme.gradients.length)];
}

function solidFor(name, key) {
  const theme = themeOf(key || getTheme());
  return theme.colors[hashIndex(name, theme.colors.length)];
}

module.exports = {
  getTheme,
  setTheme,
  options,
  indexOf,
  themeOf,
  gradientFor,
  solidFor,
};
