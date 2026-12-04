import {HttpError} from '../../shared/http.js';
// GPS查询独立执行按库隔离，不因ALL_DEPOTS_VISIBLE演示开关放开定位轨迹。
export function trackingScope(user,alias='t'){
 if(!/^[a-z][a-z0-9_]*$/i.test(alias))throw new Error('非法SQL别名');
 if(!user)throw new HttpError(401,'请先登录');
 if(user.role!=='粮库管理员')return {sql:'1=1',params:[]};
 if(!user.depot_id)throw new HttpError(403,'尚未分配所属粮库');
 return {sql:'('+alias+'.source_depot_id=? OR '+alias+'.target_depot_id=?)',params:[String(user.depot_id),String(user.depot_id)]};
}
export async function assertTrackingTaskAccess(repository,user,taskId){
 const scope=trackingScope(user);
 const [rows]=await repository.pool.execute('SELECT t.* FROM t_transport_task t WHERE t.task_id=? AND '+scope.sql,[taskId,...scope.params]);
 if(!rows.length)throw new HttpError(404,'运输任务不存在或无权访问');
 return rows[0];
}
