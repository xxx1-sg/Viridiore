/** 带 HTTP 语义的业务异常：路由层统一翻译成 JSON 响应 */
export class ApiError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}