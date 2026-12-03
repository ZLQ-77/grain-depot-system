// 6号：统计报表页面，挂进1号的动态页面框架（app.js 已预留 ./pages/reports/index.js）。
// 三类报表（库存/流水/告警）共用同一套：筛选表单 + summary + 表格 + 分页 + CSV 导出。
// 筛选口径与后端完全一致，CSV 用同一份筛选参数，只去掉 page/page_size。
import { api } from '../../shared/api.js';
import { h, field, table, pager, params, readForm, options, toISO8601, fmtTime, fail } from '../master/common.js';

export const pages = [{ id: 'reports', label: '统计报表', view: 'report:read', file: '/pages/reports/index.js' }];

export function warehouseFilterStatus(result) {
  if (result.status === 'fulfilled') return result.value.length
    ? { options: result.value, placeholder: '全部仓房' }
    : { options: [], placeholder: '暂无仓房', disabled: true, message: '当前查询范围没有仓房。' };
  const error = result.reason;
  const reason = error.details?.reason;
  const message = reason === 'DEMO_READ_ONLY' ? '只读演示模式不提供仓房筛选。'
    : reason === 'UPGRADE_REQUIRED' ? '数据库尚未升级，不能按仓房筛选。'
    : error.status === 403 ? '当前账号无权读取仓房列表。'
    : error.status === 401 ? '登录已失效，无法读取仓房列表。'
    : error.status === 503 ? '仓房服务暂不可用，请稍后重试。'
    : '仓房列表加载失败，请检查连接后重试。';
  return { options: [], placeholder: '仓房筛选不可用', disabled: true, message };
}

// 三个报表的列定义、筛选字段、接口路径
const REPORTS = {
  inventory: {
    label: '库存报表',
    endpoint: '/reports/inventory',
    filters: [['depot_id', '粮库'], ['warehouse_id', '仓房'], ['material_id', '品种']],
    columns: [
      ['depot_name', '粮库'], ['warehouse_name', '仓房'], ['material_name', '品种'], ['stock_quantity', '在库/吨'],
      ['available_quantity', '可用/吨'], ['min_quantity', '最低库存'], ['is_low_text', '低库存']
    ],
    // total_quantity 的标签由后端 total_label 决定（企业总库存 / 当前范围库存）。
    summary: [
      ['stock_quantity', '在库合计/吨'], ['in_transit_quantity', '在途合计/吨'], ['total_quantity', '企业总库存/吨', 'total_label'],
      ['available_quantity', '可用合计/吨'], ['inventory_count', '库存组合数'], ['low_inventory_count', '低库存数']
    ]
  },
  'stock-flows': {
    label: '出入库流水报表',
    endpoint: '/reports/stock-flows',
    filters: [['depot_id', '粮库'], ['material_id', '品种'], ['flow_type', '类型'], ['time_basis', '日期筛选依据'], ['start_time', '开始时间（北京时间）'], ['end_time', '结束时间（北京时间，不含）']],
    columns: [
      ['depot_name', '粮库'], ['material_name', '品种'], ['flow_type_text', '类型'], ['business_category', '业务类别'],
      ['quantity', '数量/吨'], ['before_stock', '变更前'], ['after_stock', '变更后'],
      ['operator_name', '经办人'], ['operation_time_text', '业务发生时间'], ['effective_time_text', '库存生效时间']
    ],
    summary: [
      ['in_quantity', '对外入库/吨'], ['out_quantity', '对外出库/吨'], ['net_quantity', '对外净变动/吨'],
      ['transfer_in_quantity', '调拨入库/吨'], ['transfer_out_quantity', '调拨出库/吨'],
      ['adjust_in_quantity', '盘盈/吨'], ['adjust_out_quantity', '盘亏/吨'],
      ['internal_in_quantity', '内部流入/吨'], ['internal_out_quantity', '内部流出/吨'],
      ['flow_count', '流水笔数']
    ]
  },
  alarms: {
    label: '告警报表',
    endpoint: '/reports/alarms',
    filters: [['depot_id', '粮库'], ['material_id', '品种'], ['kind', '类别'], ['status', '状态'], ['start_time', '开始时间'], ['end_time', '结束时间']],
    columns: [
      ['depot_name', '粮库'], ['material_name', '品种'], ['kind', '类别'],
      ['trigger_value', '触发值'], ['latest_value', '最新值'], ['status_text', '状态'],
      ['triggered_at_text', '触发时间'], ['recovered_at_text', '恢复时间']
    ],
    summary: [['event_count', '告警总数'], ['active_count', '活跃告警'], ['recovered_count', '已恢复']]
  }
};
const FILTER_LABELS = {
  time_basis: label => field(label, 'time_basis', { tag: 'select', options: [['effective', '库存生效时间'], ['business', '业务发生时间']] }),
  depot_id: label => field(label, 'depot_id', { tag: 'select', options: [['', '全部']] }),
  warehouse_id: label => field(label, 'warehouse_id', { tag: 'select', options: [['', '全部']] }),
  material_id: label => field(label, 'material_id', { tag: 'select', options: [['', '全部']] }),
  flow_type: label => field(label, 'flow_type', { tag: 'select', options: [['', '全部'], ['in', '入库'], ['out', '出库']] }),
  kind: label => field(label, 'kind', { tag: 'select', options: [['', '全部'], ['stock', '库存'], ['temperature', '温度'], ['humidity', '湿度']] }),
  status: label => field(label, 'status', { tag: 'select', options: [['', '全部'], ['active', '活跃'], ['recovered', '已恢复']] }),
  start_time: label => field(label, 'start_time', { attrs: { type: 'datetime-local' } }),
  end_time: label => field(label, 'end_time', { attrs: { type: 'datetime-local' } })
};
const percent = v => v === null || v === undefined ? '—' : v;

// 同时接受报表基础地址或完整导出地址，确保只追加一次/export。
export function csvExportPath(endpoint){return endpoint.replace(/\/export\/?$/,'').replace(/\/$/,'')+'/export';}
export async function downloadCsv(ctx,endpoint,query,button,feedback){
 if(button?.disabled)return;
 const original=button?.textContent;
 const notify=(message,kind='info')=>{ctx.notice(message,kind);if(feedback){feedback.textContent=message;feedback.dataset.kind=kind;}};
 if(button){button.disabled=true;button.textContent='正在导出…';button.setAttribute('aria-busy','true');}
 try{
  notify('正在准备 CSV 文件…');
  const exportQuery={...query};delete exportQuery.page;delete exportQuery.page_size;
  const result=await api(csvExportPath(endpoint)+'?'+params(exportQuery),{asBlob:true,withResponse:true});
  if(!/text\/csv/i.test(result.headers.get('Content-Type')||''))throw new Error('导出接口未返回 CSV 文件，请稍后重试');
  const base=endpoint.replace(/\/export\/?$/,'').split('/').pop();
  const filename=(result.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]||base+'-report.csv').split(/[\\/]/).pop();
  const url=URL.createObjectURL(result.data);
  try{const a=h('a',{href:url,download:filename});document.body.append(a);try{a.click();}finally{a.remove();}}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  notify('已发起下载：'+filename+'。暂无在途记录时，CSV 仍包含表头。','success');
 }catch(error){notify(error.message||'导出失败，请稍后重试','error');if(error.status===401)fail(ctx,error);}
 finally{if(button){button.disabled=false;button.textContent=original;button.removeAttribute('aria-busy');}}
}

export async function render(root, ctx) {
  root.classList.add('reports-page');
  root.replaceChildren();
  const state = { current: 'inventory', page: 1 };
  // 请求序号：快速切换页签/筛选/分页时，只允许最新一次请求渲染，防止旧响应覆盖新页面。
  let requestSeq = 0;

  const tabs = h('div', { class: 'tabs' });
  const filterBox = h('div');
  const summaryBox = h('div', { class: 'metrics' });
  const listBox = h('div', { class: 'table-wrap' });
  const pagerBox = h('div');
  const exportBox = h('div', { class: 'report-footer' });
  const exportFeedback=h('p',{class:'report-export-status',role:'status','aria-live':'polite'});

  // 预拉粮库、仓房、品种下拉（与流水页同一个来源）
  const [depotResult, materialResult, warehouseResult] = await Promise.allSettled([
    options('/depots', 'depot_id', 'depot_name'), options('/materials', 'material_id', 'material_name'),
    options('/warehouses', 'warehouse_id', 'warehouse_name')
  ]);
  const depots = depotResult.value ?? [], materials = materialResult.value ?? [];
  const warehouseFilter = warehouseFilterStatus(warehouseResult);
  for (const result of [depotResult, materialResult, warehouseResult]) {
    if (result.status === 'rejected' && (result !== warehouseResult || result.reason.status === 401)) fail(ctx, result.reason);
  }
  const dn = Object.fromEntries(depots), mn = Object.fromEntries(materials);
  const wn = Object.fromEntries(warehouseFilter.options);

  function buildTabs() {
    tabs.replaceChildren(...Object.entries(REPORTS).map(([id, r]) =>
      h('button', {
        type: 'button', class: 'tab' + (id === state.current ? ' active' : ''),
        text: r.label,
        onclick: () => { if (state.current === id) return; state.current = id; state.page = 1; buildTabs(); buildFilter(); load(); }
      })
    ));
  }

  function buildFilter() {
    const cfg = REPORTS[state.current];
    const form = h('form', { class: 'filters', 'data-report':state.current, onsubmit: async e => { e.preventDefault(); state.page = 1; await load(); } });
    for (const [key, label] of cfg.filters) {
      const node = FILTER_LABELS[key](label);
      const control = node.querySelector('input,select');
      if (key === 'depot_id') control.replaceChildren(h('option', { value: '', text: '全部粮库' }), ...depots.map(([v, t]) => h('option', { value: v, text: t })));
      if (key === 'warehouse_id') {
        control.replaceChildren(h('option', { value: '', text: warehouseFilter.placeholder }),
          ...warehouseFilter.options.map(([value, text]) => h('option', { value, text })));
        control.disabled = Boolean(warehouseFilter.disabled);
      }
      if (key === 'material_id') control.replaceChildren(h('option', { value: '', text: '全部品种' }), ...materials.map(([v, t]) => h('option', { value: v, text: t })));
      form.append(node);
    }
    form.append(h('div',{class:'report-filter-actions'},
      h('button', { type:'submit', text:'查询' }),
      h('button', { type:'button', class:'report-reset', text:'重置', onclick:()=>{form.reset();state.page=1;load();} })
    ));
    filterBox.replaceChildren(...[form, cfg.filters.some(([key]) => key === 'warehouse_id') && warehouseFilter.message
      ? h('p', { class: 'hint', role: 'status', text: warehouseFilter.message }) : null].filter(Boolean));
  }

  // 收集筛选参数，供查询与导出共用（唯一口径）
  function currentQuery() {
    const form = filterBox.querySelector('form');
    const v = readForm(form);
    const q = { page: state.page, page_size: 20 };
    for (const [key] of REPORTS[state.current].filters) {
      const value = v[key];
      q[key] = (key === 'start_time' || key === 'end_time') && value ? toISO8601(value) : (value || '');
    }
    return q;
  }

  async function load() {
    // 每次请求拿一个序号 + 当前页签快照；响应回来时若不匹配就丢弃，防止旧请求覆盖新页面。
    const seq = ++requestSeq;
    const reportId = state.current;
    const cfg = REPORTS[reportId];
    const query = currentQuery();
    try {
      const data = await api(cfg.endpoint + '?' + params(query));
      if (seq !== requestSeq || state.current !== reportId) return;
      summaryBox.replaceChildren(...cfg.summary.map(([key, label, labelFrom]) => {
        const text = labelFrom && data.summary?.[labelFrom] ? data.summary[labelFrom] + '/吨' : label;
        return h('article', { class: 'metric' }, h('small', { text }),
          h('strong', { text: String(data.summary?.[key] ?? 0) }));
      }));
      const rows = (data.items || []).map(r => ({
        ...r,
        depot_name: r.depot_name || dn[String(r.depot_id)] || r.depot_id || '—',
        warehouse_name: r.warehouse_name || (r.warehouse_id ? wn[String(r.warehouse_id)] || r.warehouse_id : '—'),
        material_name: r.material_name || (r.material_id ? mn[String(r.material_id)] || r.material_id : '—'),
        flow_type_text: r.flow_type === 'in' ? '入库' : r.flow_type === 'out' ? '出库' : '—',
        business_category: r.business_category || '—',
        is_low_text: r.is_low === true ? '是' : '否',
        status_text: r.status === 'active' ? '活跃' : r.status === 'recovered' ? '已恢复' : '—',
        operation_time_text: fmtTime(r.operation_time), effective_time_text: fmtTime(r.created_at),
        triggered_at_text: fmtTime(r.triggered_at), recovered_at_text: fmtTime(r.recovered_at)
      }));
      listBox.replaceChildren(table(cfg.columns, rows));
      pagerBox.replaceChildren(pager(data, p => { state.page = p; load(); }));
      if (data.pending) ctx.notice('告警数据待接口接入；当前显示为 0 属正常，不代表没有告警。');
      const exportControls = [
        h('button', {
          type: 'button', text: reportId === 'inventory' ? '导出在库明细 CSV' : '导出 CSV',
          onclick:event=>downloadCsv(ctx,cfg.endpoint,query,event.currentTarget,exportFeedback)
        })
      ];
      // 库存页的「在库+在途」总量不能用单个CSV核对，另给在途明细导出。
      if (reportId === 'inventory') exportControls.push(
        h('button', {
          type: 'button', class: 'gis-secondary', text: '导出在途明细 CSV',
          onclick:event=>downloadCsv(ctx,'/reports/in-transit',query,event.currentTarget,exportFeedback)
        })
      );
      exportBox.replaceChildren(
        h('div', { class: 'report-export-copy' },
          h('strong', { text: reportId === 'inventory' ? '导出在库明细（在途量另见在途明细）' : '导出筛选结果' }),
          h('span', { text: `共 ${data.total ?? 0} 条，单次最多导出 10000 条` }),
          reportId === 'inventory' && data.summary?.in_transit_scope
            ? h('span', { text: '在途口径：' + data.summary.in_transit_scope }) : null
        ),
        ...exportControls,exportFeedback
      );
    } catch (error) { if (seq === requestSeq) fail(ctx, error); }
  }

  root.append(
    tabs,
    h('p', { class: 'hint', text: '库存报表：企业总库存 = 在库量 + 在途量。流水报表：内部调拨与盘存调整单独列示，不计入对外进出量。合计与导出均按全部筛选结果计算。' }),
    filterBox, summaryBox, listBox, pagerBox, exportBox
  );
  buildTabs(); buildFilter();
  await load();
}
