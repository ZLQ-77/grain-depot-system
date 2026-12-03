import { h, field, table, pager, params, readForm, fail, documentActions } from '../master/common.js';
import { serverContract, supplemental, supports } from './capabilities.js';
import { choice, choices, depotLookup, displayTime, lookup, pendingPanel, writeForm, text, number, canWrite } from './ui.js';

const overviewPath = '/market/overview';
const assessmentLabels = {
  active: '已触发', below_threshold: '未达阈值', no_baseline: '缺少可比基准', stale_baseline: '基准过期',
  stale_quote: '报价过期', invalid_quote: '报价无效'
};
const auditLabels = { pending: '待审核', approved: '已审核', rejected: '已驳回' };
const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const hasNumber = value => value != null && value !== '' && Number.isFinite(Number(value));
const percent = (value, signed = false) => hasNumber(value) ? `${signed && Number(value) > 0 ? '+' : ''}${(Number(value) * 100).toFixed(2)}%` : '—';
const money = (value, unit) => hasNumber(value) ? `${numberFormat.format(value)} ${unit === '吨' ? '元/吨' : unit || ''}`.trim() : '—';
const dateOnly = value => !value || !Number.isFinite(Date.parse(value)) ? '—' : /^\d{4}-\d\d-\d\d$/.test(value) ? value
  : new Date(value).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
const badge = (label, tone = 'neutral') => h('span', { class: `market-badge market-${tone}`, text: label });
const formatChange = value => h('span', { class: `market-change market-${value > 0 ? 'up' : value < 0 ? 'down' : 'neutral'}`, text: percent(value, true) });

function quoteLink(quote) {
  try {
    const url = new URL(quote.source_url);
    if (['http:', 'https:'].includes(url.protocol)) return h('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer', text: '查看原文 ↗' });
  } catch {}
  return h('span', { text: '无可用原文链接' });
}

export function trendGeometry(history) {
  const points = history.map(row => ({ row, price: Number(row.price), time: Date.parse(row.quote_date) }))
    .filter(point => hasNumber(point.row.price) && point.price > 0 && Number.isFinite(point.time))
    .sort((left, right) => left.time - right.time);
  if (points.length < 2 || points[0].time === points.at(-1).time) return null;
  const prices = points.map(point => point.price);
  const low = Math.min(...prices), high = Math.max(...prices);
  const padding = Math.max((high - low) * 0.15, low === high ? low * 0.02 : 0, 0.01);
  const floor = Math.max(0, low - padding), ceiling = high + padding;
  const span = points.at(-1).time - points[0].time;
  return { floor, ceiling, points: points.map(point => ({ ...point,
    x: 70 + (point.time - points[0].time) / span * 546,
    y: 158 - (point.price - floor) / (ceiling - floor) * 134
  })) };
}

function svgNode(tag, attrs, textContent) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (textContent) node.textContent = textContent;
  return node;
}

function chart(history) {
  const geometry = trendGeometry(history);
  if (!geometry) return h('p', { class: 'market-empty', text: '同一口径至少需要两个不同日期的已审核报价，才能画出趋势。' });
  const { floor, ceiling, points } = geometry;
  const svg = svgNode('svg', { viewBox: '0 0 650 192', role: 'img', 'aria-label': '按日期绘制的同口径报价折线，原始数值见下方表格' });
  for (const index of [0, 1, 2, 3]) {
    const y = 158 - index * 134 / 3;
    svg.append(svgNode('line', { x1: 70, y1: y, x2: 616, y2: y, class: 'market-gridline' }),
      svgNode('text', { x: 62, y: y + 4, 'text-anchor': 'end' }, numberFormat.format(floor + (ceiling - floor) * index / 3)));
  }
  svg.append(svgNode('polyline', { points: points.map(point => `${point.x},${point.y}`).join(' '), class: 'market-line' }));
  for (const point of points) {
    const dot = svgNode('circle', { cx: point.x, cy: point.y, r: 4.5, class: 'market-dot' });
    dot.append(svgNode('title', {}, `${point.row.quote_date} · ${money(point.price, point.row.unit)}`));
    svg.append(dot);
  }
  svg.append(svgNode('text', { x: 70, y: 183 }, points[0].row.quote_date),
    svgNode('text', { x: 616, y: 183, 'text-anchor': 'end' }, points.at(-1).row.quote_date));
  return h('div', { class: 'market-chart' }, svg);
}

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  if (!ctx.can('report:read') || !supports(contract, 'get', overviewPath, { permission: 'report:read' }))
    return pendingPanel(root, '粮食价格与预警', '行情概览暂不可用。', '请确认已更新并启动后端，并使用有报表查询权限的账号。');
  const [depots, materials] = await Promise.all([depotLookup(ctx), lookup(ctx, '/materials', 'material_id', 'material_name')]);
  const writable = canWrite(ctx, 'master:write') && supports(contract, 'post', supplemental.prices) && supports(contract, 'put', `${supplemental.prices}/{id}/audit`);
  const materialNames = new Map(materials), depotNames = new Map(depots);
  const titleFor = quote => quote.material_name || materialNames.get(String(quote.material_id)) || quote.grain_type || '粮食报价';
  const scopeFor = quote => quote.depot_id == null ? (quote.region === '全国' ? '全国参考' : quote.region || '未关联粮库') : depotNames.get(String(quote.depot_id)) || quote.region || '关联粮库';
  const descriptionFor = quote => [quote.region, quote.grade, quote.price_type, quote.unit === '吨' ? '元/吨' : quote.unit, quote.source].filter(Boolean).join(' · ');
  const state = { tab: 'overview', filters: {}, page: 1, auditStatus: 'pending' };
  let generation = 0;
  const content = h('section', { class: 'market-content', 'aria-label': '行情内容' });
  const feedback = h('p', { class: 'market-note', role: 'status' });
  const updated = h('small', { class: 'market-updated' });
  const auditButton = documentActions({ ...ctx, notice: (message, kind) => { feedback.textContent = message; ctx.notice(message, kind); } });
  const tabs = [['overview', '行情概览'], ['trend', '价格趋势'], ['alerts', '价格预警'], ['quotes', '报价记录'], ...(writable ? [['audit', '录入与审核']] : [])];
  const buttons = tabs.map(([key, label]) => h('button', { type: 'button', text: label, 'aria-pressed': String(key === state.tab), onclick: () => {
    state.tab = key; state.page = 1; void load();
  } }));
  const filters = h('form', { class: 'filters market-filters', 'aria-label': '行情筛选', onsubmit: event => {
    event.preventDefault(); state.filters = readForm(filters); state.page = 1; void load();
  } }, field('粮库范围', 'depot_id', { tag: 'select', options: [['', '全部可见粮库'], ...depots] }),
  field('粮食品种', 'material_id', { tag: 'select', options: [['', '全部品种'], ...materials] }),
  h('button', { type: 'submit', text: '查询' }), h('button', { type: 'button', text: '重置', onclick: () => {
    filters.reset(); state.filters = {}; state.page = 1; void load();
  } }));

  const box = (columns, rows) => h('div', { class: 'table-wrap', tabindex: 0, role: 'region', 'aria-label': '报价数据表' }, table(columns, rows));
  const empty = message => h('p', { class: 'market-empty', text: message });
  const metric = (label, value, tone) => h('article', { class: 'market-metric' }, h('span', { text: label }),
    h('strong', { class: `market-${tone}`, text: value }));

  function overviewView(data) {
    return [h('div', { class: 'market-metrics' },
      metric('已审核报价序列', data.totals.total, 'neutral'), metric('已触发预警', data.totals.active, 'warn'),
      metric('涨跌未达阈值', data.totals.below_threshold, 'down'), metric('暂不能判定', data.totals.unassessed, 'neutral')),
    h('p', { class: 'market-note', text: `预警阈值 ${percent(data.threshold)}，高风险阈值 ${percent(data.threshold * 2)}。每组取最新已审核报价；无预警不等于价格正常。` }),
    !data.series.length ? empty('没有匹配的已审核报价。管理员可在「录入与审核」中添加可追溯的原文。') :
      h('div', { class: 'market-cards' }, data.series.map(({ latest, assessment }) => h('article', { class: 'market-card' },
        h('div', { class: 'market-card-head' }, h('strong', { text: titleFor(latest) }), badge(assessmentLabels[assessment.status], assessment.status === 'active' ? assessment.severity === 'high' ? 'danger' : 'warn' : 'neutral')),
        h('p', { class: 'market-note', text: descriptionFor(latest) }), h('div', { class: 'market-quote' }, h('strong', { text: money(latest.price, latest.unit) }), formatChange(latest.change_rate)),
        h('p', { class: 'market-note', text: `${dateOnly(latest.quote_date)} · ${assessment.reason}` }), quoteLink(latest))))];
  }

  function trendView(data) {
    if (!data.series.length) return [empty('当前范围没有可供查看的已审核报价。')];
    const output = h('div');
    const select = field('可比报价序列', 'series', { tag: 'select', options: data.series.map(({ latest }, index) => [String(index), `${titleFor(latest)} · ${descriptionFor(latest)}`]) });
    const control = select.querySelector('select');
    const draw = () => {
      const { history, latest } = data.series[Number(control.value)];
      output.replaceChildren(h('p', { class: 'market-note', text: `仅展示同品种、等级、单位、来源、价格类型和地区最近 12 个报价日期。每个日期显示一条，不拼接不同口径。单位：${latest.unit === '吨' ? '元/吨' : latest.unit || '未标明'}。` }),
        chart(history), box([['date', '报价日期'], ['price', '参考价'], ['change', '历史涨跌幅'], ['source', '出处']],
          history.map(row => ({ date: dateOnly(row.quote_date), price: money(row.price, row.unit), change: formatChange(row.change_rate), source: quoteLink(row) }))));
    };
    control.addEventListener('change', draw);
    draw();
    return [h('div', { class: 'market-series-filter' }, select), output];
  }

  function alertsView(data) {
    const sorted = data.series.filter(row => row.assessment.status === 'active').sort((left, right) =>
      Number(right.assessment.severity === 'high') - Number(left.assessment.severity === 'high') || Math.abs(right.latest.change_rate) - Math.abs(left.latest.change_rate));
    return [h('p', { class: 'market-note', text: `这里只显示粮价预警。按最新已审核报价动态判断，不是人工处理台账；当前阈值为 ${percent(data.threshold)}。` }),
      !sorted.length && empty(!data.totals.total ? '没有已审核报价，暂无法判定。' : data.totals.unassessed ? '当前没有触发预警；部分报价过期或缺少基准，请到行情概览查看原因。' : '当前可判断的报价均未达到预警阈值。'),
      sorted.length > 0 && box([['severity', '等级'], ['series', '报价口径'], ['now', '当前报价'], ['baseline', '比较基准'], ['change', '实际涨跌 / 阈值'], ['source', '出处']],
        sorted.map(({ latest, assessment }) => ({ severity: badge(assessment.severity === 'high' ? '高风险' : '中风险', assessment.severity === 'high' ? 'danger' : 'warn'),
          series: h('div', {}, h('strong', { text: titleFor(latest) }), h('small', { text: descriptionFor(latest) })),
          now: h('div', {}, h('strong', { text: money(latest.price, latest.unit) }), h('small', { text: dateOnly(latest.quote_date) })),
          baseline: h('div', {}, h('strong', { text: money(latest.baseline_price, latest.unit) }), h('small', { text: dateOnly(latest.baseline_time) })),
          change: h('div', {}, formatChange(latest.change_rate), h('small', { text: `触发阈值 ${percent(assessment.threshold)}` })), source: quoteLink(latest) })))].filter(Boolean);
  }

  let editor, auditSelect;
  if (writable) {
    editor = writeForm(ctx, {
      title: '提交报价审核',
      fields: [choice('material_id', '粮食品种', materials, true), text('grade', '原文等级', 30, true),
        choice('price_type', '价格类型', choices(['现货', '期货', '收购价', '批发价', '零售价']), true),
        number('price', '报价金额', 0.01, 9999999999.99, true, .01), text('unit', '计价单位', 20, true),
        { name: 'quote_date', label: '报价日期', attrs: { type: 'date', required: true } }, text('region', '报价地区', 80, true),
        choice('depot_id', '关联粮库', depots, false, '不关联'), text('source', '来源名称', 80, true),
        { name: 'source_url', label: '原文链接', attrs: { type: 'url', maxlength: 500, required: true } }, text('remark', '备注', 200)],
      defaults: { unit: '吨' },
      validate: body => {
        if (!/^https?:\/\//i.test(body.source_url)) throw new Error('请填写以 https:// 或 http:// 开头的原文链接。');
        if (body.region === '全国' && body.depot_id) throw new Error('全国报价不能关联某个粮库，请将关联粮库设为不关联。');
      },
      submit: body => ctx.api(supplemental.prices, { method: 'POST', body }),
      onSuccess: async (_, body) => {
        const { price, quote_date, source_url, remark, ...scope } = body;
        editor.fill(scope);
        state.auditStatus = 'pending'; auditSelect.value = 'pending';
        state.page = 1;
        ctx.notice('已保存为待审核报价。相同口径已保留，下一条请填写新的报价日期、金额和原文链接。', 'success');
        if (state.tab === 'audit') await load();
      }
    });
    editor.form.elements.quote_date.max = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function recordsView(result, audit) {
    const actions = latest => h('div', { class: 'row-actions' }, ['approve', 'reject'].map(action => {
      const label = action === 'approve' ? '审核通过' : '驳回';
      return auditButton(latest.price_id, 'review', label, async () => {
        if (!confirm(`${label}：${titleFor(latest)} · ${latest.quote_date} · ${money(latest.price, latest.unit)}？审核后不可反向修改。`)) return;
        await ctx.api(`${supplemental.prices}/${encodeURIComponent(latest.price_id)}/audit`, { method: 'PUT', body: { action } });
        ctx.notice(action === 'approve' ? '报价已通过，系统已重算同口径历史涨跌幅。' : '报价已驳回，不会参与预警。', 'success');
        if (state.tab === 'audit') await load();
      });
    }));
    return [!result.items.length ? empty(audit ? '没有匹配的审核记录。' : '没有匹配的已审核报价。') : box([
      ['series', '品种与口径'], ['date', '报价日期'], ['price', '参考价'], ['benchmark', '比较基准'], ['change', '历史涨跌幅'], ['proof', '出处'], ['state', '状态'],
      ...(audit && state.auditStatus === 'pending' ? [['actions', '审核操作']] : [])
    ], result.items.map(row => ({ series: h('div', {}, h('strong', { text: titleFor(row) }), h('small', { text: `${scopeFor(row)} · ${descriptionFor(row)}` })),
      date: dateOnly(row.quote_date), price: money(row.price, row.unit), benchmark: hasNumber(row.baseline_price) ? h('div', {},
        h('strong', { text: money(row.baseline_price, row.unit) }), h('small', { text: dateOnly(row.baseline_time) })) : '暂无基准',
      change: formatChange(row.change_rate), proof: quoteLink(row), state: badge(audit ? auditLabels[row.audit_status] || '未知'
        : ({ fresh: '有效期内', stale: '已过期', unknown: '时效未知' })[row.freshness] || '时效未知', row.freshness === 'stale' && !audit ? 'warn' : 'neutral'),
      actions: audit && row.audit_status === 'pending' ? actions(row) : undefined }))),
    pager(result, page => { state.page = page; void load(); })];
  }

  const recordBox = h('div');
  const auditControl = writable && field('审核状态', 'audit_status', { tag: 'select', options: Object.entries(auditLabels) });
  if (auditControl) {
    auditSelect = auditControl.querySelector('select');
    auditSelect.addEventListener('change', () => { state.auditStatus = auditSelect.value; state.page = 1; void load(); });
  }

  async function load() {
    const ticket = ++generation, tab = state.tab;
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(tab === tabs[index][0])));
    filters.hidden = tab === 'audit';
    feedback.textContent = '正在加载…';
    updated.textContent = '';
    if (tab === 'audit') {
      content.replaceChildren(editor.node, h('p', { class: 'market-note', text: '只录有公开原文的报价。吨价统一按元/吨录入；核对等级、地区和价格类型，不用大米或面粉代替原粮。待审核队列按报价日期由早到晚。' }), auditControl, recordBox);
      recordBox.replaceChildren();
    } else content.replaceChildren();
    try {
      if (tab === 'quotes' || tab === 'audit') {
        const query = params({ ...(tab === 'quotes' ? state.filters : {}), page: state.page, page_size: 12, audit_status: tab === 'audit' ? state.auditStatus : 'approved' });
        const result = await ctx.api(`${supplemental.prices}?${query}`);
        if (ticket !== generation) return;
        if (state.page > 1 && !result.items.length) { state.page--; return load(); }
        (tab === 'audit' ? recordBox : content).replaceChildren(...recordsView(result, tab === 'audit'));
      } else {
        const overview = await ctx.api(`${overviewPath}?${params(state.filters)}`);
        if (ticket !== generation) return;
        updated.textContent = `判定时间：${displayTime(overview.as_of)}`;
        content.replaceChildren(...({ overview: overviewView, trend: trendView, alerts: alertsView })[tab](overview));
      }
      feedback.textContent = '';
    } catch (error) {
      if (ticket !== generation) return;
      feedback.textContent = '加载失败，没有把错误当作“无预警”。请点击刷新重试。';
      fail(ctx, error);
    }
  }

  root.classList.add('market-workspace');
  root.replaceChildren(h('header', { class: 'market-hero' }, h('div', {}, h('span', { class: 'market-eyebrow', text: 'GRAIN MARKET · PRICE WATCH' }),
    h('h2', { text: '粮食价格与预警' }), h('p', { text: '公开市场参考价 · 同口径比较 · 预警依据可追溯' })),
  h('div', { class: 'market-tools' }, updated, h('button', { type: 'button', text: '刷新', onclick: () => void load() }))),
  h('div', { class: 'market-tabs', role: 'group', 'aria-label': '粮价栏目' }, buttons),
  ctx.mode === 'demo' ? h('p', { class: 'market-demo', text: '只读演示 · 样例并非真实市场行情，不用于业务判断。' }) : h('p', { class: 'market-note', text: '按关联粮库筛选时，未关联粮库的公开参考报价仍可见。' }), filters, feedback, content);
  await load();
}
