# 郑州大学轻量校园小程序（非官方）— Phase 0 工程骨架

> 架构关键词：**小程序直连为主、云函数补位、离线快照、零密码上云**。
> 本工程为可运行骨架：登录（CAS + RSA + MFA + 可信设备）、首页、课表、服务入口（电费/校园卡/成绩/考试/空教室）、我的/设置。
> 真实学号、密码、房间号、Token 均**不**写入源码或配置文件，运行时获取；本地 storage 只保存学号（用于预填）和 token（用于 120 小时免登录），密码不落盘。禁止硬编码测试设备 ID、真实学号、密码或 Token。

---

## 1. 目录结构

```text
zzu-mini/
├── project.config.json            # miniprogramRoot / cloudfunctionRoot
├── README.md
├── .gitignore
├── cloudfunctions/
│   └── zzuEnergy/                 # ecard 302 补位 + 照明/空调双表计 + 卡余额
│       ├── package.json
│       └── index.js
└── miniprogram/
    ├── app.js / app.json / app.wxss
    ├── sitemap.json
    ├── utils/                     # auth / request / cache / date / errors / mock
    ├── store/snapshot.js          # 统一快照管理
    └── pages/
        ├── login/  home/  schedule/  settings/
        └── services/ (energy/ card/ grades/ exams/ classroom/)
```

---

## 2. 导入微信开发者工具

1. 打开微信开发者工具，选择「导入项目」。
2. 目录选择本项目根目录（内含 `project.config.json`）。
3. AppID：预览布局可用「测试号 / touristappid」；**要使用云函数 `zzuEnergy` 必须填自己的 AppID 并开通云开发**。
4. 编译类型保持「小程序」。

> 项目默认开启域名校验（`urlCheck: true`）；开发期如需临时跳过，可在开发者工具「详情 → 本地设置」中取消勾选「不校验合法域名」，但正式发布前必须在小程序后台配置合法域名（见第 4 节）。

---

## 3. 快速预览（Mock 兜底开关）

未连接校园网、未配置云环境时，把开关打开即可预览全部页面布局：

```js
// miniprogram/utils/mock.js
const USE_MOCK_FALLBACK = false;  // 改为 true 可强制走示例数据
// 也可以在登录页点「演示模式（审核 / 预览）」，运行时使用示例数据
```

开启后：
- 直连接口（课表/成绩/考试/空教室）返回**脱敏示例数据**（字段结构与真实接口一致）；
- 电费/卡余额返回模拟云函数结果（照明 47.97 度、空调 13.98 度、电价 0.57、卡余额 0.00）；
- 无需登录即可浏览首页/课表/服务页布局。

Mock 数据均为虚构，不含任何真实账号信息。

---

## 4. 服务器域名白名单（正式版）

在小程序后台「开发管理 → 开发设置 → 服务器域名」配置以下 **request 合法域名**（均 HTTPS）：

| 域名 | 用途 |
|---|---|
| `https://cas.s.zzu.edu.cn` | 统一认证（公钥 / 登录 / MFA） |
| `https://jwxt.zzu.edu.cn` | 教务（课表/成绩/绩点/考试/空教室） |
| `https://info.s.zzu.edu.cn` | 综合门户（教学周 / 卡列表兜底） |
| `https://authx-service.s.zzu.edu.cn` | 可信设备管理 |

> 开发期如需临时跳过白名单校验，可在开发者工具本地设置中关闭「校验合法域名」；真机/正式版必须配置。一卡通域名 `ecard.v.zzu.edu.cn` 由云函数访问，小程序端无需配置。

---

## 5. 部署 zzuEnergy 云函数

1. 用**自己的 AppID** 创建项目并开通「云开发」。
2. 在开发者工具中，右键 `cloudfunctions/zzuEnergy` → 「上传并部署：云端安装依赖」。
3. 确认云函数环境已初始化（`app.js` 的 `wx.cloud.init()`；如有多环境，指定 `env`）。
4. 云函数配置建议：**超时 20 秒、内存 256MB**。函数内单次上游请求超时 8 秒，默认 3 秒容易在中转 302/换 token 时被掐断。
5. 照明房间号可以留空：云函数会先调用 `/server/utilities/config` 取账号默认**照明**房间，成功后前端自动回填并保存；空调默认按照明房号 **+4000、表位 +1** 自动推导（如 `101-42--83-425` → `101-42--84-4425`），也可手动填 `acRoom` 覆盖。取不到照明房间时再手动填写 `area-building--unit-room`。

**云函数安全约束（已实现）**：
- 只接收 `{ userToken, lightRoom, acRoom }`，token 为空 / 超长直接拒绝；lightRoom 可留空走默认房间；
- `host/open` 禁止跟随 302（Node 原生 `https`），只解析 `Location` 中的 `tid`；
- `getToken` 只做一次，复用同一 `accessToken` 连续查照明与空调两套表计；
- 不接收密码、不落库、不写文件、日志不打印 `location`/`tid`/`accessToken`；
- `acRoom` 为空时按照明房号 **+4000 / 表位 +1** 自动推导；推导失败或该楼无空调 → 返回 `ac:null`，前端显示「该楼暂无空调表计」，不显示 0 度。

> 若「宿舍电费」提示云函数调用失败：先确认云开发环境、`zzuEnergy` 已上传部署、超时已设为 20 秒。若提示「未获取到宿舍房间号」：手动填写 `area-building--unit-room` 后再刷新。

---

## 6. 登录与可信设备

- 首次启动本地生成唯一 `deviceId`：`zzu-mini-<12位十六进制>`（`app.js`），**禁止使用 `ZZU.Py`**。
- 登录流程：`GET /token/jwt/publicKey` → PKCS#1 v1.5 加密（`__RSA__` 前缀）→ query 参数 `POST passwordLogin` → 如需 MFA：`mfa/detect` 拿 `state` → `initByType/securephone` + `send` + `valid` → **用同一个 `state` 登录**。
- 关键防坑：`valid` 与 `login` 之间**不要**再次 `detect`，否则触发 `exception.mfa.verify.error`。
- 登录页「信任此设备」会调用 `trustUsedAgent`（注意上游字段拼写为 `acknowleged`）；它只用于**免短信验证**，不等于免登录。
- 登录成功后 token 写入本地 `zzu:v1:auth:session`，有效期 **120 小时**；`app.onLaunch` 冷启动自动恢复，期间打开小程序不用重新登录。
- 学号写入 `zzu:v1:auth:account`，登录页只预填学号，密码每次手输、不落盘。
- 接口返回 401/403 时自动清除本地 token 并跳回登录页（学号仍预填）。

**待接入确认**（对照 `ZZU.Py`）：`appId` / `osType` 常量、MFA 中间接口（`initByType/securephone`、`send`、`valid`）的精确路径与参数名、`passwordLogin`/`mfa/detect` 响应字段名。这些在当前骨架中已用占位符与最佳猜测实现，联调时以实测为准。

> RSA 加解密在 `utils/auth.js` 用 `BigInt`（ES2020）实现，需较新的基础库（微信开发者工具及现代 iOS/Android 微信均支持）；如遇旧环境兼容问题，可替换为 `jsencrypt` 等成熟库。

---

## 7. 缓存与离线快照

- 统一前缀 `zzu:v1:`，带 TTL 与版本号（`utils/cache.js`）。
- 页面 `onShow` 先读本地缓存秒开渲染，再后台静默刷新；请求失败保留旧快照，顶部提示「更新于 X 分钟前 / 离线快照」。
- 考试接口 `result=0 && data=[]` 渲染为「暂无待考安排」，不是错误。
- 「退出登录」清空业务缓存并删除登录 token，但**保留学号与 deviceId**；「清除数据缓存」只清业务数据，**保留登录态和 deviceId**。如需重置设备标识，见「我的 → 重置设备标识」。
- 登录态键：`zzu:v1:auth:session`（120h）、`zzu:v1:auth:account`（学号，仅预填）。

---

## 8. 安全红线

- 不读取 / 不输出 `.env.local` 中的真实账号、密码、房间号。
- 代码中不硬编码测试设备 ID、真实学号、密码、Token。
- 密码只在小程序内存中，RSA 加密后直连 CAS，不落盘、不上云、不写日志。
- 免登录依赖本地 token（`zzu:v1:auth:session`，120 小时），不保存密码；退出登录会立即删除 token。

---

## 9. 首页 / 课表 / 空教室（2026-12 改版）

- 首页顶部欢迎条改为浅色问候卡（问候语 + 姓名首字头像 + 周次日期 + 同步状态），下一节课、快捷卡、时间轴一并卡片化；
- 今日任务支持点每条末尾的「×」删除，增删改会同步「今日时间轴」；
- 登录页提供「演示模式（审核 / 预览）」，全站示例数据、页面顶部有演示提示，审核无需登录；
- 课表页改为「浅色周卡 + 7 天时间轴网格」，课程块按节次绝对定位，点块可看详情 / 添加今日任务；
- 空教室页改为「今日教室 × 1-12 节」占用网格，灰色「占」为有课、白色为空闲，支持「现在空闲 / 全天空闲」筛选与分页加载；
- 宿舍电费 / 校园卡：`zzuEnergy` 补齐 Cookie、相对 302、业务 code 与数字解析，支持留空自动取照明房间、按照明房号 +4000 推导空调房号；校园卡页可直接「刷新余额」；
- 节次时间表在 `miniprogram/utils/date.js` 的 `UNIT_TIMES` 中统一维护。

详细改动、可调参数与验证步骤见 [`修改说明.md`](修改说明.md)。

> 正式发布（服务器域名、云开发部署、隐私指引、审核、备案）的完整步骤见 [`发布指南.md`](发布指南.md)。

---

## 免责声明

本项目为非官方、非商业的学生个人项目，与郑州大学官方无关；仅用于个人学习和校园信息查询，不提供选课、评教、充值、缴费等服务。使用者应遵守学校相关系统与微信小程序平台的规定，因使用本项目产生的风险由使用者自行承担。
