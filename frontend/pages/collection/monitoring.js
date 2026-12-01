import { h, fail } from '../master/common.js';
import { canWrite, choice, depotLookup, displayTime, humidity, listView, roomLookup, temperature, writeForm } from './ui.js';
import { hasRoomDirectory, serverContract, supports } from './capabilities.js';

const statusLabels = {
  normal: '正常', low: '低于下限', high: '高于上限', unconfigured: '未配置', no_data: '暂无数据', stale: '数据过期'
};
const labelStatus = value => statusLabels[value] ?? '未知';
const range = (threshold, key) => threshold && threshold.configured !== false
  ? `${threshold[`${key}_min`]} ～ ${threshold[`${key}_max`]}` : '未配置';

export async function render(root, ctx) {
  const path = '/monitoring/latest';
  const thresholds = '/monitoring/thresholds';
  const contract = await serverContract(ctx);
  const roomsReady = hasRoomDirectory(contract) && supports(contract, 'get', path, { query: ['room_id'] });
  const depots = await depotLookup(ctx);
  const names = new Map(depots);
  const rooms = new Map((roomsReady ? await roomLookup(ctx, names) : []).map(room => [room.id, room.name]));
  const scope = roomsReady ? { key: 'room_id', label: '仓房', options: [...rooms] } : { key: 'depot_id', label: '粮库', options: depots };
  const thresholdWritePath = roomsReady ? '/monitoring/room-thresholds' : thresholds;
  const list = listView(root, ctx, {
    path,
    description: `${roomsReady ? '按仓房查看监测数据。' : '当前接口按粮库返回监测数据，具体仓房待后端接入。'}数据过期或阈值未配置时，不视为正常。`,
    filters: [choice('depot_id', '粮库', depots), ...(roomsReady ? [choice(scope.key, scope.label, scope.options)] : [])],
    columns: [['depot', '粮库'], ...(roomsReady ? [['room', '仓房']] : []), ['temperature', '当前温度（℃）'], ['temperatureRange', '温度上下限'], ['temperatureStatus', '温度状态'], ['humidity', '当前湿度（%）'], ['humidityRange', '湿度上下限'], ['humidityStatus', '湿度状态'], ['collected', '采集时间'], ['alarmCount', '活跃告警']],
    row: record => ({
      depot: names.get(String(record.depot_id)) ?? record.depot_id,
      room: rooms.get(String(record.room_id)) ?? record.room_id,
      temperature: record.latest_iot?.temperature, temperatureRange: range(record.threshold, 'temperature'),
      temperatureStatus: labelStatus(record.temperature_status),
      humidity: record.latest_iot?.humidity, humidityRange: range(record.threshold, 'humidity'),
      humidityStatus: labelStatus(record.humidity_status),
      collected: displayTime(record.latest_iot?.collect_time), alarmCount: record.active_alarms?.filter(alarm => ['temperature', 'humidity'].includes(alarm.kind)).length ?? 0,
      is_low: [record.temperature_status, record.humidity_status].some(status => status === 'low' || status === 'high')
    })
  });

  const writeReady = !roomsReady || (supports(contract, 'get', thresholds, { query: ['room_id'] }) &&
    supports(contract, 'put', `${thresholdWritePath}/{room_id}`, { permission: 'threshold:write', body: ['temperature_min', 'temperature_max', 'humidity_min', 'humidity_max'] }));
  if (canWrite(ctx, 'threshold:write') && writeReady) {
    const bounds = [temperature('temperature_min', '温度下限（℃）'), temperature('temperature_max', '温度上限（℃）'),
      humidity('humidity_min', '湿度下限（%）'), humidity('humidity_max', '湿度上限（%）')];
    let lookupId = 0;
    let reading = false;
    const feedback = h('p', { class: 'hint', role: 'status' });
    const editor = writeForm(ctx, {
      title: '保存温湿度阈值', fields: [choice(scope.key, scope.label, scope.options, true), ...bounds],
      validate: body => {
        if (reading) throw new Error('正在读取当前阈值，请稍后保存');
        if (body.temperature_min > body.temperature_max || body.humidity_min > body.humidity_max) {
          throw new Error('温度和湿度的下限都不能高于上限');
        }
      },
      submit: ({ [scope.key]: target, ...body }) => ctx.api(`${thresholdWritePath}/${encodeURIComponent(target)}`, { method: 'PUT', body }),
      onSuccess: async () => {
        feedback.textContent = '当前表单显示已保存的阈值。';
        ctx.notice('温湿度阈值已保存。', 'success');
        await list.load();
      }
    });
    const owner = editor.form.elements.namedItem(scope.key);
    owner.addEventListener('change', async () => {
      const request = ++lookupId;
      const value = owner.value;
      const inputs = bounds.map(({ name }) => editor.form.elements.namedItem(name));
      for (const input of inputs) { input.value = ''; input.disabled = Boolean(value); }
      feedback.textContent = value ? '正在读取当前阈值…' : '';
      reading = Boolean(value);
      if (!value) return;
      try {
        const { items } = await ctx.api(`${thresholds}?${scope.key}=${encodeURIComponent(value)}&page=1&page_size=1`);
        if (request !== lookupId) return;
        const threshold = items[0];
        if (threshold && threshold.configured !== false) {
          for (const input of inputs) input.value = threshold[input.name] ?? '';
          feedback.textContent = `当前${scope.label}已有阈值，可直接修改。`;
        } else feedback.textContent = `当前${scope.label}尚未配置阈值。`;
      } catch (error) {
        if (request !== lookupId) return;
        feedback.textContent = `读取失败，请重新选择${scope.label}后再保存。`;
        fail(ctx, error);
        return;
      } finally {
        if (request === lookupId) reading = false;
      }
      for (const input of inputs) input.disabled = false;
    });
    list.editor.append(editor.node, feedback);
  } else if (canWrite(ctx, 'threshold:write') && !writeReady) {
    list.editor.append(h('p', { role: 'status', text: '仓房阈值写入接口待联调。当前只能查看。' }));
  }

  await list.load();
}
