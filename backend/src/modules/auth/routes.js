import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { asyncRoute, HttpError, ok } from '../../shared/http.js';
import { permissionsFor, permissionsForUser, allowPermissions, ROLE_PERMISSIONS } from '../../shared/permissions.js';
import { createUser } from '../users/service.js';
import { validateContract } from '../../contracts/guard.js';
import { apiDefinitions } from '../../contracts/definitions.js';
import { verifyPassword } from '../../shared/password.js';
const publicUser = ({ user_id, username, real_name, role, depot_id, dispatch_enabled }) => ({ user_id, username, real_name, role, permissions:permissionsForUser({role,dispatch_enabled}),...(depot_id?{depot_id}:{}) });
const digest = token => createHash('sha256').update(token).digest('hex');
export function createAuth(repository) {
  const sessions = new Map();
  const attempts = new Map();
  const router = Router();

  const registrations = new Map();
  router.post('/register', asyncRoute(async (req,res) => {
    const now=Date.now(),key=req.ip;
    for(const [ip,entry] of registrations) if(entry.until<=now) registrations.delete(ip);
    const limit=registrations.get(key) || {count:0,until:now+3600000};
    if(limit.count>=10) throw new HttpError(429,'注册尝试过多，请一小时后重试');
    limit.count++; registrations.set(key,limit);
    validateContract(apiDefinitions.find(item=>item.path==='/auth/register'),req);
    const body=req.body;
    if(body.password!==body.confirm_password) throw new HttpError(400,'两次输入的密码不一致',{fields:{confirm_password:'请与密码保持一致'}});
    const user=await createUser(repository,{username:body.username,real_name:body.real_name.trim(),phone:(body.phone || '').trim(),
      password:body.password,role:'调度员',status:'待审核'});
    ok(res,{username:user.username,role:user.role,status:user.status},'注册成功，请等待管理员审核');
  }));

  router.post('/login', asyncRoute(async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || username.length > 50 || typeof password !== 'string' || password.length > 256)
      throw new HttpError(400, '用户名或密码格式错误');
    const key = req.ip;
    const time = Date.now();
    const attempt = attempts.get(key);
    if (attempt && attempt.until > time && attempt.count >= 10) throw new HttpError(429, '登录尝试过多，请十分钟后再试');
    if (attempts.size > 10000) for (const [k,v] of attempts) if (v.until <= time) attempts.delete(k);
    const user = await repository.findUser(username);
    if (!user || !Object.hasOwn(ROLE_PERMISSIONS,user.role) || user.status !== '正常' || !verifyPassword(password, user.password)) {
      attempts.set(key, { count: attempt && attempt.until > time ? attempt.count + 1 : 1, until: time + 600000 });
      throw new HttpError(401, '账号、密码错误或账号已停用');
    }
    attempts.delete(key);
    for (const [k,v] of sessions) if (v.expires <= time) sessions.delete(k);
    const token = randomBytes(32).toString('hex');
    sessions.set(digest(token), { user_id: user.user_id, credential:digest(user.password), expires: time + 8 * 3600000 });
    ok(res, { token, expires_in:28800, user:publicUser(user), data_mode:repository.mode });
  }));
  const requireAuth = asyncRoute(async (req, _res, next) => {
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const session = token && sessions.get(digest(token));
    if (!session || session.expires <= Date.now()) {
      if (token) sessions.delete(digest(token));
      throw new HttpError(401, '请先登录或重新登录');
    }
    const user = await repository.findUserById(session.user_id);
    if (!user || !Object.hasOwn(ROLE_PERMISSIONS,user.role) || user.status !== '正常') throw new HttpError(401, '账号已失效');
    if(session.credential!==digest(user.password)){sessions.delete(digest(token));throw new HttpError(401,'密码已变更，请重新登录');}
    req.user = publicUser(user);
    req.tokenDigest = digest(token);
    next();
  });
  router.get('/me', requireAuth, (req, res) => ok(res, req.user));
  router.post('/logout', requireAuth, (req, res) => { sessions.delete(req.tokenDigest); ok(res, null); });
  const allowRoles = (...roles) => (req, _res, next) => !req.user ? next(new HttpError(401,'请先登录')) : roles.includes(req.user.role) ? next() : next(new HttpError(403, '当前角色无权执行此操作'));
  return { router, requireAuth, allowRoles, allowPermissions, revokeUser:id=>{for(const [key,value]of sessions)if(String(value.user_id)===String(id))sessions.delete(key);}, clearSessions:()=>sessions.clear() };
}
