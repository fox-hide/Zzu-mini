// 云函数 zzuEnergy：ecard 302 补位 + 照明/空调双表计 + 校园卡余额
// 安全红线：不接收密码、不落库、不写文件、日志不打印 location / tid / accessToken / Cookie
//
// 与旧版相比补齐了这些关键点：
// 1) host/open 的 Set-Cookie 会继续带到 getToken / utilities/account；
// 2) Location 支持相对地址（用 ECARD 作为 base 解析 tid）；
// 3) getToken / account 会检查业务 code，并做数字清洗（"47.97 度" / "¥12.00"）；
// 4) 未填 lightRoom 时尝试 /utilities/config 自动取默认房间；
// 5) 余额同时兼容 ykt_balance 与 balance 字段。
const cloud = require('wx-server-sdk');
const https = require('https');
const { URL } = require('url');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const ECARD = String(process.env.ECARD_BASE_URL || 'https://ecard.v.zzu.edu.cn').replace(/\/+$/, '');
const ECARD_HOST = String(process.env.ECARD_HOST || '11');
const ECARD_ORG = String(process.env.ECARD_ORG || '2');
// 单次上游请求超时 4s（原 8s）；整次云函数调用软超时 15s（文档约定 20s，留 5s 余量）
const TIMEOUT_MS = Math.max(1000, Number(process.env.REQUEST_TIMEOUT_MS || 4000));
const SOFT_TIMEOUT_MS = Math.max(3000, Number(process.env.SOFT_TIMEOUT_MS || 15000));
const MAX_TOKEN_LENGTH = 4096;
// userToken 来自前端，做字符集校验：禁止空白与控制字符（token 实际是 JWT / base64 串），
// 既挡住注入型输入，又不会误杀格式未知但合法的 token。
const TOKEN_RE = /^[^\s\u0000-\u001f\u007f]+$/;
// 响应体上限 1MB：上游异常时可能返回超大 HTML，防止云函数内存被撑爆
const MAX_BODY_BYTES = 1024 * 1024;
// accessToken / cookie 按 userToken 做实例内存缓存（5 分钟），
// 省掉每次查询都走 host/open + getToken 两个来回；只存内存，不落库、不打日志。
const AUTH_CACHE_TTL_MS = 5 * 60 * 1000;
const AUTH_CACHE_MAX = 50;
const authCache = new Map();
// 学校一卡通：空调用电是照明用电的下一级表位，房间号 +4000
// 例：照明 101-42--83-425 -> 空调 101-42--84-4425
const AC_ROOM_OFFSET = Number(process.env.AC_ROOM_OFFSET || 4000);
const AC_LEVEL_OFFSET = Number(process.env.AC_LEVEL_OFFSET || 1);

const PATHS = {
  open: '/server/auth/host/open',
  token: '/server/auth/getToken',
  config: '/server/utilities/config',
  location: '/server/utilities/location',
  account: '/server/utilities/account',
};

const LOCATION_TYPES = ['area', 'building', 'level', 'room'];

function fail(code, message) {
  return { code: code || 'UPSTREAM_ERROR', message: message || '一卡通查询失败，请稍后重试' };
}

function baseHeaders() {
  return {
    Accept: 'application/json, text/plain, */*',
    'User-Agent': 'SWSuperApp/1.1.1()',
  };
}

function parseJson(text) {
  if (!text) return null;
  if (typeof text === 'object') return text;
  try {
    return JSON.parse(String(text));
  } catch (e) {
    return null;
  }
}

function cookiesFromSetCookie(header) {
  if (!header) return '';
  const list = Array.isArray(header) ? header : [header];
  return list
    .map((item) => String(item || '').split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function mergeCookies(left, right) {
  const map = {};
  const order = [];
  const absorb = (header) => {
    String(header || '')
      .split(';')
      .forEach((part) => {
        const item = part.trim();
        const index = item.indexOf('=');
        if (index <= 0) return;
        const name = item.slice(0, index);
        if (order.indexOf(name) === -1) order.push(name);
        map[name] = item;
      });
  };
  absorb(left);
  absorb(right);
  return order.map((name) => map[name]).join('; ');
}

function normalizeNumber(value) {
  if (typeof value === 'number' && isFinite(value)) return value;
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/,/g, '').replace(/[¥￥元度\s]/g, '');
  const matched = text.match(/-?\d+(?:\.\d+)?/);
  if (!matched) return null;
  const number = Number(matched[0]);
  return isFinite(number) ? number : null;
}

function parseTemplates(resultData) {
  const data = resultData || {};
  const list = Array.isArray(data.templateList) ? data.templateList : [];
  const map = {};
  list.forEach((item) => {
    if (item && item.code) map[String(item.code)] = item.value;
  });
  const pick = (key) => (map[key] !== undefined ? map[key] : data[key]);
  return {
    quantity: normalizeNumber(pick('quantity')),
    price: normalizeNumber(pick('price')),
    yktBalance: normalizeNumber(pick('ykt_balance')),
    balance: normalizeNumber(pick('balance')),
    status: String(data.utilityStatusName || data.statusName || data.status || '').trim(),
  };
}

// room 形如 "area-building--unit-room"（如 101-42--83-425）
function parseRoom(room, locationInfo) {
  const text = String(room || '').trim();
  const parts = text.split('--');
  const left = parts[0] || '';
  const right = parts[1] || '';
  const leftParts = left.split('-');
  const rightParts = right.split('-');
  const info = locationInfo && typeof locationInfo === 'object' ? locationInfo : {};
  return {
    utilityType: 'electric',
    bigArea: String(info.bigArea || ''),
    area: String(info.area || leftParts[0] || ''),
    building: String(info.building || leftParts[1] || ''),
    unit: String(info.unit || ''),
    level: String(info.level || rightParts[0] || ''),
    room: text,
    subArea: String(info.subArea || ''),
  };
}

// 原生 https，不自动跟随 302；返回 status / headers / text
function httpRequest(url, options) {
  const opts = options || {};
  const method = opts.method || 'GET';
  const payload = opts.body ? JSON.stringify(opts.body) : null;
  const headers = Object.assign(baseHeaders(), opts.headers || {});
  if (payload) {
    headers['Content-Type'] = 'application/json;charset=UTF-8';
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          // 超限直接掐断，避免把超大响应读进内存
          req.destroy(new Error('RESPONSE_TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers || {},
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('UPSTREAM_TIMEOUT')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function parseTid(location) {
  try {
    const parsed = new URL(location, ECARD);
    return parsed.searchParams.get('tid') || '';
  } catch (e) {
    return '';
  }
}

// 按 userToken 缓存的 accessToken / cookie（实例内存，5 分钟）
function readAuthCache(userToken) {
  const hit = authCache.get(userToken);
  if (!hit) return null;
  if (Date.now() - hit.at >= AUTH_CACHE_TTL_MS) {
    authCache.delete(userToken);
    return null;
  }
  return hit.value;
}

function writeAuthCache(userToken, value) {
  if (authCache.size >= AUTH_CACHE_MAX) {
    // 简单的容量控制：淘汰最早写入的一条（Map 保序）
    const oldest = authCache.keys().next();
    if (!oldest.done) authCache.delete(oldest.value);
  }
  authCache.set(userToken, { at: Date.now(), value });
}

// 1) host/open 拿 tid + cookie；2) getToken 换 accessToken
async function fetchAccessToken(userToken) {
  const openUrl =
    ECARD + PATHS.open +
    '?host=' + encodeURIComponent(ECARD_HOST) +
    '&org=' + encodeURIComponent(ECARD_ORG) +
    '&token=' + encodeURIComponent(userToken);

  const openRes = await httpRequest(openUrl);
  const location = openRes.headers.location || openRes.headers.Location || '';
  let cookie = cookiesFromSetCookie(openRes.headers['set-cookie']);
  if (!location) throw new Error('NO_LOCATION');
  const tid = parseTid(location);
  if (!tid) throw new Error('NO_TID');
  const tokenRes = await httpRequest(ECARD + PATHS.token, {
    method: 'POST',
    headers: cookie ? { Cookie: cookie } : {},
    body: { tid },
  });
  const tokenBody = parseJson(tokenRes.text);
  if (!tokenBody) throw new Error('PARSE_ERROR');
  if (tokenBody.code !== undefined && Number(tokenBody.code) !== 0) throw new Error('GET_TOKEN_FAILED');
  const accessToken = tokenBody.resultData && tokenBody.resultData.accessToken;
  if (!accessToken) throw new Error('NO_ACCESS_TOKEN');

  cookie = mergeCookies(cookie, cookiesFromSetCookie(tokenRes.headers['set-cookie']));
  return { accessToken, cookie };
}

// 带实例内缓存的取 token：同一 userToken 5 分钟内复用 accessToken / cookie
async function getAccessToken(userToken) {
  const cached = readAuthCache(userToken);
  if (cached) return cached;
  const value = await fetchAccessToken(userToken);
  writeAuthCache(userToken, value);
  return value;
}

async function queryLocations(accessToken, cookie, utilityType, locationType, parent) {
  const headers = { Authorization: accessToken };
  if (cookie) headers.Cookie = cookie;
  const source = parent || {};
  const body = { utilityType, locationType };
  ['area', 'building', 'unit', 'level'].forEach((key) => {
    const value = String(source[key] || '').trim();
    if (value) body[key] = value;
  });
  const res = await httpRequest(ECARD + PATHS.location, { method: 'POST', headers, body });
  const parsed = parseJson(res.text);
  if (!parsed) throw new Error('PARSE_ERROR');
  if (parsed.code !== undefined && Number(parsed.code) !== 0) throw new Error('LOCATION_FAILED');
  const resultData = parsed.resultData || {};
  const list = Array.isArray(resultData.locationList) ? resultData.locationList : [];
  return {
    locationType: resultData.locationType || locationType,
    locationList: list
      .map((item) => ({
        id: String(item.id !== undefined && item.id !== null ? item.id : (item.code !== undefined ? item.code : '')),
        name: String(item.name || item.nameZh || ''),
      }))
      .filter((item) => item.id && item.name),
    nextLocationType: resultData.nextLocationType || '',
    end: !!resultData.end,
  };
}

function locationText(info) {
  if (!info || typeof info !== 'object') return '';
  return [info.areaName, info.buildingName, info.levelName, info.roomName].filter(Boolean).join(' · ');
}

async function queryAccount(accessToken, room, cookie, locationInfo) {
  const headers = { Authorization: accessToken };
  if (cookie) headers.Cookie = cookie;
  const res = await httpRequest(ECARD + PATHS.account, {
    method: 'POST',
    headers,
    body: parseRoom(room, locationInfo),
  });
  const body = parseJson(res.text);
  if (!body) throw new Error('PARSE_ERROR');
  if (body.code !== undefined && Number(body.code) !== 0) throw new Error('ACCOUNT_FAILED');
  if (!body.resultData) throw new Error('NO_RESULT');
  return parseTemplates(body.resultData);
}

// 未填房间号时，让一卡通返回当前账号的默认电费房间
async function getDefaultLocation(accessToken, cookie) {
  const headers = { Authorization: accessToken };
  if (cookie) headers.Cookie = cookie;
  const res = await httpRequest(ECARD + PATHS.config, {
    method: 'POST',
    headers,
    body: { utilityType: 'electric' },
  });
  const body = parseJson(res.text);
  if (!body) throw new Error('PARSE_ERROR');
  if (body.code !== undefined && Number(body.code) !== 0) throw new Error('CONFIG_FAILED');
  const resultData = body.resultData || {};
  let location = resultData.location || resultData.defaultLocation || {};
  if (Array.isArray(location)) location = location[0] || {};
  if (typeof location === 'string') return { room: location };
  return location && typeof location === 'object' ? location : {};
}

function deriveAcRoom(lightRoom) {
  const text = String(lightRoom || '').trim();
  const parts = text.split('--');
  if (parts.length !== 2) return '';
  const rightParts = parts[1].split('-');
  if (rightParts.length < 2) return '';
  const level = Number(rightParts[0]);
  const roomNo = rightParts.slice(1).join('-');
  if (!isFinite(level) || !/^\d+$/.test(roomNo)) return '';
  return parts[0] + '--' + (level + AC_LEVEL_OFFSET) + '-' + (Number(roomNo) + AC_ROOM_OFFSET);
}

function compactMeter(meter) {
  return {
    quantity: meter.quantity,
    price: meter.price,
    status: meter.status,
  };
}

async function handleRequest(event) {
  const payload = event || {};
  const userToken = String(payload.userToken || '').trim();
  const lightRoom = String(payload.lightRoom || '').trim();
  const acRoom = String(payload.acRoom || '').trim();

  if (!userToken || userToken.length > MAX_TOKEN_LENGTH || !TOKEN_RE.test(userToken)) {
    return fail('INVALID_TOKEN', '登录态无效，请重新登录');
  }

  const action = String(payload.action || 'energy');

  try {
    const auth = await getAccessToken(userToken);

    if (action === 'locations') {
      const utilityType = String(payload.utilityType || 'electric');
      const locationType = String(payload.locationType || 'area');
      if (utilityType !== 'electric') return fail('INVALID_UTILITY', '暂只支持电费房间');
      if (LOCATION_TYPES.indexOf(locationType) === -1) return fail('INVALID_LOCATION', '房间层级不正确');
      try {
        const result = await queryLocations(auth.accessToken, auth.cookie, utilityType, locationType, payload);
        return { code: 'OK', data: result };
      } catch (e) {
        return fail('LOCATION_FAILED', '房间列表加载失败，请稍后重试');
      }
    }

    let locationInfo = {};
    let lightTarget = lightRoom;
    if (!lightTarget) {
      try {
        locationInfo = await getDefaultLocation(auth.accessToken, auth.cookie);
        lightTarget = String(locationInfo.room || '').trim();
      } catch (e) {
        locationInfo = {};
      }
    }
    if (!lightTarget) {
      return fail('NO_ROOM', '未获取到宿舍房间号，请在电费页点「选择房间」绑定');
    }

    const light = await queryAccount(auth.accessToken, lightTarget, auth.cookie, locationInfo);

    // 空调用电：优先用前端显式传入的 acRoom；没有则按 +4000 / 表位+1 推导
    let acTarget = acRoom;
    let acAuto = false;
    if (!acTarget) {
      acTarget = deriveAcRoom(lightTarget);
      acAuto = !!acTarget;
    }

    let ac = null;
    let acMeter = null;
    if (acTarget) {
      try {
        const meter = await queryAccount(auth.accessToken, acTarget, auth.cookie, locationInfo);
        if (meter.quantity !== null || meter.price !== null) {
          acMeter = meter;
          ac = compactMeter(meter);
        } else if (acAuto) {
          acTarget = ''; // 推导出的房间没有表计，不让前端保存一个错误房号
        }
      } catch (e) {
        if (acAuto) acTarget = '';
        ac = null; // 空调查询失败不影响照明与卡余额
      }
    }

    let balance = null;
    if (light.yktBalance !== null) balance = light.yktBalance;
    else if (light.balance !== null) balance = light.balance;
    else if (acMeter) {
      balance = acMeter.yktBalance !== null ? acMeter.yktBalance : acMeter.balance;
    }

    return {
      code: 'OK',
      data: {
        energy: {
          light: compactMeter(light),
          ac,
        },
        card: { balance },
        lightRoom: lightTarget,
        acRoom: acTarget,
        lightLabel: locationText(locationInfo),
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (e) {
    // 上游报错时丢掉该 token 的缓存，下次调用重新走 host/open，避免缓存的失效 accessToken 拖 5 分钟
    authCache.delete(userToken);
    return fail('UPSTREAM_ERROR', '电费查询失败，请稍后重试');
  }
}

// 全局软超时：上游最坏路径（open + getToken + account + 空调 account + config）
// 串起来可能超过云函数 20s 上限，这里用 Promise.race 在 15s 主动返回可读错误，
// 避免前端拿到 -504003 之类不可解释的超时。
function softTimeout(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fail('TIMEOUT', '电费查询超时，请稍后重试')), ms);
    // 云函数进程不常驻，timer 不 unref 也不会阻止返回；这里只是避免句柄悬挂
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
}

exports.main = async (event) => {
  try {
    return await Promise.race([handleRequest(event), softTimeout(SOFT_TIMEOUT_MS)]);
  } catch (e) {
    return fail('UPSTREAM_ERROR', '电费查询失败，请稍后重试');
  }
};
