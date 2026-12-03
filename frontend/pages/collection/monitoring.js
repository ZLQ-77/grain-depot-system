import { h, fail } from '../master/common.js';
import { canWrite, choice, dataSections, depotLookup, displayTime, humidity, initialSelection, linkWarehouse,
  listView, pendingPanel, temperature, text, warehouseDirectory, writeForm } from './ui.js';
import { serverContract, supplemental, supports, warehousePath } from './capabilities.js';
import { environmentalKinds, freshness, judgmentText, validityText } from './sample-status.js';

const bounds = [temperature('temperature_min', '温度下限（℃）'), temperature('temperature_max', '温度上限（℃）'),
  humidity('humidity_min', '湿度下限（%）'), humidity('humidity_max', '湿度上限（%）')];
const range = (threshold, kind) => threshold?.configured !== false && threshold?.[`${kind}_min`] != null && threshold?.[`${kind}_max`] != null
  ? `${threshold[`${kind}_min`]} ～ ${threshold[`${kind}_max`]}` : '未配置';

function monitoringRow(record) {
  const sample = record.latest_iot;
  return {
    validity: sample ? validityText(sample.data_status) : '暂无采样', freshness: freshness(record),
    collected: displayTime(sample?.collect_time), temperature: sample?.temperature, humidity: sample?.humidity,
    temperatureRange: range(record.threshold, 'temperature'), humidityRange: range(record.threshold, 'humidity'),
    temperatureStatus: judgmentText(record, 'temperature'), humidityStatus: judgmentText(record, 'humidity'),
    alarmCount: Array.isArray(record.active_alarms) ? record.active_alarms.filter(alarm => environmentalKinds.some(([key]) => key === alarm.kind)).length : null,
    is_low: !!sample && record.is_stale === false && [record.temperature_status, record.humidity_status].some(value => value === 'low' || value === 'high')
  };
}

const columns = [['temperature', '温度（℃）'], ['temperatureRange', '温度上下限'], ['temperatureStatus', '温度判定'],
  ['humidity', '湿度（%）'], ['humidityRange', '湿度上下限'], ['humidityStatus', '湿度判定'], ['validity', '采集有效性'],
  ['freshness', '数据时效'], ['collected', '采集时间'], ['alarmCount', '活跃告警']];

function thresholdEditor(ctx, depots, warehouses, initial, read, save, afterSave) {
  let request = 0;
  let loadedTarget = '';
  const targetField = warehouses ? 'warehouse_id' : 'depot_id';
  const feedback = h('p', { role: 'status' });
  const editor = writeForm(ctx, {
    title: '保存温湿度阈值', fields: [choice('depot_id', '粮库', depots, true),
      ...(warehouses ? [choice('warehouse_id', '仓房', [], true)] : []), ...bounds,
      ...(warehouses ? [text('reason', '变更原因及依据', 200, true)] : [])],
    validate: body => {
      if (body[targetField] !== loadedTarget) throw new Error('请先读取所选位置的现有阈值。');
      if (body.temperature_min > body.temperature_max || body.humidity_min > body.humidity_max) throw new Error('温度和湿度的下限不能高于上限。');
    },
    submit: ({ depot_id, warehouse_id, ...body }) => save(warehouse_id ?? depot_id, body),
    onSuccess: async () => {
      feedback.textContent = '阈值已保存。';
      ctx.notice('温湿度阈值已保存。', 'success');
      await afterSave();
    }
  });
  const form = editor.form;
  const inputs = bounds.map(({ name }) => form.elements.namedItem(name));
  const submit = form.querySelector('[type=submit]');
  async function load() {
    const ticket = ++request;
    const id = form.elements.namedItem(targetField).value;
    loadedTarget = '';
    submit.disabled = true;
    for (const input of inputs) { input.value = ''; input.disabled = true; }
    feedback.textContent = id ? '正在读取当前阈值…' : '请先选择要配置的位置。';
    if (!id) return;
    try {
      const threshold = await read(id);
      if (ticket !== request) return;
      const configured = threshold && threshold.configured !== false;
      for (const input of inputs) {
        input.value = configured ? threshold[input.name] ?? '' : '';
        input.disabled = false;
      }
      loadedTarget = id;
      submit.disabled = false;
      feedback.textContent = configured ? '已读取当前阈值，可修改。' : '尚未配置阈值。';
    } catch (error) {
      if (ticket !== request) return;
      feedback.textContent = '阈值读取失败，未启用保存。可点击「重读当前阈值」。';
      fail(ctx, error);
    }
  }
  if (warehouses) linkWarehouse(form, warehouses, { initial, onChange: load });
  else {
    const depot = form.elements.namedItem('depot_id');
    depot.value = initial.depot_id;
    depot.addEventListener('change', load);
  }
  void load();
  return h('section', {}, editor.node, feedback, h('button', { type: 'button', text: '重读当前阈值', onclick: () => { if (!editor.pending()) void load(); } }));
}

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  const depots = await depotLookup(ctx);
  const warehouses = await warehouseDirectory(ctx, contract, depots);
  const initial = initialSelection(ctx, depots, warehouses);
  const names = new Map(depots);
  const writeDepots = depots.filter(([id]) => String(id) === String(ctx.user?.depot_id));
  const writeInitial = initialSelection(ctx, writeDepots, warehouses);
  async function legacy(panel) {
    const path = '/monitoring/latest', thresholds = '/monitoring/thresholds';
    const list = listView(panel, ctx, {
      path, defaultFilters: { depot_id: initial.depot_id }, description: '这是旧粮库级监测，不代表任一具体仓房的状态。没有阈值、没有采样或数据过期时，不能认定为安全。',
      filters: [choice('depot_id', '粮库', depots)], columns: [['depot', '粮库'], ...columns],
      row: record => ({ depot: names.get(String(record.depot_id)) ?? record.depot_id, ...monitoringRow(record) })
    });
    if (!warehouses && canWrite(ctx, 'environment-threshold:write') && supports(contract, 'put', `${thresholds}/{depot_id}`, { permission: 'environment-threshold:write' })) {
      list.editor.append(thresholdEditor(ctx, writeDepots, null, writeInitial,
        async id => (await ctx.api(`${thresholds}?depot_id=${encodeURIComponent(id)}&page=1&page_size=1`)).items[0],
        (id, body) => ctx.api(`${thresholds}/${encodeURIComponent(id)}`, { method: 'PUT', body }), list.load));
    }
    await list.load();
  }
  if (!warehouses) return legacy(root);

  async function byWarehouse(panel) {
    const readable = supports(contract, 'get', supplemental.monitoring, { permission: 'monitoring:read' });
    const list = listView(panel, ctx, {
      warehouses, defaultFilters: initial, description: '先选粮库，再选仓房。仓房结果只从仓房接口读取，不使用粮库数据代替。',
      filters: [choice('depot_id', '粮库', depots), choice('warehouse_id', '仓房', [])],
      columns: [['warehouse', '仓房'], ...columns],
      describeResult: result => result.message,
      fetchPage: async ({ warehouse_id }, page, page_size) => {
        const items = readable && warehouse_id ? [await ctx.api(warehousePath(supplemental.monitoring, warehouse_id))] : [];
        return { items: items.filter(Boolean).map(record => ({ ...record, warehouse_id })), page, page_size, total: items.filter(Boolean).length,
          message: !readable ? '待联调：仓房监测接口尚未实现。' : !warehouse_id ? '请选择具体仓房后查询。'
            : items[0]?.monitoring_state === 'not_ready' ? `监测未就绪：${(items[0].monitoring_reasons || []).join('、')}。请核查采集或阈值，不能据此判为安全。`
            : items[0]?.monitoring_state === 'not_required' ? '仓房已退出使用且无库存，以下仅为历史记录。' : '' };
      },
      row: record => ({ warehouse: warehouses.get(record.warehouse_id)?.name ?? record.warehouse_id, ...monitoringRow(record) })
    });
    const thresholdRead = supports(contract, 'get', supplemental.thresholds, { permission: 'monitoring:read' });
    const permission = 'environment-threshold:write';
    const thresholdWrite = supports(contract, 'put', supplemental.thresholds, { body: [...bounds.map(({ name }) => name), 'reason'], permission });
    if (canWrite(ctx, permission) && thresholdRead && thresholdWrite) {
      list.editor.append(thresholdEditor(ctx, writeDepots, warehouses, writeInitial,
        id => ctx.api(warehousePath(supplemental.thresholds, id)),
        (id, body) => ctx.api(warehousePath(supplemental.thresholds, id), { method: 'PUT', body }), list.load));
    } else if (ctx.can(permission)) {
      const note = h('section');
      pendingPanel(note, '仓房阈值', '待联调：仓房阈值接口尚未开放读写。', '不会写入旧粮库阈值作为替代。');
      list.editor.append(note);
    }
    await list.load();
  }
  await dataSections(root, ctx, [{ label: '按仓房监测', render: byWarehouse }, { label: '旧粮库级监测', render: legacy }]);
}
