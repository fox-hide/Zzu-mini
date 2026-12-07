// 课表配色：科研低饱和（默认）/ 清亮高对比；只影响展示，不改数据
const STORAGE_KEY = 'zzu:v1:scheduleTheme';

const THEMES = [
  {
    key: 'default',
    name: '清亮配色',
    colors: ['#2f6bea', '#169b6c', '#e08a00', '#7554e8', '#e5484d'],
    textColor: '#ffffff',
    subTextColor: 'rgba(255, 255, 255, 0.86)',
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
    // 参考「海洋清风」：青、浅青、鼠尾草、蜜桃、雾蓝；浅色底配深色字
    colors: ['#7ed3dc', '#8fd6e8', '#a6c9c3', '#f7b6a5', '#bbc7d6'],
    textColor: '#2f3e50',
    subTextColor: 'rgba(47, 62, 80, 0.68)',
    gradients: [
      'linear-gradient(160deg, #a5e4e9, #7ed3dc)',
      'linear-gradient(160deg, #b5e8f1, #8fd6e8)',
      'linear-gradient(160deg, #c3ded9, #a6c9c3)',
      'linear-gradient(160deg, #fbd1c6, #f7b6a5)',
      'linear-gradient(160deg, #d2dbe7, #bbc7d6)',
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

function textColor(key) {
  return themeOf(key || getTheme()).textColor;
}

function subTextColor(key) {
  return themeOf(key || getTheme()).subTextColor;
}

module.exports = {
  getTheme,
  setTheme,
  options,
  indexOf,
  themeOf,
  gradientFor,
  solidFor,
  textColor,
  subTextColor,
};
