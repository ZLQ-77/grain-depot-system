import { HttpError } from './http.js';
const common = ['data:read','gis:read','stock-flow:read','threshold:read','monitoring:read','alarm:read','report:read','report:export','contract:read'];
export const ROLE_PERMISSIONS = Object.freeze({
  '系统管理员': Object.freeze([...common,'user:read','user:write','master:write','inventory:initialize','threshold:write','logistics:write']),
  '粮库管理员': Object.freeze([...common,'stock-flow:create','collection:create','logistics:write']),
  '调度员': Object.freeze([...common])
});
export function permissionsFor(role) { return Object.hasOwn(ROLE_PERMISSIONS,role) ? [...ROLE_PERMISSIONS[role]] : []; }
export function hasPermission(role, permission) { return permissionsFor(role).includes(permission); }
export function allowPermissions(...permissions) {
  return (req,_res,next) => {
    if (!req.user) return next(new HttpError(401,'请先登录'));
    if (!permissions.every(permission => hasPermission(req.user.role,permission)))
      return next(new HttpError(403,'当前角色无权执行此操作'));
    next();
  };
}
