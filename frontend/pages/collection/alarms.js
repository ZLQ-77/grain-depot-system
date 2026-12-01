import { choice, depotLookup, displayTime, listView, roomLookup, timeFilters } from './ui.js';
import { hasRoomDirectory, serverContract, supports } from './capabilities.js';

export async function render(root, ctx) {
  const path = '/alarms';
  const contract = await serverContract(ctx);
  const roomsReady = hasRoomDirectory(contract) && supports(contract, 'get', path, { query: ['room_id'] });
  const depots = await depotLookup(ctx);
  const names = new Map(depots);
  const rooms = new Map((roomsReady ? await roomLookup(ctx, names) : []).map(room => [room.id, room.name]));
  const list = listView(root, ctx, {
    path, defaultFilters: { kind: 'temperature' },
    description: '选择温度或湿度，查看当前活跃告警或已恢复的历史记录。告警由后端根据采样数据更新。',
    filters: [choice('kind', '告警类别', [['temperature', '温度'], ['humidity', '湿度']], true),
      choice('depot_id', '粮库', depots), ...(roomsReady ? [choice('room_id', '仓房', [...rooms])] : []), choice('status', '状态', [['active', '活跃'], ['recovered', '已恢复']]), ...timeFilters],
    columns: [['alarm_id', '编号'], ['depot', '粮库'], ...(roomsReady ? [['room', '仓房']] : []), ['kindLabel', '类别'], ['trigger_value', '触发值'], ['latest_value', '最近值'], ['lower_limit_snapshot', '触发时下限'], ['upper_limit_snapshot', '触发时上限'], ['statusLabel', '状态'], ['triggered', '触发时间'], ['seen', '最近检测'], ['recovered', '恢复时间']],
    row: record => ({ ...record, depot: names.get(String(record.depot_id)) ?? record.depot_id,
      room: rooms.get(String(record.room_id)) ?? record.room_id,
      kindLabel: record.kind === 'temperature' ? '温度（℃）' : '湿度（%）',
      statusLabel: record.status === 'active' ? '活跃' : '已恢复', is_low: record.status === 'active',
      triggered: displayTime(record.triggered_at), seen: displayTime(record.last_seen_at), recovered: displayTime(record.recovered_at)
    })
  });
  await list.load();
}
