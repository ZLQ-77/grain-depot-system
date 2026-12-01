import {
  text, number, choice, choices, time, timeFilters, area, temperature, humidity,
  depotLookup, roomLookup, vehicleLookup, canWrite, listView, writeForm, displayTime
} from './ui.js';
import { hasRoomDirectory, serverContract, supports } from './capabilities.js';

const keyword = text('keyword', '关键词', 100);
const collectTime = time('collect_time', '采集时间');

async function show(root, ctx, config) {
  const list = listView(root, ctx, config);
  if (canWrite(ctx, 'collection:create') && config.allowEntry !== false) {
    const entry = writeForm(ctx, {
      title: config.title, fields: config.fields,
      submit: body => ctx.api(config.path, { method: 'POST', body: config.payload?.(body) ?? body }),
      onSuccess: async () => {
        entry.fill();
        ctx.notice('记录已保存。若列表未显示新记录，可调整筛选条件。', 'success');
        await list.load(1);
      }
    });
    list.editor.append(entry.node);
    if (config.simulate) {
      const simulate = writeForm(ctx, {
        title: '一键模拟粮情采集', fields: config.simulate, defaults: { count: 1 },
        submit: body => ctx.api('/collections/iot/simulate', { method: 'POST', body: config.payload?.(body) ?? body }),
        onSuccess: async result => {
          ctx.notice(`已生成 ${result.count} 条模拟粮情记录。`, 'success');
          await list.load(1);
        }
      });
      list.editor.append(simulate.node);
    }
  }
  await list.load();
}

export async function renderIot(root, ctx) {
  const path = '/collections/iot';
  const contract = await serverContract(ctx);
  const roomsReady = hasRoomDirectory(contract) && supports(contract, 'get', path, { query: ['room_id'] });
  const writeOptions = { body: ['room_id'], permission: 'collection:create' };
  const depots = await depotLookup(ctx);
  const depotNames = new Map(depots);
  const rooms = new Map((roomsReady ? await roomLookup(ctx, depotNames) : []).map(room => [room.id, room]));
  const roomOptions = [...rooms.values()].map(room => [room.id, room.name]);
  const depot = choice('depot_id', '粮库', depots, true);
  const target = roomsReady ? choice('room_id', '仓房', roomOptions, true) : depot;
  return show(root, ctx, {
    path, title: '录入粮情记录',
    allowEntry: !roomsReady || supports(contract, 'post', path, writeOptions),
    payload: body => roomsReady ? { ...body, depot_id: rooms.get(body.room_id).depotId } : body,
    description: roomsReady ? '按粮库、仓房、设备和时间查询温湿度记录。' : '当前接口按粮库查询和录入，仓房关联待接入。时间留空时，录入使用服务器当前时间。',
    filters: [choice('depot_id', '粮库', depots), ...(roomsReady ? [choice('room_id', '仓房', roomOptions)] : []), text('device_code', '设备编号', 50), keyword, ...timeFilters],
    fields: [target, text('device_code', '设备编号', 50, true), temperature(), humidity(), collectTime],
    simulate: !roomsReady || supports(contract, 'post', `${path}/simulate`, writeOptions) ? [target, number('count', '模拟条数', 1, 100, true, 1)] : null,
    columns: [['depot', '粮库'], ...(roomsReady ? [['room', '仓房']] : []), ['device_code', '设备编号'], ['temperature', '温度（℃）'], ['humidity', '湿度（%）'], ['collected', '采集时间'], ['data_status', '数据状态']],
    row: row => ({ ...row, depot: depotNames.get(String(row.depot_id)) ?? row.depot_id,
      room: rooms.get(String(row.room_id))?.name ?? row.room_id, collected: displayTime(row.collect_time) })
  });
}

export function renderWeather(root, ctx) {
  return show(root, ctx, {
    path: '/collections/weather', title: '录入气象记录',
    description: '查询或录入各地区的天气、气温、降雨量与风力。时间留空时，录入使用服务器当前时间。',
    filters: [area(), keyword, ...timeFilters],
    fields: [area(true), text('weather_type', '天气类型', 50, true), temperature(), number('rainfall', '降雨量（mm）', 0, 9999.99), text('wind_level', '风力', 20), text('data_source', '数据来源', 80), collectTime],
    columns: [['area_code', '地区编码'], ['weather_type', '天气'], ['temperature', '气温（℃）'], ['rainfall', '降雨量（mm）'], ['wind_level', '风力'], ['collected', '采集时间'], ['data_source', '来源']],
    row: row => ({ ...row, collected: displayTime(row.collect_time) })
  });
}

export async function renderLocations(root, ctx) {
  const vehicles = await vehicleLookup(ctx);
  const plates = new Map(vehicles);
  return show(root, ctx, {
    path: '/collections/locations', title: '录入车辆定位',
    description: '按车辆和时间查询定位记录。录入经纬度、速度和运输状态，时间留空时使用服务器当前时间。',
    filters: [choice('vehicle_id', '车辆', vehicles), keyword, ...timeFilters],
    fields: [choice('vehicle_id', '车辆', vehicles, true), number('longitude', '经度', -180, 180), number('latitude', '纬度', -90, 90), number('speed', '速度（km/h）', 0, 300, false), choice('transport_status', '运输状态', choices(['空闲', '运输中', '已到达']), true), time('update_time', '定位时间')],
    columns: [['plate', '车牌号'], ['longitude', '经度'], ['latitude', '纬度'], ['speed', '速度（km/h）'], ['transport_status', '运输状态'], ['updated', '定位时间']],
    row: row => ({ ...row, plate: plates.get(String(row.vehicle_id)) ?? row.vehicle_id, updated: displayTime(row.update_time) })
  });
}
