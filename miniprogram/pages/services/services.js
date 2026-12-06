Page({
  data: {
    services: [
      { key: 'energy', name: '宿舍电费', desc: '照明/空调双表计 + 校园卡余额', path: '/pages/services/energy/energy' },
      { key: 'card', name: '校园卡', desc: '余额（来自 ykt_balance）', path: '/pages/services/card/card' },
      { key: 'grades', name: '成绩 / 绩点', desc: '成绩列表、GPA、排名', path: '/pages/services/grades/grades' },
      { key: 'exams', name: '考试', desc: '待考安排', path: '/pages/services/exams/exams' },
      { key: 'classroom', name: '空教室', desc: '今日教室占用一览（按楼栋查询）', path: '/pages/services/classroom/classroom' },
    ],
  },

  onTap(e) {
    wx.navigateTo({ url: e.currentTarget.dataset.path });
  },
});
