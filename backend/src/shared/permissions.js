import { HttpError } from './http.js';
const common = ['data:read','gis:read','stock-flow:read','threshold:read','monitoring:read','alarm:read','report:read','report:export','contract:read','stocktake:read','transfer:read'];
export const ROLE_PERMISSIONS = Object.freeze({
  '系统管理员': Object.freeze([...common,'user:read','user:write','master:write','inventory:initialize','threshold:write','logistics:write','warehouse:write','backup:read','backup:create','backup:restore']),
  '粮库管理员': Object.freeze([...common,'stock-flow:create','collection:create','environment-threshold:write','stocktake:create','stocktake:confirm','transfer:receive','logistics:write']),
  '调度员': Object.freeze([...common,'transfer:create','transfer:dispatch'])
});
export function permissionsFor(role) { return Object.hasOwn(ROLE_PERMISSIONS,role) ? [...ROLE_PERMISSIONS[role]] : []; }
export function permissionsForUser(user){const all=permissionsFor(user.role);return user.role==='调度员'&&user.dispatch_enabled===false?all.filter(p=>!['transfer:create','transfer:dispatch'].includes(p)):all;}
export function hasPermission(role, permission) { return permissionsFor(role).includes(permission); }
export function allowPermissions(...permissions) {
  return (req,_res,next) => {
    if (!req.user) return next(new HttpError(401,'请先登录'));
    if (!permissions.every(permission => (req.user.permissions||permissionsFor(req.user.role)).includes(permission)))
      return next(new HttpError(403,'当前角色无权执行此操作'));
    next();
  };
}
