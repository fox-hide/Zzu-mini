// 打开微信平台的《用户隐私保护指引》
// 需要在「小程序后台 → 设置 → 服务内容声明 → 用户隐私保护指引」先配置并发布
function openPrivacyContract() {
  if (typeof wx.openPrivacyContract !== 'function') {
    wx.showModal({
      title: '提示',
      content: '当前微信版本过低，无法打开《用户隐私保护指引》，请升级微信后重试。',
      showCancel: false,
    });
    return;
  }
  wx.openPrivacyContract({
    fail() {
      wx.showModal({
        title: '提示',
        content: '暂未读取到《用户隐私保护指引》，请稍后重试，或联系开发者。',
        showCancel: false,
      });
    },
  });
}

module.exports = { openPrivacyContract };
