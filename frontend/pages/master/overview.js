import { api } from '../../shared/api.js';
import { h } from './common.js';
import {time} from '../gis/model.js';
const cities={'420100':'湖北省武汉市','420500':'湖北省宜昌市','420600':'湖北省襄阳市'};
const rateOf=(stock,capacity)=>Number(capacity)>0?(Number(stock)/Number(capacity)*100).toFixed(1):'—';

// 数字格式化：保留千分位，参考图中 23,500 这种完整数字比缩写更直观。
function fmtNum(n) {
  return (Number(n) || 0).toLocaleString('zh-CN');
}

// 便当盒指标卡：kind 决定配色与大小，主卡 primary 占更大网格。
function metricCard({ label, value, unit, note, kind, primary }) {
  return h('div', { class: 'ov-metric' + (primary ? ' is-primary' : '') + (kind ? ' k-' + kind : '') },
    h('span', { class: 'ov-metric-label', text: label }),
    h('div', { class: 'ov-metric-value' },
      h('strong', { text: String(value) }),
      unit ? h('em', { text: unit }) : null),
    note ? h('span', { class: 'ov-metric-note', text: note }) : null,
    null);
}

// 粮库瀑布流卡片：高度随库容/备注自然不同，形成高低错落。
function depotCard(depot, inventory, onPick) {
  const inv = inventory || { stock: 0, kinds: 0 };
  const rate = Number(depot.total_capacity)>0 ? rateOf(inv.stock,depot.total_capacity) : '—';
  const isMaintenance = depot.status === '维护中';
  const node = h('button', {
    type: 'button',
    class: 'ov-depot-card' + (isMaintenance ? ' is-maint' : depot.status==='停用'?' is-disabled':''),
    onclick: () => onPick(depot, inv)
  },
    h('span', { class: 'ov-depot-top' },
      h('span', { class: 'ov-depot-code', text: depot.depot_code }),
      h('span', { class: 'ov-depot-status', text: depot.status })),
    h('strong', { class: 'ov-depot-name', text: depot.depot_name }),
    h('span', { class: 'ov-depot-meta', text: `${depot.depot_type || '粮库'} · ${inv.kinds} 个品种` }),
    h('span', { class: 'ov-depot-bar' },
      h('i', { style: `width:${rate==='—'?0:Math.min(100,Number(rate))}%` })),
    h('span', { class: 'ov-depot-foot' },
      h('span', { text: `库存 ${fmtNum(inv.stock)} 吨` }),
      h('span', { text: `库容利用率 ${rate}%` })));
  return node;
}

// 右侧粘性详情面板：点左侧粮库卡片后更新，默认展示第一个。
function detailPanel() {
  return h('aside', { class: 'ov-detail' },
    h('div', { class: 'ov-detail-empty' },
      h('span', { class: 'ov-detail-kicker', text: '粮库详情' }),
      h('h3', { text: '选择一个粮库' }),
      h('p', { text: '点击左侧粮库卡片，查看库存构成与库容使用情况。' })));
}

function renderDetail(panel, depot, inv, materialNames, flows) {
  const rows = inv.items.map(item => h('div', { class: 'ov-detail-row' },
    h('span', { class: 'ov-detail-row-name', text: materialNames[item.material_id] || item.material_id }),
    h('span', { class: 'ov-detail-row-val', text: `${fmtNum(item.stock_quantity)} 吨` })));
  const rate = depot.total_capacity ? rateOf(inv.stock,depot.total_capacity) : '—';
  panel.replaceChildren(
    h('span', { class: 'ov-detail-kicker', text: '粮库详情' }),
    h('h3', { class: 'ov-detail-title', text: depot.depot_name }),
    h('span', { class: 'ov-detail-code', text: `${depot.depot_code} · ${cities[depot.area_code] || '地区待完善'}` }),
    h('div', { class: 'ov-detail-stat' },
      h('div', {}, h('small', { text: '当前库存' }), h('strong', { text: fmtNum(inv.stock) }), h('em', { text: '吨' })),
      h('div', {}, h('small', { text: '总库容' }), h('strong', { text: fmtNum(depot.total_capacity) }), h('em', { text: '吨' })),
      h('div', {}, h('small', { text: '库容利用率' }), h('strong', { text: String(rate) }), h('em', { text: '%' }))),
    h('div', { class: 'ov-detail-section-title', text: '库存构成' }),
    rows.length ? h('div', { class: 'ov-detail-rows' }, rows) : h('p', { class: 'ov-detail-empty-text', text: '暂无库存组合' }),
    h('div', { class: 'ov-detail-section-title', text: '最近登记' }),
    flows.length
      ? h('div', { class: 'ov-detail-rows' }, flows.slice(0, 3).map(f => h('div', { class: 'ov-detail-row' },
          h('span', { class: 'ov-detail-row-name', text: `${f.flow_type === 'in' ? '入库' : '出库'} · ${fmtNum(f.quantity)} 吨` }),
          h('span', { class: 'ov-detail-row-val', text: (f.operation_time || '').slice(5, 16).replace('T', ' ') }))))
      : h('p', { class: 'ov-detail-empty-text', text: '暂无出入库流水' }));
}

export async function render(container, ctx) {
  container.classList.add('overview-page');

  // 全出血横幅：用负 margin 突破 .panel 内边距，铺满内容区（第 6/7 条）。
  const hero = h('section', { class: 'ov-hero' },
    h('span', { class: 'ov-hero-tag', text: '库存与作业' }),
    h('h2', { text: '粮库运营总览' }),
    h('p', { text: '查看当前库存、粮库资料与最近出入库记录。' }),
    h('span', { class: 'ov-hero-mode', text: ctx.mode === 'demo' ? '演示数据' : '已连接数据库' }));

  // 便当盒指标区：先放骨架，数据到了再替换（第 1/2 条）。
  const bento = h('section', { class: 'ov-bento' });
  // 40/60 主体：左瀑布流，右粘性详情（第 3/4/5/8 条）。
  const left = h('div', { class: 'ov-left' },
    h('div', { class: 'ov-section-head' },
      h('div', {}, h('span', { class: 'ov-sec-kicker', text: '粮库列表' }), h('h3', { text: '粮库分布' })),
      h('span', { class: 'ov-sec-hint', text: '点击卡片查看详情' })),
    h('div', { class: 'ov-waterfall' }));
  const detail = detailPanel();
  const split = h('section', { class: 'ov-split' }, left, detail);

  const flowBody=h('tbody');
  const flowSection=h('section',{class:'ov-business-section'},h('div',{class:'ov-business-heading'},h('h3',{text:'最近出入库流水'})),h('div',{class:'ov-table-scroll'},h('table',{},h('thead',{},h('tr',{},...['时间','流水编号','粮库','品种','作业类型','数量 / 吨','经办人'].map(text=>h('th',{text})))),flowBody)));
  const riskBody=h('div',{class:'ov-risk-list'});
  const riskSection=h('section',{class:'ov-business-section'},h('div',{class:'ov-business-heading'},h('h3',{text:'活跃预警'})),riskBody);
  const jump=(id)=>document.querySelector('#nav button[data-id="'+id+'"]')?.click();
  const link=(id,label)=>document.querySelector('#nav button[data-id="'+id+'"]')?h('button',{type:'button',class:'ov-section-link',text:label,onclick:()=>jump(id)}):null;
  flowSection.querySelector('.ov-business-heading').append(...[link('stockFlows','查看流水 / 登记出入库')].filter(Boolean));
  riskSection.querySelector('.ov-business-heading').append(...[link('thresholds','查看库存预警'),link('gis','地图定位')].filter(Boolean));
  container.append(hero, bento, split,flowSection,riskSection);

  try {
    // 三个只读接口并行拉取，任何一个失败都不影响其它模块展示。
    const [depotsRes, materialsRes, invRes, flowsRes, alarmsRes] = await Promise.allSettled([
      api('/depots?page_size=100'),
      api('/materials?page_size=100'),
      api('/inventories?page_size=100'),
      api('/stock-flows?page_size=8'),
      api('/alarms?status=active&page_size=8')
    ]);
    const depots = depotsRes.status === 'fulfilled' ? depotsRes.value.items : [];
    const materials = materialsRes.status === 'fulfilled' ? materialsRes.value.items : [];
    const inventories = invRes.status === 'fulfilled' ? invRes.value.items : [];

    const materialNames = Object.fromEntries(materials.map(m => [m.material_id, m.material_name]));
    // 按粮库聚合库存：总库存、品种数、明细。
    const invMap = {};
    for (const d of depots) invMap[d.depot_id] = { stock: 0, kinds: 0, items: [] };
    for (const inv of inventories) {
      const bucket = invMap[inv.depot_id] || (invMap[inv.depot_id] = { stock: 0, kinds: 0, items: [] });
      bucket.stock += Number(inv.stock_quantity) || 0;
      bucket.items.push(inv);
      bucket.kinds = new Set(bucket.items.map(item=>String(item.material_id))).size;
    }
    const totalStock = inventories.reduce((s, i) => s + (Number(i.stock_quantity) || 0), 0);
    const totalCapacity = depots.reduce((s, d) => s + (Number(d.total_capacity) || 0), 0);
    const normalCount = depots.filter(d => d.status === '正常').length;
    const usageRate = totalCapacity ? rateOf(totalStock,totalCapacity) : '—';

    // 便当盒：第 1 张主卡放大，其余三张小卡，大小错落有主次。
    bento.replaceChildren(
      metricCard({ label: '在库总量', value: fmtNum(totalStock), unit: '吨', note: `${inventories.length} 个库存组合`, kind: 'green', primary: true }),
      metricCard({ label: '粮库数量', value: depots.length, unit: '座', note: `${normalCount} 座运行中`, kind: 'gold' }),
      metricCard({ label: '粮食品种', value: materials.length, unit: '类', note: '已完成主数据建档', kind: 'blue' }),
      metricCard({ label: '库容利用率', value: usageRate, unit: '%', note: `总库容 ${fmtNum(totalCapacity)} 吨`, kind: 'sand' }));

    const depotNames=Object.fromEntries(depots.map(d=>[d.depot_id,d.depot_name]));
    if(flowsRes.status==='fulfilled'){
      const flows=flowsRes.value.items||[];
      flowBody.replaceChildren(...flows.map(f=>h('tr',{},...[
        time(f.operation_time),f.flow_id,depotNames[f.depot_id]||'粮库 '+f.depot_id,materialNames[f.material_id]||'品种 '+f.material_id,f.flow_type==='in'?'入库':'出库',fmtNum(f.quantity),f.operator_name||'未登记'
      ].map(text=>h('td',{text:String(text??'—')})))));
      if(!flows.length)flowBody.append(h('tr',{},h('td',{colspan:'7',class:'ov-empty',text:'暂无出入库流水，可通过上方入口登记作业。'})));
    }else flowBody.append(h('tr',{},h('td',{colspan:'7',class:'ov-empty',text:'流水暂时读取失败，请刷新重试。'})));
    if(alarmsRes.status==='fulfilled'){
      const alarms=alarmsRes.value.items||[];
      riskSection.querySelector('h3').textContent='活跃预警 · '+fmtNum(alarmsRes.value.total||0)+' 条';
      riskBody.replaceChildren(...alarms.map(a=>h('div',{class:'ov-risk-item'},h('span',{class:'ov-risk-dot','aria-hidden':'true'}),h('strong',{text:({stock:'库存不足',temperature:'温度超限',humidity:'湿度超限'})[a.kind]||'业务预警'}),h('span',{text:depotNames[a.depot_id]||'粮库 '+a.depot_id}),h('time',{text:time(a.triggered_at)}))));
      if(!alarms.length)riskBody.append(h('p',{class:'ov-empty',text:'当前范围内暂无活跃预警。'}));
    }else riskBody.append(h('p',{class:'ov-empty',text:'预警暂时读取失败，请刷新重试。'}));
    // 瀑布流：按库存量降序，卡片内容长短不一自然错落。
    const waterfall = left.querySelector('.ov-waterfall');
    const pick = async (depot, inv) => {
      let flows = [];
      try {
        const res = await api(`/stock-flows?depot_id=${encodeURIComponent(depot.depot_id)}&page_size=5`);
        flows = res.items || [];
      } catch (_) { /* 流水不可用时只展示库存 */ }
      renderDetail(detail, depot, inv, materialNames, flows);
      waterfall.querySelectorAll('.ov-depot-card').forEach(c => c.classList.toggle('selected', c.dataset.id === String(depot.depot_id)));
    };
    const sorted = depots.slice().sort((a, b) => (invMap[b.depot_id]?.stock || 0) - (invMap[a.depot_id]?.stock || 0));
    const cards = sorted.map(d => {
      const node = depotCard(d, invMap[d.depot_id] || { stock: 0, kinds: 0 }, pick);
      node.dataset.id = String(d.depot_id);
      return node;
    });
    split.classList.toggle('is-single-depot', cards.length === 1);
    split.classList.toggle('has-three-depots',cards.length===3);
    waterfall.replaceChildren(...cards);
    if (cards.length) {
      cards[0].classList.add('selected');
      renderDetail(detail, sorted[0], invMap[sorted[0].depot_id] || { stock: 0, kinds: 0, items: [] }, materialNames, []);
      // 首屏也把流水补上（异步，不阻塞卡片渲染）。
      pick(sorted[0], invMap[sorted[0].depot_id] || { stock: 0, kinds: 0, items: [] });
    } else {
      waterfall.append(h('p', { class: 'ov-empty', text: '暂无粮库数据' }));
    }
  } catch (error) {
    ctx.notice('工作台数据加载失败：' + error.message, 'error');
  }
}
