# ZZU-mini · 郑大校园轻量助手（非官方）

> 给郑大学生自用的微信小程序：课表、空教室、成绩绩点、考试、宿舍电费/空调、校园卡余额，打开就能看。
>
> **非官方、只读、零密码上云**。代码完全公开，欢迎审计。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-WeChat%20Mini%20Program-07C160)
![Status](https://img.shields.io/badge/status-personal%20project-blue)

仓库：<https://github.com/fox-hide/Zzu-mini>

> 个人学习项目，未获得郑州大学官方授权，与学校官方无关。学校接口可能随时调整，项目不承诺长期可用。

## 这个项目是什么

ZZU-mini 是一个原生微信小程序，面向郑州大学学生，把平时分散在教务、门户、一卡通里的信息收拢到一个小程序里：

- 今天/本周课表、下一节课、课程详情；
- 今天各楼栋教室的占用情况，方便找空教室自习；
- 成绩、绩点、排名、待考安排；
- 宿舍照明电费、空调电费、校园卡余额；
- 登录状态保留 120 小时，不用每次打开都输账号密码。

它只做**只读查询**：不选课、不评教、不充值、不缴费、不转账，也不保存你的密码。

项目使用原生 WXML / WXSS / JavaScript，没有引入前端框架；电费部分用一个微信云函数做 302/Cookie 中转，其余请求由小程序直接发往学校系统。

## 为什么它不会泄露你的个人隐私（重点）

先说结论：

> **从当前开源代码看，开发者没有自建后端服务器、没有用户数据库；你的密码不会被存储，也不会经过云函数。课表、成绩等查询由手机直连学校；电费查询多一个无状态云函数做 302/Cookie 中转，它不保存任何数据。**

下面是具体机制，不是一句口号。

### 1. 密码：只在内存里，RSA 加密后直连学校 CAS

登录流程在小程序本地完成：

1. 你输入学号和密码；
2. 小程序向学校 CAS 拉取 RSA 公钥；
3. 密码在**手机内存**里用 RSA（PKCS#1 v1.5）加密；
4. 加密后的密码通过 HTTPS 直连 <code>cas.s.zzu.edu.cn</code>；
5. 登录结束，密码不会写入 Storage、不会上传云函数、不会写日志。

关键代码在 <code>miniprogram/utils/auth.js</code>，可以搜索 <code>encryptCredential</code>、<code>passwordLogin</code> 检查。

**云函数 <code>zzuEnergy</code> 完全收不到密码**，它只接收登录后的 token 和房间号。

### 2. 没有用户数据库，也没有开发者后端

- 没有注册/登录服务器；
- 没有云数据库、没有 MySQL、没有 Redis；
- 没有收集用户信息的后台接口；
- 没有把成绩、课表、电费写进任何数据库。

微信云开发里只部署了一个无状态云函数 <code>zzuEnergy</code>，它只做电费接口的 302/Cookie 中转：收到 token 和房间号 → 请求一卡通 → 返回结果，**不落库、不写文件、不打印敏感字段**。

云函数代码完全公开：<code>cloudfunctions/zzuEnergy/index.js</code>。

### 3. 课表、成绩、考试、空教室：手机直连学校

这些查询由小程序直接请求学校接口：

- <code>jwxt.zzu.edu.cn</code>：课表、成绩、绩点、考试、空教室；
- <code>info.s.zzu.edu.cn</code>：教学周；
- <code>authx-service.s.zzu.edu.cn</code>：可信设备。

请求只带登录 token，不经过开发者的服务器。查询结果只缓存在**你手机本地**，用于下次秒开；缓存有过期时间，退出登录/清除数据缓存会清掉。

### 4. 电费：云函数只做中转，不保存

电费接口需要处理 302 跳转和 Cookie，小程序端拿不到中间的 <code>Location</code>，所以用云函数补位：

- 云函数收到 <code>token</code>、已绑定的 <code>lightRoom / acRoom</code>，或选房间时的 <code>action: 'locations'</code> 目录筛选条件；
- 在内存里完成 <code>host/open → getToken → utilities/account</code>（房间由电费页「选择房间」按 校区 → 楼栋 → 照明/空调 → 房间 选定并保存在本地；未绑定时才回退 <code>utilities/config</code> 取默认房间）；
- 换到的 <code>accessToken</code> / Cookie 只在云函数实例内存缓存 5 分钟（最多 50 条），不落库；
- 只返回电量、电价、状态、余额（选房间时返回房间目录）；
- **不接收密码、不落库、不写文件、不打印 token/房间号/tid/accessToken**。

云函数运行在微信云开发（腾讯云）上，平台本身会有基础的函数调用日志（函数名、时间、状态等）；但当前代码没有输出任何敏感业务字段，且代码公开可审计。

### 5. 没有申请微信的敏感权限

本项目**没有**调用：

- <code>wx.getUserProfile</code> / 微信昵称头像；
- <code>wx.getPhoneNumber</code> / 手机号；
- <code>wx.getLocation</code> / 位置；
- 相册、摄像头、麦克风；
- 通讯录、日历、蓝牙、剪贴板；
- 微信运动、发票、订单等。

它只做三件事：手动输入学号密码、HTTPS 请求学校接口、本地 Storage 缓存。

### 6. 没有第三方统计、广告、推送 SDK

- 不接友盟、百度统计、Google Analytics 等统计；
- 不接广告 SDK；
- 不接推送/短信 SDK；
- 不把你的数据卖给或共享给任何第三方。

### 7. 源代码公开，可自行审计

仓库里没有任何测试账号、密码、Token 字面量；<code>.env</code>、<code>project.private.config.json</code>、私钥/证书都在 <code>.gitignore</code> 里；云函数需要哪些环境变量看根目录的 <code>.env.example</code>（只有默认值，没有真实值）。

可以重点检查：

- <code>miniprogram/utils/auth.js</code>：CAS 登录、RSA、MFA；
- <code>miniprogram/utils/request.js</code>：请求封装、401 处理；
- <code>miniprogram/store/snapshot.js</code>：本地缓存；
- <code>cloudfunctions/zzuEnergy/index.js</code>：电费中转；
- <code>.gitignore</code>：哪些文件不会入库。

### 8. 数据到底存在哪里

| 数据 | 存在哪里 | 保留多久 | 怎么删除 |
|---|---|---|---|
| 密码 | 只在内存 | 登录过程结束即释放 | 无需删除 |
| 学号 | 手机本地 Storage | 用于下次预填；退出登录仍保留 | 微信中删除小程序 / 清除小程序缓存 |
| 登录 token / refreshToken | 手机本地 Storage | 120 小时 | 退出登录立即删除 |
| 设备标识 deviceId | 手机本地 Storage | 直到重置设备标识 | 我的 → 重置设备标识（同时撤销学校侧对该设备的信任） |
| 课表/成绩/考试/空教室缓存 | 手机本地 Storage | 按 TTL 过期 | 退出登录 / 清除数据缓存 |
| 电费/空调/卡余额缓存 | 手机本地 Storage | 15 分钟 | 退出登录 / 清除数据缓存 |
| 房间绑定（校区/楼栋/照明或空调/房间号） | 手机本地 Storage | 直到更换房间或删除小程序 | 电费页「更换」/ 退出登录 / 删除小程序 |
| 课表配色偏好 | 手机本地 Storage | 直到修改 | 我的 → 课表配色 |
| 本地任务 | 手机本地 Storage | 直到你删除 | 任务右侧 × / 退出登录 |
| 云函数里的 token | 云函数内存 | 单次请求期间；换取的 accessToken / cookie 在同一实例内最多缓存 5 分钟 | 请求结束/缓存过期即释放；云函数实例回收后不保留 |
| 学校系统里的数据 | 学校服务器 | 按学校规定 | 联系学校 |

> 说明：本项目没有“注销账号”接口，因为不存在开发者账号体系。要彻底清除本地数据，在微信里删除这个小程序即可（会清空它的本地 Storage）。

### 9. 需要说清楚的边界

任何联网服务都无法承诺绝对安全，下面是客观边界：

- 登录请求会到学校 CAS，查询请求会到学校教务/一卡通；这些数据受学校系统隐私政策约束；
- 小程序运行在微信里，微信/腾讯云会按平台规则处理基础运行数据；
- token 保存在你手机本地，如果手机被他人解锁、或你把手机借给别人，理论上可能被读取；共用设备请退出登录；
- 本项目非官方，学校接口调整、风控策略变化都可能导致不可用；
- 如果你自行部署，请自己审计你部署的版本；当前仓库代码是公开的。

**开发者能拿到什么？** 当前代码下：拿不到你的密码；拿不到你的成绩/课表/电费明细；云函数只在你使用电费/校园卡相关功能时临时接触 token、房间号或房间目录的筛选条件，且不存储。开发者能看到的是微信云开发平台的基础调用统计，不包含业务数据。

选房间时，云函数会带 token 向学校请求「校区 → 楼栋 → 表类型 → 房间」目录；目录是公共宿舍房间列表，不是你的个人成绩或消费记录，且不会被写进数据库。

## 功能一览

| 模块 | 能做什么 |
|---|---|
| 首页 | 问候卡、下一节课、电费/校园卡/考试快捷卡、今日时间轴、今日任务 |
| 课表 | 周切换、7 天时间轴网格、课程详情、添加今日任务；默认科研浅色低饱和，可切回清亮配色 |
| 空教室 | 选校区/楼栋，查看今天 1-12 节每间教室占用；全部/现在空闲/全天空闲筛选；分页 |
| 成绩 | 按学年学期分组，从最近学期往前倒序；显示学期门数、学分、加权绩点与总绩点/排名 |
| 考试 | 待考安排、时间、地点、座位 |
| 电费 | 校区 → 楼栋 → 照明/空调 → 房间选择，房间列表支持上下滑动和搜索，绑定后自动保存；也支持留空自动取房间、空调 +4000 推导 |
| 校园卡 | 余额查询、刷新 |
| 登录 | CAS + RSA + MFA、可信设备、登录态 120 小时、学号预填、隐私同意 |
| 演示模式 | 审核/预览用，全站示例数据，不需要真实账号 |

## 界面预览

<p align="center">
  <img src="docs/home-preview.png" width="250" alt="首页" />
  <img src="docs/timetable-preview.png" width="250" alt="课表" />
  <img src="docs/classroom-preview.png" width="250" alt="空教室" />
</p>

<p align="center"><sub>浏览器近似渲染，非真机截图；截图为旧版清亮配色，当前默认科研浅色低饱和，可在「我的 → 课表配色」切换。</sub></p>

## 技术架构

    你的手机（微信小程序）
     ├─ 学号 + 密码 ──本地 RSA──> 学校 CAS（HTTPS 直连，密码不离开手机内存）
     ├─ 登录 token ──> 教务 / 门户 / 一卡通（HTTPS 直连，仅用于你发起的查询）
     ├─ token + 房间号 ──> 微信云函数 zzuEnergy ──> 一卡通（302/Cookie 中转）
     └─ 查询结果 ──> 手机本地 Storage 缓存（TTL，可清理）

### 小程序端

- 原生 WXML / WXSS / JavaScript，无前端框架；
- <code>utils/auth.js</code>：CAS 公钥、RSA PKCS#1 v1.5、MFA、可信设备；
- <code>utils/request.js</code>：统一请求、401/403 清理登录态、域名配置；
- <code>store/snapshot.js</code>：学期/课表/成绩/考试/电费快照，先缓存后刷新；
- <code>utils/demo.js</code>：运行时演示模式，mock 数据不接触真实账号；
- <code>utils/theme.js</code>：课表科研浅色低饱和（默认）/ 清亮两套配色，浅色底自动配深色文字，本地保存偏好；
- 成绩页按学年学期聚合、倒序排列，并计算学期加权绩点；
- 电费页用「校区 → 楼栋 → 照明/空调 → 房间」选择器，绑定结果存本地；
- 页面：首页、课表、服务、空教室、成绩、考试、电费、校园卡、登录、设置。

### 云函数 zzuEnergy

- 原生 <code>https</code>，不跟随 302，手动读取 <code>Location</code> 中的 <code>tid</code>；
- 合并 <code>Set-Cookie</code>，带到 <code>getToken</code> 和两次 <code>account</code> 请求；
- 校验上游业务 <code>code</code>，清洗「47.97 度」「¥0.57」这类数字；
- 余额兼容 <code>ykt_balance</code> / <code>balance</code>；
- 空调房间优先用选择器绑定的 <code>acRoom</code>（或手动填写的房间号）；**未绑定空调时**才按照明房号 +4000、表位 +1 兜底推导；
- <code>locations</code> 动作为房间选择器读取学校房间目录（校区 → 楼栋 → 表类型 → 房间），不落库、不写文件、不打印敏感字段。

> 说明：一卡通上游接口只接受把登录 token 放在 URL query 里（<code>host/open?token=...</code>），这是学校侧的协议限制，前端无法改变。因此平台侧的云函数调用日志、以及腾讯云的访问日志可能在短期内留存该入参；云函数本身不落库、不打日志，日志留存策略以云开发控制台的设置为准。介意的话可以在「云开发控制台 → 日志」里定期清理，或缩短日志保留时间。

### 缓存与登录态

- 统一前缀 <code>zzu:v1:</code>，带 TTL；
- 登录 token 本地 120 小时，<code>app.onLaunch</code> 冷启动恢复；
- 退出登录只删 token，保留学号用于预填；
- 「清除数据缓存」只清业务快照（课表/成绩/考试/电费/空教室目录），保留登录态、deviceId、课表配色，以及房间绑定和本地任务；要连房间绑定、本地任务一起清，用「退出登录」或删除小程序。

## 快速开始

### 1. 前置条件

- 微信开发者工具；
- 一个正式的微信小程序 AppID（测试号不能开云开发）；
- 如果要查电费：开通微信云开发，并部署 <code>zzuEnergy</code>；
- 4 个学校域名加入 request 合法域名（MFA 若下发到其它 zzu.edu.cn 子域，也要一并添加）。

### 2. 克隆/导入

    git clone https://github.com/fox-hide/Zzu-mini.git

微信开发者工具 → 导入项目 → 选择仓库根目录（内含 <code>project.config.json</code>）。

### 3. 换成你自己的配置

- <code>project.config.json</code>：把 <code>appid</code> 换成你的小程序 AppID；
- <code>miniprogram/app.js</code>：把 <code>CLOUD_ENV_ID</code> 换成你的云开发环境 ID；
- <code>project.private.config.json</code> 不会入库，开发者工具会自动生成本地配置。

> 仓库里的 AppID / 云环境 ID 是作者开发时用的，不是密码，但你直接导入可能没有权限；换成自己的即可。

### 4. 配置服务器域名

小程序后台 → 开发管理 → 开发设置 → 服务器域名 → request 合法域名：

    https://cas.s.zzu.edu.cn
    https://jwxt.zzu.edu.cn
    https://info.s.zzu.edu.cn
    https://authx-service.s.zzu.edu.cn

短信验证（MFA）的 attest 服务地址由 CAS 登录接口下发，不在上面的固定清单里。代码只接受 <code>*.zzu.edu.cn</code> 域名，不匹配时会回退到 <code>https://cas.s.zzu.edu.cn/attest</code> 并提示；如果你的账号被下发到其它子域（例如 <code>https://attest.s.zzu.edu.cn</code>），请把该域名也加进 request 合法域名，否则发验证码会报域名不合法。

<code>ecard.v.zzu.edu.cn</code> 不用加，它由云函数访问。

### 5. 部署云函数

1. 开发者工具「云开发」→ 开通/选择环境；
2. 右键 <code>cloudfunctions/zzuEnergy</code> → 上传并部署：云端安装依赖；
3. 云开发控制台 → <code>zzuEnergy</code> → 配置：超时 20 秒、内存 256MB。

云函数的环境变量都有代码内默认值，不配也能跑；要改一卡通地址或超时，参考根目录的 <code>.env.example</code>（单请求 <code>REQUEST_TIMEOUT_MS=4000</code>、整次调用软超时 <code>SOFT_TIMEOUT_MS=15000</code>，软超时必须小于控制台配的 20 秒）。

> 房间选择器需要最新的 <code>zzuEnergy</code>（新增 <code>locations</code> 动作）。如果你之前部署过旧版，请重新上传部署。

### 6. 运行

- 直接编译，登录页点「演示模式（审核 / 预览）」可以先看全部页面；
- 真实数据需要郑大账号登录；
- 电费页点「选择房间」，按 校区 → 楼栋 → 照明/空调 → 房间 选择；绑定后自动保存；
- 也可以不选空调，按照明 +4000 自动推导；找不到时可展开「手动输入房间号」。

## 配置项

| 配置 | 位置 | 说明 |
|---|---|---|
| 小程序 AppID | <code>project.config.json</code> | 换成自己的 |
| 云开发环境 ID | <code>miniprogram/app.js</code> → <code>CLOUD_ENV_ID</code> | 电费云函数所在环境 |
| 服务器域名 | 小程序后台 | 4 个学校域名（+ MFA 实际下发的 zzu.edu.cn 子域） |
| 云函数超时/内存 | 云开发控制台 | 20 秒 / 256MB（代码内另有 15 秒软超时） |
| 云函数环境变量 | <code>.env.example</code> | 复制为 <code>.env</code> 或配到控制台；全部有默认值 |
| Mock 强制开关 | <code>miniprogram/utils/mock.js</code> | 开发时可改为 true |
| 演示模式 | 登录页入口 | 运行时 mock，不影响真实数据 |
| 登录态时长 | <code>miniprogram/app.js</code> → <code>SESSION_TTL</code> | 默认 120 小时 |
| 空调推导偏移 | <code>cloudfunctions/zzuEnergy/index.js</code> | AC_ROOM_OFFSET=4000、AC_LEVEL_OFFSET=1 |
| 课表配色 | 我的 → 课表配色 | 科研浅色（默认）/ 清亮，本地保存 |

## 目录结构

    zzu-mini/
    ├── project.config.json            # 小程序 AppID / 云函数根目录
    ├── .gitignore                     # 排除私有配置、依赖、私钥、日志
    ├── .env.example                   # 云函数环境变量示例（无真实值）
    ├── README.md
    ├── 发布指南.md                     # 上传体验版/审核的检查清单
    ├── LICENSE
    ├── docs/                          # 预览图
    ├── cloudfunctions/
    │   └── zzuEnergy/                 # 电费 302/Cookie 中转 + 照明/空调/余额
    │       ├── index.js
    │       └── package.json
    └── miniprogram/
        ├── app.js / app.json / app.wxss
        ├── sitemap.json
        ├── components/demo-banner/    # 演示模式顶部提示
        ├── utils/                     # auth / request / cache / date / errors / mock / demo / privacy / theme
        ├── store/snapshot.js          # 快照与缓存
        └── pages/
            ├── login/  home/  schedule/  settings/
            └── services/
                ├── energy/  card/  grades/  exams/  classroom/
                └── services.js

## 演示模式

登录页底部有「演示模式（审核 / 预览）」：

- 不登录直接进首页；
- 所有数据来自 <code>utils/mock.js</code>，不读取真实账号；
- 各页面顶部显示「演示数据 · 仅供审核 / 预览」；
- 「我的」页可退出演示，回到登录页；
- 演示模式不会覆盖真实房间号、任务和登录态：演示里的房间绑定与任务只存在内存中，退出即丢弃，也不写 Storage；
- 示例里的校区、楼栋、房间号全部是虚构编码（<code>999-99--83-101</code> 这类），不对应任何真实宿舍。

## 安全边界与已知限制

- 本项目**非官方**，未获得郑州大学授权，与学校官方无关；
- 只做只读查询，不提供选课、评教、充值、缴费、转账；
- 学校接口可能变更、限流或风控，项目不承诺可用性；
- 电费依赖微信云开发；校园卡余额依赖一卡通返回 <code>ykt_balance</code>/<code>balance</code>；
- 空调房间优先由电费页「选择房间」选定并记住；未绑定空调时云函数才按 +4000 / 表位 +1 兜底推导，个别楼栋可能不同，可手动选择或填写覆盖；
- token 存在手机本地，共用设备请退出登录；
- 本项目没有账号注销接口，彻底删除本地数据请在微信里删除小程序；
- 请遵守学校系统与微信小程序平台的规定，不要高频请求或用于商业用途。

## 常见问题

**Q：为什么每次都要登录？**
A：登录 token 会在本地保留 120 小时；如果过期或你退出登录，需要重新输入密码。信任设备只免短信，不等于免登录。

**Q：为什么电费需要云函数？**
A：一卡通电费接口需要读取 302 响应里的 <code>tid</code> 和 <code>Set-Cookie</code>，小程序端拿不到中间响应，所以用一个无状态云函数中转。

**Q：为什么成绩/课表不需要云函数？**
A：教务接口支持直接带 <code>Authorization</code> + <code>X-Id-Token</code> 请求，不需要 302 中转。

**Q：为什么空调房号是照明 +4000？**
A：电费页「选择房间」可以直接选空调房间，选完会记住，这是主路径。只有没绑定空调房间时，云函数才按学校一卡通当前规则兜底推导：空调用电是照明用电的下一级表位（表位 +1），房间号 +4000；个别楼栋规则不同时，用选择器或手动填写 <code>acRoom</code> 覆盖即可。

**Q：房间选择器加载失败？**
A：先确认 <code>zzuEnergy</code> 已重新部署到最新版（含 <code>locations</code> 动作），云函数超时 20 秒；仍失败可在电费页展开「手动输入房间号」。

**Q：换宿舍后要重新选吗？**
A：不用重新登录。电费页点「更换」，重新走一遍 校区 → 楼栋 → 照明/空调 → 房间，保存后下次直接查询。

**Q：成绩为什么按学期分组？**
A：成绩接口本身按课程返回，页面按「2024-2025 第一学期」这种学年学期聚合，并从最近学期往前排序；学期绩点按有绩点课程的学分加权，仅供参考。

**Q：为什么电费显示「暂无空调表计」？**
A：该楼没有空调表位，或默认推导的空调房号不对；点「选择房间」选到空调房间（或手动填正确的空调房号）再刷新。

**Q：提示域名不合法？**
A：把 4 个学校域名（以及 MFA 实际下发的 zzu.edu.cn 子域）加入小程序后台 request 合法域名；开发者工具的「不校验合法域名」只对模拟器有效。

**Q：怎么彻底删除我的数据？**
A：退出登录删除 token；在微信里删除小程序（或清除小程序缓存）会清空本地 Storage；学校系统里的数据需联系学校。

## 参与贡献

欢迎提 Issue / PR，但请注意：

- 不要提交任何真实学号、密码、Token、房间号、Cookie；
- 不要提交 <code>.env</code>、<code>project.private.config.json</code>、私钥/证书；
- 涉及接口的改动请在 PR 里说明测试方式；
- 新增功能请优先复用 <code>utils/</code> 和 <code>store/snapshot.js</code> 的现有封装；
- 提交前请确认 <code>project.private.config.json</code> 没有被 <code>git add</code>。

## License

本项目使用 [MIT License](LICENSE)。

你可以自由使用、修改、分发，但请保留版权声明；因使用本项目产生的风险由使用者自行承担。

## 免责声明

本项目为非官方、非商业的学生个人项目，与郑州大学官方无关；仅用于个人学习和校园信息查询，不提供选课、评教、充值、缴费等服务。使用者应遵守学校相关系统与微信小程序平台的规定，因使用本项目产生的风险由使用者自行承担。

如果这个项目对你有帮助，欢迎 Star ⭐
