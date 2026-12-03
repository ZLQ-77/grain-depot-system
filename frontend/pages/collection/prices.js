import {h,fail} from '../master/common.js';
import { responseFields, serverContract, supplemental, supports } from './capabilities.js';
import { choice, dataSections, depotLookup, displayTime, listView, lookup, pendingPanel,writeForm,text,number,canWrite } from './ui.js';

export async function render(root, ctx) {
  const contract = await serverContract(ctx);
  const show = async (panel, risk) => {
    const title = risk ? '统一风险与价格预警' : '粮食价格记录';
    const path = risk ? supplemental.risks : supplemental.prices;
    const permission = risk ? 'alarm:read' : 'report:read';
    const query = ['page', 'page_size', 'depot_id', ...(risk ? [] : ['material_id'])];
    if (!supports(contract, 'get', path, { query, permission })) {
      return pendingPanel(panel, title, '待联调：当前服务尚未实现此接口。', '不会用演示数字代替真实报价或风险。');
    }
    const fields = risk ? ['risk_id', 'kind', 'depot_id', 'warehouse_id', 'severity', 'status', 'triggered_at', 'updated_at', 'source', 'message', 'advice']
      : ['depot_id', 'material_id', 'price', 'unit', 'source', 'observed_at', 'status', 'benchmark'];
    if (!responseFields(contract, path, fields, { list: true })) {
      return pendingPanel(panel, title, '待联调：接口尚未声明页面所需的字段。', '请与后端确认最终响应后再启用。');
    }
    const depots = await depotLookup(ctx);
    const materials = risk ? [] : await lookup(ctx, '/materials', 'material_id', 'material_name');
    const depotNames = new Map(depots);
    const materialNames = new Map(materials);
    const writable=!risk&&canWrite(ctx,'master:write');
    const list = listView(panel, ctx, {
      path,
      describeResult: result => result.total === 0 ? (risk ? '暂无匹配的预警，不代表当前价格正常。' : '当前筛选条件下没有报价，无法判断价格走势。') : '',
      description: risk ? '风险由后端判定。无预警不代表价格正常：请先核对报价时效和可比较的基准。' : '公开市场参考价，不等于采购或销售成交价；无记录、无基准或报价过期时，不能判断当前价格是否正常。',
      filters: [choice('depot_id', '粮库', depots), ...(risk ? [] : [choice('material_id', '品种', materials),...(writable?[choice('audit_status','审核状态',[['approved','已审核'],['pending','待审核'],['rejected','已驳回']])]:[])])],
      columns: risk ? [['depot', '粮库'], ['kind', '类别'], ['severity', '等级'], ['status', '状态'], ['message', '摘要'], ['advice', '建议'],
        ['source', '来源'], ['triggered', '触发时间'], ['updated', '更新时间']]
        : [['depot', '粮库'], ['region', '报价地区'], ['material', '品种'], ['grade', '等级'], ['price_type', '报价类型'], ['price', '价格'], ['unit', '单位'], ['benchmark', '比较基准'], ['change_display', '历史涨跌幅'], ['source', '来源'], ['observed', '报价日期'], ['freshness_label', '报价时效'], ['status', '审核状态'],...(writable?[['actions','操作']]:[])],
      row: record => ({ ...record,status:({pending:'待审核',approved:'已审核',rejected:'已驳回'})[record.audit_status]||record.status,
        actions:writable&&record.audit_status==='pending'?h('div',{},...['approve','reject'].map(action=>h('button',{type:'button',text:action==='approve'?'审核通过':'驳回',onclick:async event=>{const button=event.currentTarget;if(!confirm('确认审核这条报价？'))return;button.disabled=true;try{await ctx.api('/market/prices/'+encodeURIComponent(record.price_id)+'/audit',{method:'PUT',body:{action}});await list.load();}catch(error){fail(ctx,error);}finally{button.disabled=false;}}}))):null,depot: depotNames.get(String(record.depot_id)) ?? record.depot_id,
        material: materialNames.get(String(record.material_id)) ?? record.material_id, observed: record.quote_date || displayTime(record.observed_at),
        freshness_label: ({fresh:'有效期内',stale:'报价已过期',unknown:'报价日期未知'})[record.freshness] ?? '无法判断',
        updated: displayTime(record.updated_at), triggered: displayTime(record.triggered_at) })
    });
    if(writable){const entry=writeForm(ctx,{title:'录入公开市场参考价',fields:[choice('material_id','粮食品种',materials,true),choice('depot_id','关联粮库（全国参考价不关联）',depots),text('grade','等级',30,true),choice('price_type','价格类型',['现货','期货','收购价','批发价','零售价'].map(x=>[x,x]),true),number('price','报价',0.01,9999999999.99,true,.01),text('unit','计价单位',20,true),{name:'quote_date',label:'报价日期',attrs:{type:'date',required:true}},text('region','报价地区（全国参考价填全国）',80,true),text('source','来源名称',80,true),{name:'source_url',label:'原文链接',attrs:{type:'url',maxlength:500,required:true}},text('remark','备注',200)],submit:body=>ctx.api('/market/prices',{method:'POST',body}),onSuccess:async()=>{ctx.notice('已保存为待审核报价，请切换审核状态查看。','success');await list.load();}});list.editor.append(entry.node);}
    await list.load();
  };
  const sections = [];
  if (ctx.can('report:read')) sections.push({ label: '价格记录', render: panel => show(panel, false) });
  if (ctx.can('alarm:read')) sections.push({ label: '统一风险与价格预警', render: panel => show(panel, true) });
  if (!sections.length) return pendingPanel(root, '粮食价格与预警', '当前账号没有查询权限。', '请联系系统管理员。');
  await dataSections(root, ctx, sections);
}
