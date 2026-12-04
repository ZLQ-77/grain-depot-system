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
      const taskList=ctx.can('gps:read')?await allRows('/transport-tasks').catch(()=>null):null;
      const tasks=new Map();for(const task of taskList||[]){const key=String(task.transfer_id);if(!tasks.has(key))tasks.set(key,[]);tasks.get(key).push(task);}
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
          tasks.has(String(r.transfer_id))?h('button',{type:'button',onclick:()=>showFleet(tasks.get(String(r.transfer_id)))},'查看车队（'+tasks.get(String(r.transfer_id)).length+'辆）'):
            taskList&&r.status==='draft'&&r.source_depot_id!==r.target_depot_id&&ctx.can('transport:assign')?
              actionButton(r.transfer_id,'assign','安排车型与数量',()=>showAssignment(r)):null,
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
                if (!confirm(`确认收货调拨单 ${r.transfer_id}？请确认本单全部车辆已到货并核验数量；确认后整单入库并释放全部车辆。`)) return;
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
  function showFleet(tasks){
    assignment.replaceChildren(h('h3',{},'调拨单 '+tasks[0].transfer_id+' · 已安排 '+tasks.length+' 辆车'),
      h('p',{class:'hint'},'每车独立配载和定位；发运、收货按整张调拨单统一核算。'),
      h('div',{class:'table-wrap'},table([['plate_no','车牌'],['capacity','额定载重/吨'],['quantity','本车装载/吨'],['driver_name','驾驶员'],['__track','车辆定位']],tasks.map(t=>({...t,__track:h('button',{type:'button',onclick:()=>ctx.openPage?.('gis',{task_id:t.task_id})},'定位并追踪该车')})))),
      h('button',{type:'button',onclick:()=>assignment.replaceChildren()},'关闭车队明细'));
    assignment.scrollIntoView({block:'nearest'});
  }
  async function showAssignment(transfer){
    try{
    const [vehicles,routes]=await Promise.all([allRows('/vehicles'),allRows('/routes')]);
    const compatibleRoutes=routes.filter(row=>row.route_status==='正常'&&
      ((String(row.start_depot_id)===String(transfer.source_depot_id)&&String(row.end_depot_id)===String(transfer.target_depot_id))||
       (String(row.end_depot_id)===String(transfer.source_depot_id)&&String(row.start_depot_id)===String(transfer.target_depot_id))));
    const available=vehicles.filter(v=>v.available_for_assignment&&String(v.current_depot_id)===String(transfer.source_depot_id));
    const groups=new Map();for(const v of available){const key=JSON.stringify([v.vehicle_type,Number(v.capacity)]);if(!groups.has(key))groups.set(key,{vehicle_type:v.vehicle_type,capacity:Number(v.capacity),available:0});groups.get(key).available++;}
    const models=[...groups.entries()].sort((a,b)=>b[1].capacity-a[1].capacity),lines=h('div',{class:'fleet-allocation-lines'}),summary=h('p',{class:'fleet-allocation-summary',role:'status'});
    let request_id=newRequestId(),lastBody='',submitting=false;
    const submit=h('button',{type:'submit',class:'btn-primary'},'确认安排车辆');
    const selected=()=>[...lines.children].map(row=>{const group=groups.get(row.querySelector('select').value);return group?{vehicle_type:group.vehicle_type,capacity:String(group.capacity),count:Number(row.querySelector('input').value)}:null;}).filter(Boolean);
    const update=()=>{
      const choices=selected(),counts=new Map();let total=0,count=0,valid=choices.length>0;
      for(const g of choices){total+=Number(g.capacity)*g.count;count+=g.count;const key=JSON.stringify([g.vehicle_type,Number(g.capacity)]);counts.set(key,(counts.get(key)||0)+g.count);if(!Number.isInteger(g.count)||g.count<1)valid=false;}
      for(const [key,n]of counts)if(n>groups.get(key).available)valid=false;
      if(counts.size!==choices.length)valid=false;
      const short=Math.max(0,Number(transfer.quantity)-total);
      summary.textContent='调拨 '+transfer.quantity+' 吨 · 已选 '+count+' 辆 · 总运力 '+total.toFixed(2)+' 吨'+(short?' · 还缺 '+short.toFixed(2)+' 吨运力':' · 剩余运力 '+(total-Number(transfer.quantity)).toFixed(2)+' 吨')+(!valid?'；请检查数量、可用车辆和重复车型':'');
      submit.disabled=submitting||!valid||short>0||count>50||!compatibleRoutes.length;
    };
    const addLine=()=>{
      const row=h('div',{class:'edit-form fleet-allocation-row'}),model=field('车型 / 额定载重','model',{tag:'select',options:models.map(([key,g])=>[key,g.vehicle_type+' · '+g.capacity+'吨（可用'+g.available+'辆）'])}),count=field('车辆数量 / 辆','count',{attrs:{type:'number',required:true,min:1,max:50,step:1,value:Math.max(1,Math.ceil(Number(transfer.quantity)/(models[0]?.[1].capacity||1)))}});
      row.append(model,count,h('button',{type:'button',onclick:()=>{row.remove();update();}},'移除此车型'));row.addEventListener('input',update);row.addEventListener('change',update);lines.append(row);update();
    };
    const bind=h('form',{class:'fleet-plan-form',onsubmit:async event=>{
      event.preventDefault();update();if(submit.disabled)return;submitting=true;submit.disabled=true;
      const body={transfer_id:transfer.transfer_id,route_id:bind.elements.route_id.value,groups:selected()};
      const content=JSON.stringify(body);if(lastBody&&lastBody!==content)request_id=newRequestId();lastBody=content;
      try{const saved=await api('/transport-plans',{method:'POST',body:{...body,request_id}});ctx.notice('已安排 '+saved.vehicle_count+' 辆车，总运力 '+saved.total_capacity+' 吨。请核对后发运。');showFleet(saved.tasks);await load();}
      catch(error){fail(ctx,error);}finally{submitting=false;update();}
    }},lines,h('button',{type:'button',onclick:addLine,disabled:!models.length},'添加另一车型'),
      field('已登记路线 *','route_id',{tag:'select',attrs:{required:true},options:[['','请选择正常可用路线'],...compatibleRoutes.map(r=>[r.route_id,r.route_name])]}),summary,
      h('div',{class:'row-actions'},submit,h('button',{type:'button',onclick:()=>assignment.replaceChildren()},'取消安排')));
    assignment.replaceChildren(h('div',{class:'fleet-assignment-panel'},h('h3',{},'安排调拨单 '+transfer.transfer_id+' · '+transfer.source_depot_name+' → '+transfer.target_depot_name),
      h('p',{class:'hint'},'按车型、载重和辆数安排本库空闲车辆。系统自动分配具体车牌和每车装载量，绑定不扣库存。'),
      !available.length?h('p',{class:'hint'},'当前调出粮库没有空闲车辆，请维护驻库车辆或等待其他任务完成。'):null,
      !compatibleRoutes.length?h('p',{class:'hint'},'没有正常可用的登记路线，请先核对路线和人工封闭状态。'):null,bind,
      h('button',{type:'button',onclick:()=>ctx.openPage?.('logistics-vehicles')},'查看车辆资料')));
    if(models.length)addLine();else update();
    assignment.scrollIntoView({block:'nearest'});
    }catch(error){fail(ctx,error);}
  }

  root.append(filter, form, assignment, transitBox, listBox, pagerBox);
  await Promise.all([load(), refreshSourceInventories()]);
}
