// 统一请求层：直连 jwxt / info 等学校系统，自动注入 Authorization 与 X-Id-Token，
// 统一处理 401 回登录页、超时、业务错误。对齐 03 文档 3.1 节。
const { ApiError, getErrorMessage } = require('./errors');
const { USE_MOCK_FALLBACK, isMockEnabled, getMockFor } = require('./mock');

const DOMAINS = {
  cas: 'https://cas.s.zzu.edu.cn',
  jwxt: 'https://jwxt.zzu.edu.cn',
  info: 'https://info.s.zzu.edu.cn',
  ecard: 'https://ecard.v.zzu.edu.cn',
  authx: 'https://authx-service.s.zzu.edu.cn',
};

let userToken = null;
// 登录过期只处理一次：并发请求同时返回 401 时，只清一次登录态、只跳一次登录页。
// 登录成功（setUserToken 传入新 token）后复位，下次过期仍能正常触发。
let authExpiredNotified = false;

function setUserToken(token) {
  userToken = token || null;
  if (userToken) authExpiredNotified = false;
}

function getUserToken() {
  return userToken;
}

// 解析响应体：EAS 常见 { result: 0, data: ... }；result!=0 视为业务错误
function unwrapBody(body) {
  if (body && typeof body === 'object') {
    if ('result' in body && Number(body.result) !== 0) {
      throw new ApiError('UPSTREAM_BUSINESS_ERROR', body.msg || body.message || '业务处理失败');
    }
    if ('code' in body && typeof body.code === 'number' && body.code !== 0 && body.code !== 200) {
      throw new ApiError('UPSTREAM_BUSINESS_ERROR', body.msg || body.message || '业务处理失败');
    }
    if ('data' in body) return body.data;
  }
  return body;
}

function request(options) {
  const { url, method = 'GET', data, header = {}, timeout = 10000 } = options;

  // mock 兜底：未连接校园网 / 未配云环境 / 演示模式时返回脱敏示例数据
  if (isMockEnabled()) {
    const body = getMockFor(url, method);
    return Promise.resolve().then(() => unwrapBody(body === null ? { result: 0, data: [] } : body));
  }

  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method,
      data,
      timeout,
      header: Object.assign(
        {
          Accept: 'application/json, text/plain, */*',
          'User-Agent': 'SWSuperApp/1.1.1()',
        },
        userToken
          ? {
              Authorization: userToken,
              'X-Id-Token': userToken,
              Cookie: `userToken=${userToken}`,
            }
          : {},
        header
      ),
      success(res) {
        try {
          if (res.statusCode === 401 || res.statusCode === 403) {
            setUserToken(null);
            // 并发 401：只让第一个请求触发清理与跳转，其余仅各自 reject
            if (!authExpiredNotified) {
              authExpiredNotified = true;
              // 通知 app 清掉持久化登录态，并引导重新登录（学号会预填）
              try {
                const app = getApp();
                if (app && app.handleAuthExpired) app.handleAuthExpired();
              } catch (e) {}
            }
            reject(new ApiError('TOKEN_EXPIRED', getErrorMessage('TOKEN_EXPIRED'), res.statusCode));
            return;
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(
              new ApiError('UPSTREAM_HTTP_ERROR', `服务异常（${res.statusCode}）`, res.statusCode)
            );
            return;
          }
          resolve(unwrapBody(res.data));
        } catch (e) {
          reject(e);
        }
      },
      fail(err) {
        const errMsg = (err && err.errMsg) || '';
        // 把底层 errMsg 翻译成用户能看懂的提示；原始文案只留在 detail 里，不直接展示
        let code = 'NETWORK_ERROR';
        if (/timeout/i.test(errMsg)) code = 'NETWORK_TIMEOUT';
        else if (/not in domain list|url not in domain|domain list/i.test(errMsg)) code = 'DOMAIN_NOT_CONFIGURED';
        else if (/ssl|tls|certificate/i.test(errMsg)) code = 'NETWORK_ERROR';
        else if (/abort/i.test(errMsg)) code = 'NETWORK_ERROR';
        const error = new ApiError(code, getErrorMessage(code));
        error.detail = errMsg;
        reject(error);
      },
    });
  });
}

function get(url, header, timeout) {
  return request({ url, method: 'GET', header, timeout });
}

function post(url, data, header, timeout) {
  return request({ url, method: 'POST', data, header, timeout });
}

module.exports = { request, get, post, setUserToken, getUserToken, DOMAINS, USE_MOCK_FALLBACK, isMockEnabled };
