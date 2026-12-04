import {assignmentFleet} from './vehicle-assignment.js';
// 调拨单：草稿 → 在途 → 收货。发运扣减调出仓库存，收货增加调入仓库存。
// 列表同时显示调出与调入仓房，区分跨库调拨和库内仓间调拨。
// 请求号失败重试沿用，成功后换新。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, fail, options, allRows, warehouseRows, fillOptions, documentActions, newRequestId, fmtTime } from './common.js';

const STATUS = {
  draft: '草稿', in_transit: '在途', received: '已收货', cancelled: '已取消'
};
const badge = status => h('span', { class: 'status-badge status-' + status, text: STATUS[status] || status || '—' });

export async function render(root, ctx) {
  root.classList.add('transfer-page');
  root.replaceChildren();
  const state = { page: 1 };
  const actionButton = documentActions(ctx);

  const filter = h('form', { class: 'filters', onsubmit: async e => {
    e.preventDefault(); state.page = 1; await load();
  } }, [
    field('状态', 'status', { tag: 'select', options: [
      ['', '全部'], ['draft', '草稿'], ['in_transit', '在途'], ['received', '已收货'], ['cancelled', '已取消']
    ] }),
    field('调入仓房', 'target_warehouse_id', { tag: 'select', options: [['', '全部']] }),
    field('关键词', 'keyword', { attrs: { placeholder: '单号 / 备注' } }),
    h('button', { type: 'submit', class: 'btn-primary', text: '查询' })
  ]);

  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');
  const transitBox = h('p', { class: 'hint' });

  const requestField = h('input', { type: 'hidden', name: 'request_id', value: newRequestId() });
  let submitting = false;
  const form = h('form', { class: 'edit-form', onsubmit: async e => {
    e.preventDefault();
    if (submitting) return;
    const v = readForm(form);
    const source = sourceInventories.get(v.source_inventory_id);
    const target = warehouseData.get(v.target_warehouse_id);
    if (!source || String(source.depot_id) !== v.source_depot_id || String(source.warehouse_id) !== v.source_warehouse_id ||
        !target || String(target.depot_id) !== v.target_depot_id || target.status !== '正常') {
      ctx.notice('粮库、仓房与库存不匹配，请重新选择', 'error'); return;
    }
    if (String(source.warehouse_id) === v.target_warehouse_id) {
      ctx.notice('调出与调入不能是同一仓房，请选择不同的调入仓房', 'error'); return;
    }
    const body = {
      source_depot_id: v.source_depot_id,
      source_inventory_id: v.source_inventory_id,
      target_depot_id: v.target_depot_id,
      target_warehouse_id: v.target_warehouse_id,
      quantity: v.quantity,
      remark: v.remark,
      request_id: v.request_id
    };
    const button = form.querySelector('button[type=submit]');
    submitting = true; button.disabled = true;
    try {
      const response = await api('/transfers', { method: 'POST', body, withResponse: true });
      const saved = response.data;
      const replayed = response.headers.get('Idempotency-Replayed') === 'true';
      ctx.notice(`${replayed ? '该调拨单已保存，本次未重复创建' : '调拨单已创建'}：${saved.quantity} 吨，状态为草稿，需调度员发运后形成在途库存`);
      form.reset();
      syncSourceWarehouses(true);
      syncTargetWarehouses(true);
      requestField.value = newRequestId();
      await load();
    } catch (error) { fail(ctx, error); } finally { submitting = false; button.disabled = false; }
  } }, [
    h('legend', { text: '新建调拨单（跨粮库或库内仓间，创建后需发运、收货）' }), requestField,
    field('调出粮库 *', 'source_depot_id', { tag: 'select', attrs: { required: true } }),
    field('调出仓房 *', 'source_warehouse_id', { tag: 'select', attrs: { required: true } }),
    field('来源可用库存 *', 'source_inventory_id', { tag: 'select', attrs: { required: true } }),
    field('调入粮库 *', 'target_depot_id', { tag: 'select', attrs: { required: true } }),
    field('调入仓房 *', 'target_warehouse_id', { tag: 'select', options: [['', '请选择']], attrs: { required: true } }),
    field('调拨数量/吨 *', 'quantity', { attrs: { required: true, pattern: '[0-9]+([.][0-9]{1,2})?', title: '正数，最多两位小数' } }),
    field('备注', 'remark', { attrs: { maxlength: 200 } }),
    h('button', { type: 'submit', class: 'btn-primary', text: '创建调拨单' })
  ]);
  if (!ctx.can('transfer:create')) form.hidden = true;

  // 下拉标签带粮库 + 仓房 + 品种，避免选错。
  let depots = [], materials = [], warehouses = [];
  let sourceInventories = new Map();
  try {
    [depots, materials, warehouses] = await Promise.all([
      options('/depots', 'depot_id', 'depot_name'),
      options('/materials', 'material_id', 'material_name'),
      warehouseRows()
    ]);
  } catch (error) { fail(ctx, error); }
  const dn = Object.fromEntries(depots), mn = Object.fromEntries(materials);
  const warehouseData = new Map(warehouses.map(row => [String(row.warehouse_id), row]));
  const fields = form.elements;
  const warehouseLabel = row => `${row.warehouse_name}（${row.warehouse_code}，总库容 ${row.total_capacity} 吨，${row.status}）`;
  fillOptions(filter.elements.target_warehouse_id, warehouses.map(row => [String(row.warehouse_id), `${dn[row.depot_id] || row.depot_id} / ${warehouseLabel(row)}`]), '全部仓房');
  fillOptions(fields.source_depot_id, depots, '请选择调出粮库');
  fillOptions(fields.target_depot_id, depots, '请选择调入粮库');

  function syncSourceInventory(clear = false) {
    const choices = [...sourceInventories].filter(([, row]) => String(row.depot_id) === fields.source_depot_id.value &&
      String(row.warehouse_id) === fields.source_warehouse_id.value && Number(row.available_quantity) > 0);
    fillOptions(fields.source_inventory_id, choices.map(([id, row]) => [id,
      `${mn[row.material_id] || row.material_id}（可用 ${row.available_quantity} 吨）`]),
    fields.source_warehouse_id.value ? (choices.length ? '请选择库存' : '该仓房暂无可用库存') : '请先选择调出仓房', clear ? '' : fields.source_inventory_id.value);
  }

  function syncSourceWarehouses(clear = false) {
    const choices = warehouses.filter(row => String(row.depot_id) === fields.source_depot_id.value && ['正常','停止入库'].includes(row.status));
    fillOptions(fields.source_warehouse_id, choices.map(row => [String(row.warehouse_id), warehouseLabel(row)]),
      fields.source_depot_id.value ? '请选择调出仓房' : '请先选择调出粮库', clear ? '' : fields.source_warehouse_id.value);
    syncSourceInventory(clear);
  }

  function syncTargetWarehouses(clear = false) {
    const choices = warehouses.filter(row => String(row.depot_id) === fields.target_depot_id.value && row.status === '正常' &&
      String(row.warehouse_id) !== fields.source_warehouse_id.value);
    fillOptions(fields.target_warehouse_id, choices.map(row => [String(row.warehouse_id), warehouseLabel(row)]),
      fields.target_depot_id.value ? (choices.length ? '请选择调入仓房' : '该粮库暂无可用调入仓房') : '请先选择调入粮库', clear ? '' : fields.target_warehouse_id.value);
  }

  fields.source_depot_id.onchange = () => { syncSourceWarehouses(true); syncTargetWarehouses(); };
  fields.source_warehouse_id.onchange = () => { syncSourceInventory(true); syncTargetWarehouses(); };
  fields.target_depot_id.onchange = () => syncTargetWarehouses(true);
  syncSourceWarehouses(true);
  syncTargetWarehouses(true);

  async function refreshSourceInventories() {
    if (form.hidden) return;
    try {
      const inventories = await allRows('/inventories');
      sourceInventories = new Map(inventories.map(inventory => [String(inventory.inventory_id), inventory]));
      syncSourceInventory();
    } catch (error) { fail(ctx, error); }
  }

  async function load() {
    try {
      const v = readForm(filter);
      const q = params({
        status: v.status, target_warehouse_id: v.target_warehouse_id, keyword: v.keyword,
        page: state.page, page_size: 20
      });
      const data = await api('/transfers?' + q);
      const taskList=ctx.can('gps:read')?await api('/transport-tasks?page_size=100').catch(()=>null):null;
      const tasks=new Map((taskList?.items||[]).map(task=>[String(task.transfer_id),task]));
      transitBox.textContent = `当前筛选范围内在途调拨合计：${data.summary?.in_transit_quantity ?? 0} 吨`;
      const rows = data.items.map(r => ({
        ...r,
        status_text: badge(r.status),
        created_at_text: fmtTime(r.created_at),
        dispatched_at_text: fmtTime(r.dispatched_at), received_at_text: fmtTime(r.received_at),
        // 同时显示调出与调入仓房，区分跨库与仓间调拨。
        source_text: `${r.source_depot_name || ''} / ${r.source_warehouse_name || '未分仓房'}`,
        target_text: `${r.target_depot_name || ''} / ${r.target_warehouse_name || r.target_warehouse_id}`,
        __op: h('span', { class: 'row-actions' },
          tasks.has(String(r.transfer_id))?h('button',{type:'button',onclick:()=>ctx.openPage?.('gis',{task_id:tasks.get(String(r.transfer_id)).task_id})},'定位并追踪车辆'):
            taskList&&r.status==='draft'&&r.source_depot_id!==r.target_depot_id&&ctx.can('transport:assign')?
              actionButton(r.transfer_id,'assign','绑定车辆与路线',()=>showAssignment(r)):null,
          r.status === 'draft' && ctx.can('transfer:dispatch')
            ? actionButton(r.transfer_id, 'dispatch', '发运', async () => {
                if (!confirm(`确认发运调拨单 ${r.transfer_id}？发运后扣减来源库存并形成在途。`)) return;
                try {
                  await api('/transfers/' + r.transfer_id + '/dispatch', { method: 'POST' });
                  ctx.notice('已发运，调拨单进入在途状态');
                  await Promise.all([load(), refreshSourceInventories()]);
                } catch (error) { fail(ctx, error); }
              }, 'btn-primary') : h('span'),
          r.status === 'in_transit' && ctx.user?.depot_id != null && r.target_depot_id != null &&
            String(ctx.user.depot_id) === String(r.target_depot_id) && ctx.can('transfer:receive')
            ? actionButton(r.transfer_id, 'receive', '收货', async () => {
                if (!confirm(`确认收货调拨单 ${r.transfer_id}？收货后目标仓房库存增加。`)) return;
                try {
                  const res = await api('/transfers/' + r.transfer_id + '/receive', { method: 'POST' });
                  ctx.notice(`已收货：目标库存 ${res.target_inventory_id}，${res.transfer.quantity} 吨已入库`);
                  await load();
                } catch (error) { fail(ctx, error); }
              }, 'btn-primary') : h('span'),
          r.status === 'draft' && ctx.can('transfer:create')
            ? actionButton(r.transfer_id, 'cancel', '取消', async () => {
                const reason = prompt('取消原因（可留空）：');
                if (reason === null) return;
                try {
                  await api('/transfers/' + r.transfer_id + '/cancel', { method: 'POST', body: { reason } });
                  ctx.notice('已取消草稿调拨单'); await load();
                } catch (error) { fail(ctx, error); }
              }) : h('span')
        )
      }));
      listBox.replaceChildren(table([
        ['transfer_id', '单号'], ['source_text', '调出粮库/仓房'], ['target_text', '调入粮库/仓房'],
        ['material_name', '品种'], ['quantity', '数量/吨'], ['status_text', '状态'],
        ['created_by_name', '创建人'], ['created_at_text', '创建时间（北京时间）'], ['dispatched_at_text', '发运生效时间'], ['received_at_text', '收货生效时间'],
        ['dispatched_by_name', '发运人'], ['received_by_name', '收货人'], ['remark', '备注'], ['__op', '操作']
      ], rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
    } catch (error) { fail(ctx, error); }
  }

  const assignment=h('section');
  async function showAssignment(transfer){
    const [vehicles,routes]=await Promise.all([allRows('/vehicles'),allRows('/routes')]);
    const compatibleRoutes=routes.filter(row=>row.route_status==='正常'&&
      ((row.start_depot_id===transfer.source_depot_id&&row.end_depot_id===transfer.target_depot_id)||
       (row.end_depot_id===transfer.source_depot_id&&row.start_depot_id===transfer.target_depot_id)));
    const fleet=assignmentFleet(vehicles,transfer),eligible=fleet.eligible;
    const request_id=newRequestId();
    const bind=h('form',{class:'edit-form',onsubmit:async event=>{
      event.preventDefault();if(submit.disabled)return;submit.disabled=true;
      try{await api('/transport-tasks',{method:'POST',body:{...readForm(bind),transfer_id:transfer.transfer_id,request_id}});
        assignment.replaceChildren();ctx.notice('车辆与路线已绑定；需点击发运，库存才会发生变动。');await load();}
      catch(error){fail(ctx,error);}finally{submit.disabled=false;}
    }});
    const submit=h('button',{type:'submit',disabled:!eligible.length||!compatibleRoutes.length},'确认绑定');
    bind.append(field('车辆','vehicle_id',{tag:'select',attrs:{required:true},options:[['','请选择车辆'],...fleet.options]}),
      field('已登记路线','route_id',{tag:'select',attrs:{required:true},options:[['','请选择路线'],...compatibleRoutes.map(row=>[row.route_id,row.route_name])]}),submit,
      h('button',{type:'button',onclick:()=>assignment.replaceChildren()},'取消绑定'));
    const selectable=new Set(eligible.map(v=>String(v.vehicle_id)));
    for(const option of bind.elements.vehicle_id.options)if(option.value&&!selectable.has(option.value))option.disabled=true;
    assignment.replaceChildren(h('h3',{text:`绑定调拨单 ${transfer.transfer_id} · ${transfer.source_depot_name} → ${transfer.target_depot_name}`}),
      ...(fleet.message?[h('p',{class:'hint',role:'status',text:fleet.message})]:[]),
      ...(!compatibleRoutes.length?[h('p',{class:'hint',text:'起终点之间没有正常可用的登记路线，请检查路线资料及人工封闭状态。'})]:[]),bind,
      h('button',{type:'button',class:'gis-secondary',onclick:()=>ctx.openPage?.('logistics-vehicles')},'查看车辆配置'));
    assignment.scrollIntoView({block:'nearest'});
  }

  root.append(filter, form, assignment, transitBox, listBox, pagerBox);
  await Promise.all([load(), refreshSourceInventories()]);
}
