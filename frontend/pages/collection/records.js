import { h, params } from '../master/common.js';
import {
  text, number, choice, choices, time, timeFilters, cities, temperature, humidity,
  depotLookup, vehicleLookup, warehouseDirectory, initialSelection, linkWarehouse, lookupRows, canWrite, listView, writeForm, displayTime
} from './ui.js';
import { serverContract, supplemental, supports, warehousePath } from './capabilities.js';
import { freshness, judgmentText, sampleAssessment, validityText } from './sample-status.js';

const keyword = text('keyword', '关键词', 100);
const collectTime = time('collect_time', '采集时间');

async function show(root, ctx, config) {
  const list = listView(root, ctx, config);
  const summary = h('section', { role: 'status', 'aria-label': '保存结果' });
  list.editor.append(summary);
  if (canWrite(ctx, 'collection:create') && config.allowEntry !== false) {
    const entry = writeForm(ctx, {
      title: config.title, fields: config.fields,
      submit: body => config.submit ? config.submit(body) : ctx.api(config.path, { method: 'POST', body: config.payload?.(body) ?? body }),
      onSuccess: async (result, body) => {
        entry.fill(config.warehouses ? { depot_id: body.depot_id } : undefined);
        syncWarehouse?.(body.warehouse_id);
        ctx.notice('记录已保存。若列表未显示新记录，可调整筛选条件。', 'success');
        if (config.feedback) await config.feedback(summary, { ...body, ...result }, body);
        await list.load(1);
      }
    });
    const syncWarehouse = config.warehouses ? linkWarehouse(entry.form, config.warehouses, { initial: config.initialScope }) : null;
    list.editor.append(entry.node);
    if (config.simulate) {
      const simulate = writeForm(ctx, {
        title: '一键模拟粮情采集', fields: config.simulate, defaults: { count: 1 },
        submit: body => ctx.api('/collections/iot/simulate', { method: 'POST', body: config.payload?.(body) ?? body }),
        onSuccess: async (result, body) => {
          ctx.notice(`已生成 ${result.count} 条模拟粮情记录。`, 'success');
          if (config.feedback && result.items?.length) await config.feedback(summary, result.items.at(-1), body);
          await list.load(1);
        }
      });
      list.editor.append(simulate.node);
    }
  } else if (canWrite(ctx, 'collection:create') && config.entryMessage) {
    list.editor.append(h('p', { role: 'status', text: config.entryMessage }));
  }
  await list.load();
}

export async function renderIot(root, ctx) {
  const path = '/collections/iot';
  const contract = await serverContract(ctx);
  const depots = await depotLookup(ctx);
  const depotNames = new Map(depots);
  const warehouses = await warehouseDirectory(ctx, contract, depots);
  const warehouseWrite = supports(contract, 'post', supplemental.samples, {
    body: ['device_code', 'temperature', 'humidity', 'collect_time'], permission: 'collection:create'
  });
  const warehouseMonitoring = supports(contract, 'get', supplemental.monitoring, { permission: 'monitoring:read' });
  const warehouseAlarms = supports(contract, 'get', '/alarms', { query: ['warehouse_id'], permission: 'alarm:read' });
  const warehouseQuery = supports(contract, 'get', path, { query: ['warehouse_id'] });
  const depot = choice('depot_id', '粮库', depots, true);
  const initialScope = initialSelection(ctx, depots, warehouses);
  const entryFields = [depot, ...(warehouses ? [choice('warehouse_id', '仓房', [], true)] : []),
    text('device_code', '设备编号', 50, true), temperature(), humidity(), collectTime];

  async function feedback(panel, record, scope) {
    panel.replaceChildren(h('h2', { text: '采样已保存' }), h('p', { text:
      `${depotNames.get(scope.depot_id) ?? scope.depot_id} / ${warehouses?.get(scope.warehouse_id)?.name ?? '粮库级旧数据'}；` +
      `${displayTime(record.collect_time)}；温度 ${record.temperature ?? '—'} ℃、湿度 ${record.humidity ?? '—'}%；${validityText(record.data_status)}。` }),
    h('p', { text: '正在读取后端判定…' }));
    let result, unavailable;
    try {
      if (ctx.can('monitoring:read')) result = await sampleAssessment(ctx, record, scope, { warehouseMonitoring, warehouseAlarms });
    } catch { unavailable = true; }
    const latest = result?.monitoring;
    const verdict = latest ? `温度：${judgmentText(latest, 'temperature')}；湿度：${judgmentText(latest, 'humidity')}；数据时效：${freshness(latest)}。${result.recovered.length ? `后端在此采样时间记录了恢复：${result.recovered.join('、')}。` : ''}${result.historyUnavailable ? '暂未读到恢复历史。' : ''}`
      : unavailable ? '已保存，但暂未读到后端判定。请到监测或告警页确认，不要重复提交。' : '当前没有这条样本的判定，不能据此认定未超限。';
    panel.lastElementChild.textContent = verdict;
    const target = { depot_id: scope.depot_id, warehouse_id: scope.warehouse_id };
    panel.append(h('div', { class: 'pager' },
      ctx.can('monitoring:read') ? h('button', { type: 'button', text: '查看监测', onclick: () => ctx.openPage?.('collection-monitoring', target) }) : null,
      ctx.can('alarm:read') ? h('button', { type: 'button', text: '查看告警', onclick: () => ctx.openPage?.('collection-alarms', { ...target, status: result?.recovered.length ? 'recovered' : 'active' }) }) : null));
  }

  return show(root, ctx, {
    path, title: '录入粮情记录',
    allowEntry: warehouses ? warehouseWrite : contract !== null && !supports(contract, 'get', supplemental.warehouses),
    entryMessage: '仓房采集或库区升级尚未就绪。当前只可查询，不会写入粮库级接口代替仓房采集。仓房模拟接口尚未提供。',
    warehouses, initialScope, feedback, defaultFilters: initialScope,
    submit: warehouses ? ({ depot_id, warehouse_id, ...sample }) => {
      if (warehouses.get(warehouse_id)?.depotId !== depot_id) throw new Error('请选择该粮库下的仓房。');
      return ctx.api(warehousePath(supplemental.samples, warehouse_id), { method: 'POST', body: sample });
    } : undefined,
    description: '采集有效性只描述记录质量，不代表温湿度安全。是否超限和时效请查看监测。时间留空时使用服务器时间。',
    filters: [choice('depot_id', '粮库', depots), ...(warehouses ? [choice('warehouse_id', '仓房', [])] : []), text('device_code', '设备编号', 50), keyword, ...timeFilters],
    fields: entryFields,
    simulate: !warehouses && supports(contract, 'post', `${path}/simulate`) ? [depot, number('count', '模拟条数', 1, 100, true, 1)] : null,
    fetchPage: async ({ warehouse_id, ...filters }, page, page_size) => {
      if (!warehouse_id || warehouseQuery) return ctx.api(`${path}?${params({ ...filters, warehouse_id, page, page_size })}`);
      const rows = (await lookupRows(ctx, `${path}?${params(filters)}`)).filter(row => String(row.warehouse_id) === warehouse_id);
      return { items: rows.slice((page - 1) * page_size, page * page_size), total: rows.length, page, page_size };
    },
    columns: [['depot', '粮库'], ...(warehouses ? [['warehouse', '仓房']] : []), ['device_code', '设备编号'], ['temperature', '温度（℃）'], ['humidity', '湿度（%）'], ['collected', '采集时间'], ['validity', '采集有效性']],
    row: row => ({ ...row, depot: depotNames.get(String(row.depot_id)) ?? row.depot_id, validity: validityText(row.data_status),
      warehouse: warehouses?.get(String(row.warehouse_id))?.name ?? (row.warehouse_id == null ? '未关联仓房' : String(row.warehouse_id)), collected: displayTime(row.collect_time) })
  });
}

export function renderWeather(root, ctx) {
  const city = required => choice('area_code', '地区', cities, required);
  const names = new Map(cities);
  return show(root, ctx, {
    path: '/collections/weather', title: '录入气象记录',
    description: '这里是历史气象采集记录，新增记录标记为人工录入，不是实时天气。时间留空时使用服务器当前时间。',
    filters: [city(false), keyword, ...timeFilters],
    fields: [city(true), text('weather_type', '天气类型', 50, true), temperature(), number('rainfall', '降雨量（mm）', 0, 9999.99), text('wind_level', '风力', 20), collectTime],
    payload: data => ({ ...data, data_source: '人工录入' }),
    columns: [['city', '地区'], ['weather_type', '天气'], ['temperature', '气温（℃）'], ['rainfall', '降雨量（mm）'], ['wind_level', '风力'], ['collected', '采集时间'], ['data_source', '记录来源']],
    row: row => ({ ...row, city: names.get(String(row.area_code)) ?? row.area_code, collected: displayTime(row.collect_time) })
  });
}

export async function renderLocations(root, ctx) {
  const vehicles = await vehicleLookup(ctx);
  const plates = new Map(vehicles);
  return show(root, ctx, {
    path: '/collections/locations', title: '录入车辆定位',
    description: '手工录入会标记为人工补录；有关联运输任务时会归入该任务。运行中的模拟需先暂停。时间留空时用服务器当前时间。',
    filters: [choice('vehicle_id', '车辆', vehicles), keyword, ...timeFilters],
    fields: [choice('vehicle_id', '车辆', vehicles, true), number('longitude', '经度', -180, 180), number('latitude', '纬度', -90, 90), number('speed', '速度（km/h）', 0, 300, false), choice('transport_status', '运输状态', choices(['空闲', '运输中', '已到达']), true), time('update_time', '定位时间')],
    columns: [['plate', '车牌号'], ['source', '定位来源'], ['task_id', '运输任务'], ['longitude', '经度'], ['latitude', '纬度'], ['speed', '速度（km/h）'], ['transport_status', '运输状态'], ['updated', '定位时间']],
    row: row => ({ ...row, plate: plates.get(String(row.vehicle_id)) ?? row.vehicle_id, updated: displayTime(row.update_time),
      source: ({MANUAL:'人工补录',GPS_SIMULATOR:'模拟定位',GPS_DEVICE:'设备来源'})[row.source_type]||'历史来源未核实' })
  });
}
