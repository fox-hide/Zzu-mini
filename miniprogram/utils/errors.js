// 统一错误码与用户可读文案（对齐 03 文档 3.5 节）

class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

const ERROR_MESSAGES = {
  AUTH_REQUIRED: '请先登录',
  MFA_REQUIRED: '请输入短信验证码',
  MFA_VERIFY_FAILED: '验证失败，请重新获取验证码',
  TRUST_FAILED: '信任设置失败，不影响登录',
  TOKEN_EXPIRED: '登录已过期，请重新登录',
  NETWORK_TIMEOUT: '网络连接超时，请检查网络后重试',
  NETWORK_ERROR: '网络连接失败，请检查网络后重试',
  DOMAIN_NOT_CONFIGURED: '请求域名未配置：请在小程序后台「服务器域名」中添加学校接口域名',
  UPSTREAM_HTTP_ERROR: '学校服务暂时异常，请稍后重试',
  UPSTREAM_BUSINESS_ERROR: '业务处理失败',
  EMPTY_DATA: '暂无数据',
  PARSE_ERROR: '数据格式异常，请稍后重试',
  RATE_LIMITED: '操作太频繁，请稍后重试',
  CLOUD_FUNCTION_ERROR: '电费查询失败，请稍后重试',
  INVALID_INPUT: '参数不正确',
  UNKNOWN: '未知错误，请稍后重试',
};

function getErrorMessage(code) {
  return ERROR_MESSAGES[code] || code || ERROR_MESSAGES.UNKNOWN;
}

module.exports = { ApiError, ERROR_MESSAGES, getErrorMessage };
