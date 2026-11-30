export class HttpError extends Error {
  constructor(status, message, details = null) { super(message); this.status = status; this.details = details; }
}
export const ok = (res, data, message = '成功') => res.status(200).json({ code: 0, message, data });
export const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
export const notImplemented = owner => (_req, _res, next) => next(new HttpError(501, '该业务接口待模块负责人实现', { owner }));
export function errorHandler(error, req, res, _next) {
  const status = error.status || 500;
  if (status >= 500 && status !== 501 && error.details?.reason !== 'DEMO_READ_ONLY') console.error('[error]', req.requestId, error.code || error.name);
  res.status(status).json({ code: status, message: status === 500 ? '服务异常，请检查后端日志及数据库配置' : error.message,
    data: error.details || null, request_id: req.requestId });
}
