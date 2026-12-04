import { HttpError } from './http.js';
const common = ['data:read','gis:read','stock-flow:read','threshold:read','monitoring:read','alarm:read','report:read','report:export','contract:read','stocktake:read','transfer:read','gps:read'];
const adminPermissions = [...common,'user:read','user:write','master:write','inventory:initialize','threshold:write','logistics:write','warehouse:write','backup:read','backup:create','backup:restore'];
const keeperPermissions = [...common,'stock-flow:create','collection:create','environment-threshold:write','stocktake:create','stocktake:confirm','transfer:receive','logistics:write'];
const dispatcherPermissions = [...common,'transfer:create','transfer:dispatch','transport:assign','gps:simulate'];
export const ROLE_PERMISSIONS = Object.freeze({
  '系统管理员': Object.freeze(adminPermissions),
  '粮库管理员': Object.freeze(keeperPermissions),
  '调度员': Object.freeze(dispatcherPermissions),
  // 企业管理员：三种角色权限的并集，且不绑定单一粮库（depotScope 只限制粮库管理员）。
  '企业管理员': Object.freeze([...new Set([...adminPermissions,...keeperPermissions,...dispatcherPermissions])])
});
export function permissionsFor(role) { return Object.hasOwn(ROLE_PERMISSIONS,role) ? [...ROLE_PERMISSIONS[role]] : []; }
export function permissionsForUser(user){const all=permissionsFor(user.role);return user.role==='调度员'&&user.dispatch_enabled===false?all.filter(p=>!['transfer:create','transfer:dispatch','transport:assign','gps:simulate'].includes(p)):all;}
export function hasPermission(role, permission) { return permissionsFor(role).includes(permission); }
export function allowPermissions(...permissions) {
  return (req,_res,next) => {
    if (!req.user) return next(new HttpError(401,'请先登录'));
    if (!permissions.every(permission => (req.user.permissions||permissionsFor(req.user.role)).includes(permission)))
      return next(new HttpError(403,'当前角色无权执行此操作'));
    next();
  };
}
