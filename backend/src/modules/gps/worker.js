// 3号实现此工厂，返回 { async tick({repository,settings,now_ms,signal}), reset?() }。
// tick必须从数据库读取进度并锁行，按累计距离/模拟时间插值，禁止在此修改库存。
// 当前不注册虚假worker；capabilities明确显示worker_registered=false。
export function createGpsWorker(){return null;}
