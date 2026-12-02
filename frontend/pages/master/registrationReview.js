import {h,fail} from './common.js';
export function registrationReview(user,depots,ctx,reload){
 const request=user.registration;if(!request||request.review_status!=='pending'||user.status!=='待审核')return null;
 const role=h('select',{'aria-label':'审核 '+user.username+' 岗位'},...['粮库管理员','调度员'].map(value=>h('option',{value,text:value})));role.value=request.requested_role;
 const depot=h('select',{'aria-label':'审核 '+user.username+' 所属粮库'},h('option',{value:'',text:'请选择所属粮库'}),...depots.map(([value,text])=>h('option',{value,text})));depot.value=request.requested_depot_id||'';
 const dispatch=h('input',{type:'checkbox','aria-label':'开通 '+user.username+' 调拨办理权限'});
 const depotLabel=h('label',{},'实际所属粮库',depot),dispatchLabel=h('label',{},dispatch,'开通调拨创建与发运权限');
 const sync=()=>{const warehouse=role.value==='粮库管理员';depotLabel.hidden=!warehouse;depot.disabled=!warehouse;dispatchLabel.hidden=warehouse;dispatch.disabled=warehouse;if(warehouse)dispatch.checked=false;};role.addEventListener('change',sync);sync();
 const note=h('textarea',{maxlength:200,rows:2,'aria-label':'审核 '+user.username+' 意见',placeholder:'审核意见；驳回时必须填写原因'});
 const approve=h('button',{type:'button',text:'批准并分配岗位',disabled:ctx.mode==='demo'}),reject=h('button',{type:'button',text:'驳回申请',disabled:ctx.mode==='demo'});
 const submit=async action=>{if(action==='approve'&&role.value==='粮库管理员'&&!depot.value){ctx.notice('请选择所属粮库','error');return;}if(action==='reject'&&!note.value.trim()){ctx.notice('请填写驳回原因','error');return;}if(!confirm('确认'+(action==='approve'?'批准':'驳回')+'「'+user.username+'」的岗位申请？'))return;
  approve.disabled=reject.disabled=true;
  try{const body={action,review_note:note.value.trim()};if(action==='approve'){body.role=role.value;if(role.value==='粮库管理员')body.depot_id=depot.value;else body.dispatch_enabled=dispatch.checked;}
   await ctx.api('/users/'+encodeURIComponent(user.user_id)+'/review',{method:'POST',body});ctx.notice(action==='approve'?'审核通过，岗位与权限已分配':'申请已驳回');await reload();
  }catch(error){fail(ctx,error);}finally{approve.disabled=reject.disabled=ctx.mode==='demo';}
 };
 approve.onclick=()=>submit('approve');reject.onclick=()=>submit('reject');
 return h('details',{class:'registration-review'},h('summary',{},'审核岗位申请'),h('p',{},'申请：'+request.requested_role+(request.requested_depot_name?' / '+request.requested_depot_name:'')),request.request_note?h('p',{},'说明：'+request.request_note):null,h('label',{},'实际批准岗位',role),depotLabel,dispatchLabel,note,h('div',{class:'row-actions'},approve,reject));
}
