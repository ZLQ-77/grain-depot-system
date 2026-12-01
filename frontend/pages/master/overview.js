// 工作台首页：把主数据、库存做成一屏可读的运营概览。
// 只做展示与跳转，不写任何业务数据；所有数字来自现有只读接口。
// 设计落地（对照"网页词典"10 条）：
//   1 卡片层次    —— 浅边框 + 柔和阴影 + 背景层级
//   2 便当盒      —— 4 个不等尺寸指标卡，主卡放大
//   3 瀑布流      —— 粮库卡片按库容高低错落排布（CSS columns）
//   4 40/60       —— 左 40% 粮库瀑布流，右 60% 详情面板
//   5 轻微重叠    —— 卡片角标压在卡片边缘
//   6 杂志式排版  —— 超大标题 + eyebrow + 字号对比
//   7 图片突破容器—— 顶部横幅铺满内容区宽度（全出血）
//   8 粘性滚动    —— 右侧详情面板 sticky 固定，左侧随滚动切换
import { api } from '../../shared/api.js';
import { h } from './common.js';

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
    h('span', { class: 'ov-metric-corner', 'aria-hidden': 'true' }));
}

// 粮库瀑布流卡片：高度随库容/备注自然不同，形成高低错落。
function depotCard(depot, inventory, onPick) {
  const inv = inventory || { stock: 0, kinds: 0 };
  const rate = depot.total_capacity ? Math.min(100, Math.round(inv.stock / depot.total_capacity * 100)) : 0;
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
      h('i', { style: `width:${rate}%` })),
    h('span', { class: 'ov-depot-foot' },
      h('span', { text: `库存 ${fmtNum(inv.stock)} 吨` }),
      h('span', { text: `库容占用 ${rate}%` })));
  return node;
}

// 右侧粘性详情面板：点左侧粮库卡片后更新，默认展示第一个。
function detailPanel() {
  return h('aside', { class: 'ov-detail' },
    h('div', { class: 'ov-detail-empty' },
      h('span', { class: 'ov-detail-kicker', text: 'DEPOT PROFILE' }),
      h('h3', { text: '选择一个粮库' }),
      h('p', { text: '点击左侧粮库卡片，查看库存构成与库容使用情况。' })));
}

function renderDetail(panel, depot, inv, materialNames, flows) {
  const rows = inv.items.map(item => h('div', { class: 'ov-detail-row' },
    h('span', { class: 'ov-detail-row-name', text: materialNames[item.material_id] || item.material_id }),
    h('span', { class: 'ov-detail-row-val', text: `${fmtNum(item.stock_quantity)} 吨` })));
  const rate = depot.total_capacity ? Math.min(100, Math.round(inv.stock / depot.total_capacity * 100)) : 0;
  panel.replaceChildren(
    h('span', { class: 'ov-detail-kicker', text: 'DEPOT PROFILE' }),
    h('h3', { class: 'ov-detail-title', text: depot.depot_name }),
    h('span', { class: 'ov-detail-code', text: `${depot.depot_code} · ${depot.area_code}` }),
    h('div', { class: 'ov-detail-stat' },
      h('div', {}, h('small', { text: '当前库存' }), h('strong', { text: fmtNum(inv.stock) }), h('em', { text: '吨' })),
      h('div', {}, h('small', { text: '总库容' }), h('strong', { text: fmtNum(depot.total_capacity) }), h('em', { text: '吨' })),
      h('div', {}, h('small', { text: '库容占用' }), h('strong', { text: String(rate) }), h('em', { text: '%' }))),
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
    h('span', { class: 'ov-hero-tag', text: 'OVERVIEW · 实时概览' }),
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

  container.append(hero, bento, split);

  try {
    // 三个只读接口并行拉取，任何一个失败都不影响其它模块展示。
    const [depotsRes, materialsRes, invRes] = await Promise.allSettled([
      api('/depots?page_size=100'),
      api('/materials?page_size=100'),
      api('/inventories?page_size=100')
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
      bucket.kinds += 1;
      bucket.items.push(inv);
    }
    const totalStock = inventories.reduce((s, i) => s + (Number(i.stock_quantity) || 0), 0);
    const totalCapacity = depots.reduce((s, d) => s + (Number(d.total_capacity) || 0), 0);
    const normalCount = depots.filter(d => d.status === '正常').length;
    const usageRate = totalCapacity ? Math.round(totalStock / totalCapacity * 100) : 0;

    // 便当盒：第 1 张主卡放大，其余三张小卡，大小错落有主次。
    bento.replaceChildren(
      metricCard({ label: '在库总量', value: fmtNum(totalStock), unit: '吨', note: `${inventories.length} 个库存组合`, kind: 'green', primary: true }),
      metricCard({ label: '粮库数量', value: depots.length, unit: '座', note: `${normalCount} 座运行中`, kind: 'gold' }),
      metricCard({ label: '粮食品种', value: materials.length, unit: '类', note: '已完成主数据建档', kind: 'blue' }),
      metricCard({ label: '库容占用', value: usageRate, unit: '%', note: `总库容 ${fmtNum(totalCapacity)} 吨`, kind: 'sand' }));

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
