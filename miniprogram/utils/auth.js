// CAS 登录鉴权：
// GET /token/jwt/publicKey -> PKCS#1 v1.5 加密（加 __RSA__ 前缀）
// -> query 参数 POST passwordLogin -> MFA send/valid -> 可选 trustUsedAgent 设为可信设备。
//
// 关键防踩坑：MFA 全程复用同一个 state，valid 成功后直接用该 state 登录，
// 严禁在 valid 与 login 之间重复调用 mfa/detect（会触发 exception.mfa.verify.error）。
const { ApiError, getErrorMessage } = require('./errors');

const CAS = 'https://cas.s.zzu.edu.cn';
const AUTHX = 'https://authx-service.s.zzu.edu.cn';

// 与 ZZU.Py / 实测对齐的登录参数
const CAS_APP_ID = 'com.supwisdom.zzu';
const CAS_OS_TYPE = 'android';
const MFA_ATTEST_FALLBACK = 'https://cas.s.zzu.edu.cn/attest';
// MFA attest 域名由上游响应下发，必须白名单校验：只允许 *.zzu.edu.cn（含裸域），
// 避免被上游异常数据或中间人引导到校外域名发送 gid / 验证码。
const ATTEST_HOST_SUFFIX = '.zzu.edu.cn';
const ATTEST_HOST_EXACT = 'zzu.edu.cn';

function isTrustedAttestHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  return host === ATTEST_HOST_EXACT || host.slice(-ATTEST_HOST_SUFFIX.length) === ATTEST_HOST_SUFFIX;
}

// 与 request.js 对齐：底层 errMsg 只放 detail，用户只看到可读文案
function networkError(err) {
  const errMsg = (err && err.errMsg) || '';
  let code = 'NETWORK_ERROR';
  if (/timeout/i.test(errMsg)) code = 'NETWORK_TIMEOUT';
  else if (/not in domain list|url not in domain|domain list/i.test(errMsg)) code = 'DOMAIN_NOT_CONFIGURED';
  const error = new ApiError(code, getErrorMessage(code));
  error.detail = errMsg;
  return error;
}

// ---------- RSA (PKCS#1 v1.5) 纯 JS 实现 ----------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToBytes(b64) {
  const clean = String(b64).replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '=') break;
    const v = B64.indexOf(c);
    if (v < 0) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

function bytesToBigInt(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex ? BigInt('0x' + hex) : 0n;
}

function bigIntToBytes(bn, length) {
  let hex = bn.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  if (bytes.length < length) {
    const padded = new Uint8Array(length);
    padded.set(bytes, length - bytes.length);
    return padded;
  }
  return bytes;
}

function modPow(base, exp, mod) {
  let result = 1n;
  base = base % mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    exp >>= 1n;
    base = (base * base) % mod;
  }
  return result;
}

function readDERLength(bytes, offset) {
  const first = bytes[offset];
  if (first < 0x80) return { length: first, offset: offset + 1 };
  const numBytes = first & 0x7f;
  let length = 0;
  for (let i = 0; i < numBytes; i++) length = length * 256 + bytes[offset + 1 + i];
  return { length, offset: offset + 1 + numBytes };
}

// 解析 SubjectPublicKeyInfo 中的 (n, e)。
// DER 是嵌套结构：SEQUENCE{ SEQUENCE{ OID, NULL }, BIT STRING{ 0x00, SEQUENCE{ INTEGER n, INTEGER e } } }
function parseRsaPublicKey(pem) {
  const body = String(pem)
    .replace(/-----BEGIN PUBLIC KEY-----/, '')
    .replace(/-----END PUBLIC KEY-----/, '')
    .replace(/\s+/g, '');
  const bytes = base64ToBytes(body);

  function stripLeadingZero(b) {
    let s = 0;
    while (s < b.length - 1 && b[s] === 0x00) s++;
    return b.slice(s);
  }

  let p = 0;
  p++; // 顶层 SEQUENCE 的 tag
  const outerLen = readDERLength(bytes, p);
  p = outerLen.offset; // 进入顶层内容

  p++; // AlgorithmIdentifier SEQUENCE 的 tag
  const algLen = readDERLength(bytes, p);
  p = algLen.offset + algLen.length; // 跳过算法标识

  p++; // BIT STRING 的 tag
  const bsLen = readDERLength(bytes, p);
  p = bsLen.offset;
  p++; // 跳过 unused-bits 计数

  p++; // RSAPublicKey SEQUENCE 的 tag
  const seqLen = readDERLength(bytes, p);
  p = seqLen.offset;

  p++; // INTEGER n 的 tag
  const nLen = readDERLength(bytes, p);
  p = nLen.offset;
  const nBytes = stripLeadingZero(bytes.slice(p, p + nLen.length));
  p += nLen.length;

  p++; // INTEGER e 的 tag
  const eLen = readDERLength(bytes, p);
  p = eLen.offset;
  const eBytes = stripLeadingZero(bytes.slice(p, p + eLen.length));

  return { n: nBytes, e: eBytes };
}

// 手动 UTF-8 编码（小程序运行时不一定有 TextEncoder）
function utf8Encode(str) {
  const s = String(str);
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    let code = s.codePointAt(i);
    if (code > 0xffff) i++; // 代理对占两个码元
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

// PKCS#1 v1.5 的填充字节必须是不可预测的随机数。
// 小程序端 wx.getRandomValues 是异步接口（基础库 2.15.0+，返回 ArrayBuffer），所以加密流程改为 async；
// 取不到时（老基础库 / 单测环境）退回 Math.random —— 这是已知的安全妥协：
// 密码仍经 HTTPS 传输，弱随机只影响填充字节的抗预测性，不改变密文结构。
function fallbackRandomBytes(len) {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

function randomBytes(len) {
  return new Promise((resolve) => {
    const api = typeof wx !== 'undefined' && wx && wx.getRandomValues;
    if (typeof api !== 'function') {
      resolve(fallbackRandomBytes(len));
      return;
    }
    try {
      api.call(wx, {
        length: len,
        success(res) {
          const raw = res && res.randomValues;
          if (!raw) {
            resolve(fallbackRandomBytes(len));
            return;
          }
          const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
          resolve(bytes.length >= len ? bytes.slice(0, len) : fallbackRandomBytes(len));
        },
        fail() {
          resolve(fallbackRandomBytes(len));
        },
      });
    } catch (e) {
      resolve(fallbackRandomBytes(len));
    }
  });
}

// PKCS#1 填充要求全为非零字节：多取一批再过滤；极端情况用兜底补齐，保证长度正确
async function randomNonZeroBytes(len) {
  const out = new Uint8Array(len);
  let filled = 0;
  let round = 0;
  while (filled < len && round < 4) {
    round++;
    const batch = await randomBytes(Math.max(16, (len - filled) * 2));
    for (let i = 0; i < batch.length && filled < len; i++) {
      if (batch[i] !== 0) out[filled++] = batch[i];
    }
  }
  while (filled < len) out[filled++] = Math.floor(Math.random() * 255) + 1;
  return out;
}

async function rsaEncryptPkcs1(plainStr, pem) {
  const { n, e } = parseRsaPublicKey(pem);
  const k = n.length; // 模数字节长度
  const plainBytes = utf8Encode(plainStr);

  const em = new Uint8Array(k);
  em[0] = 0x00;
  em[1] = 0x02;
  const psLen = k - 3 - plainBytes.length;
  if (psLen < 8) throw new ApiError('PARSE_ERROR', '待加密内容过长');
  em.set(await randomNonZeroBytes(psLen), 2);
  em[2 + psLen] = 0x00;
  em.set(plainBytes, 2 + psLen + 1);

  const m = bytesToBigInt(em);
  const mod = bytesToBigInt(n);
  const exp = bytesToBigInt(e);
  const c = modPow(m, exp, mod);
  return bytesToBase64(bigIntToBytes(c, k));
}

async function encryptCredential(plain, pem) {
  return '__RSA__' + (await rsaEncryptPkcs1(plain, pem));
}

// ---------- CAS HTTP ----------

function casGet(path) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: CAS + path,
      method: 'GET',
      dataType: '其他', // 公钥是 PEM 文本，禁止按 JSON 解析
      responseType: 'text',
      header: { Accept: 'application/json, text/plain, */*', 'User-Agent': 'SWSuperApp/1.1.1()' },
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new ApiError('UPSTREAM_HTTP_ERROR', `认证服务异常（${res.statusCode}）`, res.statusCode));
          return;
        }
        resolve(res.data);
      },
      fail(err) {
        reject(networkError(err));
      },
    });
  });
}

// 登录参数是 query string，不是 JSON body（对齐 03 文档 2.4.1）
function casPostQuery(path, params) {
  const qs = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null)
    .map((k) => `${k}=${encodeURIComponent(params[k])}`)
    .join('&');
  const url = CAS + path + (qs ? '?' + qs : '');
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'POST',
      header: { Accept: 'application/json, text/plain, */*', 'User-Agent': 'SWSuperApp/1.1.1()' },
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new ApiError('UPSTREAM_HTTP_ERROR', `认证服务异常（${res.statusCode}）`, res.statusCode));
          return;
        }
        resolve(res.data);
      },
      fail(err) {
        reject(networkError(err));
      },
    });
  });
}

// GET + query 参数（部分 CAS 端点是 GET，如 initByType/securephone）
function casGetQuery(path, params) {
  const qs = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null)
    .map((k) => `${k}=${encodeURIComponent(params[k])}`)
    .join('&');
  const url = CAS + path + (qs ? '?' + qs : '');
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      header: { Accept: 'application/json, text/plain, */*', 'User-Agent': 'SWSuperApp/1.1.1()' },
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new ApiError('UPSTREAM_HTTP_ERROR', `认证服务异常（${res.statusCode}）`, res.statusCode));
          return;
        }
        resolve(res.data);
      },
      fail(err) {
        reject(networkError(err));
      },
    });
  });
}

function checkCasOk(res) {
  if (res && typeof res === 'object' && 'code' in res && Number(res.code) !== 0) {
    throw new ApiError('UPSTREAM_BUSINESS_ERROR', res.message || res.msg || '认证失败');
  }
}

// attest 地址只接受 zzu.edu.cn 域名；不合法时回退默认地址并提示
function resolveAttestUrl(raw) {
  const fallback = MFA_ATTEST_FALLBACK.replace(/\/+$/, '');
  const text = String(raw || '').trim();
  if (!text) return fallback;
  // 不依赖 URL 构造器（小程序运行时未必有），只取 scheme://host 段
  const matched = /^https?:\/\/([^/?#]+)/i.exec(text);
  const host = matched ? matched[1].replace(/:\d+$/, '') : '';
  if (host && isTrustedAttestHost(host)) return text.replace(/\/+$/, '');
  wx.showToast({ title: '验证服务地址异常，已使用默认地址', icon: 'none' });
  return fallback;
}

// POST JSON 到 attest 域名；调用前已由 resolveAttestUrl 做过白名单校验
function postJson(url, body) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'POST',
      data: body,
      header: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'SWSuperApp/1.1.1()',
      },
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new ApiError('UPSTREAM_HTTP_ERROR', `认证服务异常（${res.statusCode}）`, res.statusCode));
          return;
        }
        resolve(res.data);
      },
      fail(err) {
        reject(networkError(err));
      },
    });
  });
}

// 把可能为字符串 / ArrayBuffer 的响应统一转成文本
function toText(x) {
  if (typeof x === 'string') return x;
  if (x instanceof ArrayBuffer) {
    const bytes = new Uint8Array(x);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
  return '';
}

function extractPem(res) {
  const t = toText(res);
  if (t.indexOf('BEGIN') >= 0) return t;
  if (!res) return null;
  const d = res.data;
  const dt = toText(d);
  if (dt.indexOf('BEGIN') >= 0) return dt;
  if (d && typeof d === 'object') {
    const candidates = [d.publicKey, d.pubKey, d.key, d.data];
    for (const c of candidates) {
      const s = toText(c);
      if (s.indexOf('BEGIN') >= 0) return s;
    }
  }
  return null;
}

function extractTokens(res) {
  const d = (res && res.data) || res || {};
  return {
    idToken: d.idToken || d.userToken || d.accessToken || d.token || '',
    refreshToken: d.refreshToken || '',
  };
}

// ---------- 对外 API ----------

async function getPublicKey() {
  const res = await casGet('/token/jwt/publicKey');
  const pem = extractPem(res);
  if (!pem) throw new ApiError('PARSE_ERROR', '获取加密公钥失败');
  return pem;
}

async function mfaDetect(encUser, encPass, deviceId) {
  const res = await casPostQuery('/token/mfa/detect', {
    username: encUser,
    password: encPass,
    deviceId,
  });
  checkCasOk(res);
  const d = (res && res.data) || res || {};
  const need = !!(d.need || d.needMfa || d.need_mfa || d.needVerify);
  return { need, state: d.state || d.mfaState || '', gid: d.gid || '' };
}

async function mfaInit(state) {
  // initByType/securephone 是 GET 端点（对齐 ZZU.Py 默认 method=GET），用 POST 会 405
  const res = await casGetQuery('/token/mfa/initByType/securephone', { state });
  checkCasOk(res);
  const d = (res && res.data) || {};
  const attest = resolveAttestUrl(d.attestServerUrl);
  return { gid: d.gid || '', attest };
}

async function mfaSend(gid, attest) {
  const res = await postJson(`${resolveAttestUrl(attest)}/api/guard/securephone/send`, { gid });
  checkCasOk(res);
}

async function mfaValid(gid, code, attest) {
  const res = await postJson(`${resolveAttestUrl(attest)}/api/guard/securephone/valid`, { gid, code });
  checkCasOk(res);
  const d = (res && res.data) || {};
  // 上游约定：验证成功 status === 2
  if (d.status !== undefined && Number(d.status) !== 2) {
    throw new ApiError('MFA_VERIFY_FAILED', '验证失败，请重新获取验证码');
  }
}

async function passwordLogin(encUser, encPass, deviceId, mfaState) {
  const params = {
    username: encUser,
    password: encPass,
    appId: CAS_APP_ID,
    osType: CAS_OS_TYPE,
    geo: '',
    deviceId,
    clientId: '',
    mfaState: mfaState || '',
  };
  const res = await casPostQuery('/token/password/passwordLogin', params);
  checkCasOk(res);
  const tokens = extractTokens(res);
  if (!tokens.idToken) {
    throw new ApiError('AUTH_REQUIRED', '登录失败，请检查学号或密码');
  }
  return tokens;
}

// 高内聚登录编排：确保 MFA 全程复用同一个 state
async function login({ studentId, password, deviceId, onMfaCode }) {
  const pem = await getPublicKey();
  const encUser = await encryptCredential(studentId, pem);
  const encPass = await encryptCredential(password, pem);

  const detect = await mfaDetect(encUser, encPass, deviceId);
  if (detect.need) {
    const { gid, attest } = await mfaInit(detect.state);
    await mfaSend(gid, attest);
    const code = await onMfaCode(); // Promise<string>
    await mfaValid(gid, code, attest);
    // valid 后仍用同一个 detect.state 登录，不可再 detect
  }
  // state 无论是否需要 MFA 都必须传给 passwordLogin（对齐 ZZU.Py，否则 exception.mfa.verify.error）
  return passwordLogin(encUser, encPass, deviceId, detect.state || '');
}

function trustDevice(userToken, deviceId, trust) {
  const body = { agentId: deviceId, agentTrust: !!trust };
  return new Promise((resolve, reject) => {
    wx.request({
      url: AUTHX + '/personal/api/v1/personal/user/accountUsedAgent/trustUsedAgent',
      method: 'PUT',
      data: body,
      header: { 'X-Id-Token': userToken, 'Content-Type': 'application/json' },
      success(res) {
        const d = res.data || {};
        // 上游字段拼写为 ack n owleged（非 acknowledged）
        if (res.statusCode === 200 && d.code === 0 && d.acknowleged === true) {
          resolve(true);
          return;
        }
        const error = new ApiError('TRUST_FAILED', getErrorMessage('TRUST_FAILED'));
        error.detail = `HTTP ${res.statusCode} ${(d && (d.message || d.msg)) || ''}`.trim();
        reject(error);
      },
      fail(err) {
        reject(networkError(err));
      },
    });
  });
}

function listAgents(userToken) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: AUTHX + '/personal/api/v1/personal/user/accountUsedAgent?pageIndex=0&pageSize=50',
      method: 'GET',
      header: { 'X-Id-Token': userToken },
      success(res) {
        const d = res.data || {};
        if (res.statusCode === 200 && (d.code === 0 || d.result === 0)) {
          resolve((d.data && d.data.items) || []);
        } else {
          const error = new ApiError('UPSTREAM_HTTP_ERROR', getErrorMessage('UPSTREAM_HTTP_ERROR'));
          error.detail = `HTTP ${res.statusCode} ${(d && (d.message || d.msg)) || ''}`.trim();
          reject(error);
        }
      },
      fail(err) {
        reject(networkError(err));
      },
    });
  });
}

module.exports = {
  getPublicKey,
  encryptCredential,
  mfaDetect,
  mfaInit,
  mfaSend,
  mfaValid,
  passwordLogin,
  login,
  trustDevice,
  listAgents,
};
