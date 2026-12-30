/*
 * 四个页签共用React紧凑列表：日期分组、详情展开、行内编辑。
 * 数据和保存动作由app.js提供，列表不另建存储，不改变云端清单格式。
 * 票券与跨城费用共用日期列表，各自保留编辑入口，订单金额只参与原费用汇总一次。
 * 使用本地生产运行文件，浏览器直接加载，无需构建或外部CDN。
 */
import React, {createContext, useContext, useEffect, useState} from './vendor/react/react.mjs';
import {createRoot} from './vendor/react/react-dom-client.mjs';
import {flushSync} from './vendor/react/react-dom.mjs';

const h=React.createElement;
const Context=createContext(null);
const roots=new Map();
const goodStates=['已出票','已预订','已确定','已完成'];
const basisLabels={verified:'资料支持',suggestion:'通用建议',video:'视频线索',user:'自行填写'};
const titleOf=row=>row.title || row.name || row.item || row.route || row.city || row.date || '该条目';
const textLink=(url,label='打开参考链接')=>/^https?:\/\//i.test(url || '')?h('a',{href:url,target:'_blank',rel:'noopener noreferrer'},label):null;
const badge=(text,tone='')=>text?h('span',{className:'list-badge '+(tone || (goodStates.includes(text)?'good':''))},text):null;
const currencyValue=(currency,value)=>value!==''&&value!=null?(currency || '')+' '+Number(value).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'';

function Chevron({open}) {
  return h('svg',{viewBox:'0 0 20 20',width:18,height:18,'aria-hidden':true,className:'list-chevron'+(open?' is-open':'')},
    h('path',{d:'m7 4 6 6-6 6',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round'}));
}
function Action({action,collection,id,label,children,disabled=false,extra={}}) {
  const view=useContext(Context);
  return h('button',{type:'button',className:'small-btn list-action'+(action==='delete'?' delete-btn':''),
    ['data-'+action]:collection,'data-id':id,'aria-label':label,disabled:view.publishing||disabled,...extra},children);
}
function NewButton({collection,group,label}) {
  return h(Action,{action:'create',collection,label,extra:{'data-group':group || ''}},h('span',{'aria-hidden':true},'+'),label);
}
function Empty({label='暂无条目，点击新增开始填写。'}) {
  return h('div',{className:'list-empty'},h('span',{className:'list-empty-mark','aria-hidden':true},'+'),h('p',null,label));
}

// 日期只用于展示分组，保留原记录中的日期和待定范围，不补造行程。
function dateGroup(row,collection) {
  const value=collection==='tickets'?(row.departure || row.window):collection==='hotels'?(row.checkIn || row.nights):
    collection==='specialItems'?(row.deadline || row.phase):(row.date || row.window || '');
  const match=String(value).match(/(?:(20\d{2})[-/年])?(\d{1,2})[-/月](\d{1,2})/);
  if(match) {
    const year=match[1] || '2027',month=match[2].padStart(2,'0'),day=match[3].padStart(2,'0');
    const date=new Date(year+'-'+month+'-'+day+'T12:00:00Z');
    return {key:year+'-'+month+'-'+day,label:Number(month)+'月'+Number(day)+'日',weekday:Number.isNaN(date.getTime())?'':date.toLocaleDateString('zh-CN',{weekday:'long',timeZone:'UTC'})};
  }
  return {key:'z-'+(value || '日期待定'),label:value || '日期待定',weekday:''};
}
function grouped(entries) {
  const result=new Map();
  for(const entry of entries) {
    const date=dateGroup(entry.row,entry.collection);
    if(!result.has(date.key))result.set(date.key,{...date,items:[]});
    result.get(date.key).items.push(entry);
  }
  return [...result.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
function draftFor(view,collection,id) {
  return view.drafts.find(draft=>draft.key===collection&&draft.id===id);
}
function FieldInput({field,draft}) {
  const view=useContext(Context);
  const value=draft.values[field.key] ?? '';
  const common={'data-field':field.key,'aria-label':field.label,placeholder:field.label,
    required:field.required,value,disabled:view.publishing,onChange:event=>view.onDraftChange(draft.token,field.key,event.target.value)};
  if(field.type==='textarea')return h('textarea',{...common,rows:3});
  if(['select','group','routeDate'].includes(field.type)) {
    let options=field.type==='group'?view.data.packingGroups.map(row=>[row.id,row.title]):
      field.type==='routeDate'?view.data.days.map(day=>[view.routeDate(day.date),day.date+' · '+day.city]):field.options.map(option=>[option,option]);
    if(value&&!options.some(([id])=>id===value))options=[...options,[value,value]];
    return h('select',common,h('option',{value:''},field.type==='routeDate'?'请选择日期':'请选择'),
      ...options.map(([id,label])=>h('option',{key:id,value:id},label)));
  }
  // 金额与整数保留输入原文，校验交给数据层，避免浏览器清空未完成的数字输入。
  return h('input',{...common,type:field.type==='time'?'time':field.type==='url'?'url':'text',
    inputMode:field.type==='money'?'decimal':field.type==='integer'?'numeric':undefined});
}
function InlineEditor({draft}) {
  const view=useContext(Context);
  let fields=view.schemas[draft.key].fields;
  if(draft.key==='activities')fields=fields.filter(field=>!['time','updatedBy','updatedAt'].includes(field.key)&&
    (field.key!=='city'||!view.routeCities.includes(draft.values.city)));
  return h('div',{className:'inline-editor','data-inline-token':draft.token,role:'group','aria-label':view.schemas[draft.key].label+'编辑'},
    h('div',{className:'inline-editor-heading'},badge(draft.id?'编辑中':'新增中','editing'),h('strong',null,view.schemas[draft.key].label),
      draft.key==='activities'?h('span',{className:'muted'},draft.values.city):null),
    h('div',{className:'inline-editor-grid'},...fields.map(field=>h('label',{key:field.key,className:'list-editor-field'+(field.type==='textarea'?' wide':'')},
      h('span',null,field.label,field.required?h('i',{'aria-hidden':true},' *'):null),h(FieldInput,{field,draft})))),
    draft.key==='activities'?h('p',{className:'list-editor-hint','data-duration':true},view.routeDuration(draft.values) || '时间按当地时间填写；顺序留空时接在当天已有安排后。'):null,
    h('p',{className:'inline-error',role:'alert'},draft.error || ''),
    h('div',{className:'inline-editor-actions'},
      h(Action,{action:'inline-save',collection:draft.token,label:'保存'},'保存'),
      h(Action,{action:'inline-cancel',collection:draft.token,label:'取消'},'取消'),
      h('small',null,'保存到本机后，可点击顶部“保存并发布”同步。')));
}

function recordSummary(row,collection) {
  const amount=currencyValue(row.currency,row.actual);
  switch(collection) {
    case 'days':return {title:row.city,preview:row.plan,meta:row.stay?'住宿 · '+row.stay:'',chips:[]};
    case 'tickets':return {title:row.route,preview:[row.from,row.to].filter(Boolean).join(' → '),
      meta:[row.departure || row.window,row.arrival].filter(Boolean).join(' → '),chips:['票券',row.status,row.mode,row.number]};
    case 'hotels':return {title:row.name || row.city+'住宿',preview:[row.city,row.nights,row.roomType].filter(Boolean).join(' · '),
      meta:amount?'实际 '+amount:'费用待补充',chips:[row.status,row.plannedNights]};
    case 'transportCosts':return {title:row.item,preview:row.note,meta:[row.window,amount?'实际 '+amount:row.budget!==''?'预算 '+currencyValue(row.currency,row.budget):'金额待补充'].filter(Boolean).join(' · '),
      chips:['费用',row.status,row.paid!==''?'已付 '+currencyValue(row.currency,row.paid):'']};
    case 'groundCosts':return {title:row.item,preview:row.note,meta:[row.window,amount?'实际 '+amount:row.budget!==''?'预算 '+currencyValue(row.currency,row.budget):'金额待补充'].filter(Boolean).join(' · '),
      chips:[row.status,row.paid!==''?'已付 '+currencyValue(row.currency,row.paid):'']};
    case 'packingItems':return {title:row.name,preview:row.note,meta:[row.quantity,row.model].filter(Boolean).join(' · '),chips:[row.tag]};
    case 'activities':return {title:row.name,preview:row.details || row.route,
      meta:[row.startTime||row.time,row.endTime].filter(Boolean).join(' → '),chips:[row.kind,row.planStatus,row.estimatedCost]};
    default:return {title:row.name,preview:row.note,meta:row.deadline,chips:[row.phase,row.status]};
  }
}
function RecordDetails({row,collection}) {
  const view=useContext(Context);
  const excluded=collection==='packingItems'?['groupId','name']:collection==='activities'?['name','city','updatedAt','updatedBy']:['name','item','route','city'];
  const fields=view.schemas[collection].fields.filter(field=>!excluded.includes(field.key)&&row[field.key]!=='');
  return h('div',{className:'record-detail'},
    fields.length?h('dl',{className:'record-detail-grid'},...fields.map(field=>h('div',{key:field.key,className:field.type==='textarea'?'detail-wide':''},
      h('dt',null,field.label),h('dd',null,field.key==='link'?textLink(row[field.key]):row[field.key])))):
      h('p',{className:'muted'},'详细信息尚未补充，可直接编辑。'),
    collection==='packingItems'?h('div',{className:'record-sources'},badge(basisLabels[row.basis] || '自行填写'),
      ...(row.sources || []).map(id=>view.trip.packing.sources.find(source=>source.id===id)).filter(Boolean)
        .map(source=>h('span',{key:source.id},textLink(source.url,source.title)))):null,
    collection==='activities'&&row.updatedBy?h('p',{className:'record-audit'},'最近发布：'+row.updatedBy+
      (Number.isNaN(Date.parse(row.updatedAt))?'':' · '+new Date(row.updatedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间）')):null);
}
function Record({row,collection,orderList=[]}) {
  const view=useContext(Context);
  const [open,setOpen]=useState(false);
  const summary=recordSummary(row,collection);
  if(collection==='activities')summary.meta=[summary.meta,view.routeDuration(row)].filter(Boolean).join(' · ');
  const checked=collection==='packingItems'&&view.checked[row.id]===true;
  const sameDay=orderList.filter(item=>item.date===row.date),position=sameDay.findIndex(item=>item.id===row.id);
  return h('article',{className:'record'+(open?' is-expanded':'')+(checked?' is-checked':''),'data-record-id':row.id,'data-collection':collection},
    h('div',{className:'record-main'},
      collection==='packingItems'?h('input',{type:'checkbox',className:'record-check','data-packing-item':row.id,'aria-label':row.name,
        checked,disabled:view.publishing,onChange:event=>view.onCheck(row.id,event.target.checked)}):null,
      h('button',{type:'button',className:'record-toggle','aria-expanded':open,'aria-label':(open?'收起':'展开')+'详情 '+titleOf(row),onClick:()=>setOpen(!open)},
        h('span',{className:'record-leading'},h(Chevron,{open})),
        h('span',{className:'record-copy'},
          h('span',{className:'record-title-line'},h('strong',null,summary.title),...summary.chips.filter(Boolean).map((value,index)=>h(React.Fragment,{key:index},badge(value)))),
          summary.meta?h('span',{className:'record-meta'},summary.meta):null,
          summary.preview?h('span',{className:'record-preview'},summary.preview):null)),
      h('div',{className:'record-actions'},
        h(Action,{action:'edit',collection,id:row.id,label:'编辑 '+titleOf(row)},'编辑'),
        h(Action,{action:'delete',collection,id:row.id,label:'删除 '+titleOf(row)},'删除'))),
    open?h(RecordDetails,{row,collection}):null,
    open&&collection==='activities'?h('div',{className:'record-order'},
      h('span',null,'当天顺序 '+(row.order || position+1)),
      h(Action,{action:'activity-move',collection:'-1',id:row.id,label:'上移 '+row.name,disabled:position<=0},'上移'),
      h(Action,{action:'activity-move',collection:'1',id:row.id,label:'下移 '+row.name,disabled:position===sameDay.length-1},'下移')):null);
}
function DailyList({collection,collections=[collection],items,city}) {
  const view=useContext(Context);
  const list=items || view.data[collection];
  const added=view.drafts.filter(draft=>collections.includes(draft.key)&&!draft.id&&(draft.key!=='activities'||draft.displayGroup===city));
  const groups=grouped(collections.flatMap(key=>(items || view.data[key]).map(row=>({row,collection:key}))));
  return h('div',{className:'react-list','data-list-collection':collection},
    ...added.map(draft=>h(InlineEditor,{key:draft.token,draft})),
    ...groups.map(group=>h('section',{className:'list-day',key:group.key,'aria-label':group.label},
      h('div',{className:'list-day-heading'},h('span',{className:'list-day-dot','aria-hidden':true}),
        h('h4',null,group.label),h('span',null,group.weekday),h('small',null,group.items.length+'项')),
      ...group.items.map(({row,collection})=>{
        const draft=draftFor(view,collection,row.id);
        return draft?h(InlineEditor,{key:draft.token,draft}):h(Record,{key:collection+'-'+row.id,row,collection,orderList:list});
      }))),
    !groups.length&&!added.length?h(Empty):null);
}
function CategoryNav() {
  const view=useContext(Context);
  return h(React.Fragment,null,...view.data.packingGroups.map(group=>h('button',{key:group.id,type:'button','data-packing-scroll':group.id},group.title)));
}
function PackingGroups() {
  const view=useContext(Context);
  return h(React.Fragment,null,...view.data.packingGroups.map(group=>{
    const items=view.data.packingItems.filter(row=>row.groupId===group.id);
    const draft=draftFor(view,'packingGroups',group.id);
    const added=view.drafts.filter(draft=>draft.key==='packingItems'&&!draft.id&&draft.displayGroup===group.id);
    const count=items.filter(row=>view.checked[row.id]===true).length;
    return h('section',{key:group.id,className:'list-category',id:'packing-'+group.id},
      h('div',{className:'list-category-heading'},h('div',null,h('h3',null,group.title),h('span',{className:'list-category-count'},count+' / '+items.length+' 已准备')),
        h('div',{className:'record-actions'},h(NewButton,{collection:'packingItems',group:group.id,label:'新增物品'}),
          h(Action,{action:'edit',collection:'packingGroups',id:group.id,label:'编辑 '+group.title},'编辑分类'),
          h(Action,{action:'delete',collection:'packingGroups',id:group.id,label:'删除 '+group.title},'删除分类'))),
      draft?h(InlineEditor,{draft}):group.description?h('p',{className:'list-category-description'},group.description):null,
      h('div',{className:'react-list'},...added.map(draft=>h(InlineEditor,{key:draft.token,draft})),...items.map(row=>{
        const draft=draftFor(view,'packingItems',row.id);
        return draft?h(InlineEditor,{key:draft.token,draft}):h(Record,{key:row.id,row,collection:'packingItems'});
      }),!items.length&&!added.length?h(Empty,{label:'这个分类还没有物品。'}):null));
  }),...view.drafts.filter(draft=>draft.key==='packingGroups'&&!draft.id).map(draft=>h('section',{key:draft.token,className:'list-category'},h(InlineEditor,{draft}))),
  !view.data.packingGroups.length&&!view.drafts.some(draft=>draft.key==='packingGroups')?h(Empty,{label:'先新建分类，再添加需要携带的物品。'}):null);
}
function RouteAnchors({city}) {
  const view=useContext(Context);
  const tickets=view.data.tickets.filter(row=>row.status==='已出票'&&row.route.includes(city));
  const hotels=view.data.hotels.filter(row=>row.status==='已预订'&&row.city.includes(city));
  return h('details',{className:'list-anchors'},h('summary',null,'已确定的交通与住宿',h('span',null,tickets.length+hotels.length+'项')),
    h('ul',null,...tickets.map(row=>h('li',{key:row.id},h('strong',null,row.number+' · '+row.route),
      h('p',null,row.departure+' → '+row.arrival),h('small',null,row.from+' → '+row.to))),
    ...hotels.map(row=>h('li',{key:row.id},h('strong',null,row.name),h('p',null,row.checkIn+' → '+row.checkOut)))),
    !tickets.length&&!hotels.length?h('p',{className:'muted'},'尚无已出票交通或已订住宿，详见第一个页签。'):null);
}
function conflictMessages(list,minutes) {
  const active=list.filter(row=>row.planStatus!=='备选'&&row.date&&row.startTime&&row.endTime);
  const messages=[];
  active.forEach((a,index)=>active.slice(index+1).forEach(b=>{
    if(a.date===b.date&&minutes(a.startTime)<minutes(b.endTime)&&minutes(b.startTime)<minutes(a.endTime))
      messages.push(a.date+'：“'+a.name+'”与“'+b.name+'”时间重叠');
  }));
  return messages;
}
const CITY_MAPS={
  '莫斯科':{src:'maps/moscow-route.png?v=20261230',title:'莫斯科静态路线图',caption:'谢列梅捷沃机场 · 酒店 · 红场 · 武装力量大教堂 · 莫斯科东站'},
  '圣彼得堡':{src:'maps/spb-route.png?v=20261230',title:'圣彼得堡静态路线图',caption:'市中心步行圈 · 巡洋舰 · 冬宫 · 两家酒店 · 普尔科夫机场 · 周边方向'},
  '摩尔曼斯克':{src:'maps/murmansk-route.png?v=20261230',title:'摩尔曼斯克静态路线图',caption:'机场 · Fanoteli · 靶场 · Nord Star滑雪场 · 捷里别尔卡'}
};
function CityRouteMap({city}) {
  const map=CITY_MAPS[city];
  const [zoomed,setZoomed]=useState(false);
  useEffect(()=>{
    if(!zoomed)return;
    const onKey=event=>{if(event.key==='Escape')setZoomed(false);};
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[zoomed]);
  if(!map)return null;
  return h('figure',{className:'route-map-card'},
    h('div',{className:'route-map-head'},
      h('div',null,h('strong',null,map.title),h('span',{className:'route-map-caption'},map.caption)),
      h('div',{className:'route-map-actions'},
        h('button',{type:'button',className:'small-btn list-action',onClick:()=>setZoomed(true)},'放大查看'),
        h('a',{href:map.src,target:'_blank',rel:'noopener noreferrer',className:'small-btn list-action'},'新窗口原图'))),
    h('button',{type:'button',className:'route-map-trigger',onClick:()=>setZoomed(true),'aria-label':'放大查看'+map.title},
      h('img',{src:map.src,alt:map.title+'：'+map.caption,loading:'lazy'})),
    zoomed?h('div',{className:'route-map-lightbox',role:'dialog','aria-modal':true,'aria-label':map.title,onClick:event=>{if(event.target===event.currentTarget)setZoomed(false);}},
      h('div',{className:'route-map-lightbox-box'},
        h('div',{className:'route-map-lightbox-bar'},
          h('strong',null,map.title),
          h('div',{className:'route-map-actions'},
            h('a',{href:map.src,target:'_blank',rel:'noopener noreferrer',className:'small-btn list-action'},'新窗口打开原图'),
            h('button',{type:'button',className:'small-btn list-action',onClick:()=>setZoomed(false)},'关闭'))),
        h('div',{className:'route-map-lightbox-body'},
          h('img',{src:map.src,alt:map.title+'：'+map.caption})))):null);
}
function Routes() {
  const view=useContext(Context);
  const unknown=view.data.activities.filter(row=>!view.routeCities.includes(row.city));
  return h(React.Fragment,null,unknown.length?h('section',{className:'list-category route-legacy'},
    h('h3',null,'待归类旧条目'),h('p',{className:'muted'},'原内容已保留，编辑后可归入下面三个城市。'),
    h(DailyList,{collection:'activities',items:unknown,city:''})):null,
    ...view.routeCities.map((city,index)=>{
      const items=view.sortedActivities(view.data.activities.filter(row=>row.city===city));
      const warnings=conflictMessages(items,view.routeMinutes);
      return h('section',{className:'list-category route-city',id:'route-city-'+index,key:city},
        h('div',{className:'list-category-heading'},h('div',null,h('h3',null,city),h('span',{className:'list-category-count'},items.length+'项安排')),
          h(NewButton,{collection:'activities',group:city,label:'新增'+city+'安排'})),
        h(RouteAnchors,{city}),h(CityRouteMap,{city}),warnings.length?h('div',{className:'list-warning',role:'status'},...warnings.slice(0,3).map(message=>h('p',{key:message},message))):null,
        h(DailyList,{collection:'activities',items,city}));
    }));
}
function ExpenseSummary() {
  const view=useContext(Context);
  const categories=[['transportCosts','机票与跨城交通'],['groundCosts','接驳与市内路费'],['hotels','住宿']];
  return h(React.Fragment,null,...[['CNY','人民币'],['RUB','俄罗斯卢布']].map(([currency,label])=>{
    const all=categories.flatMap(([key])=>view.data[key]).filter(row=>row.currency===currency);
    return h('article',{className:'money-summary',key:currency,'data-currency':currency},h('div',{className:'money-summary-heading'},h('h3',null,label),badge(currency)),
      h('div',{className:'money-summary-total'},...['budget','actual','paid'].map((key,index)=>h('div',{key},
        h('span',null,['已填预算','已填实际','已付金额'][index]),h('strong',null,view.subtotal(all,key)||'—')))),
      h('div',{className:'money-summary-categories'},...categories.map(([key,name])=>h('div',{key},
        h('span',null,name),h('span',null,view.subtotal(view.data[key].filter(row=>row.currency===currency),'actual')||'未填')))));
  }));
}
function ReferenceVideos() {
  const view=useContext(Context);
  return h('div',{className:'reference-list'},...view.trip.packing.videos.map(video=>h('article',{key:video.url},
    textLink(video.url,video.title),badge(video.status),h('p',null,video.finding))));
}
function ReferenceSources() {
  const view=useContext(Context);
  return h(React.Fragment,null,...view.trip.packing.sources.map(source=>h('li',{key:source.id},textLink(source.url,source.title),h('p',null,source.scope))));
}
export function renderLists(view) {
  const mounts=[
    ['itinerary-table',DailyList,{collection:'days'}],['ticket-table',DailyList,{collection:'tickets',collections:['tickets','transportCosts']}],
    ['ground-costs',DailyList,{collection:'groundCosts'}],
    ['hotels',DailyList,{collection:'hotels'}],['special-items',DailyList,{collection:'specialItems'}],
    ['packing-groups',PackingGroups,{}],['packing-categories',CategoryNav,{}],
    ['activity-items',Routes,{}],['expense-summary',ExpenseSummary,{}],
    ['packing-videos',ReferenceVideos,{}],['packing-sources',ReferenceSources,{}]
  ];
  // 原数据层需要在渲染后定位新编辑行，因此统一同步提交DOM，保持输入焦点稳定。
  flushSync(()=>mounts.forEach(([id,Component,props])=>{
    const node=document.getElementById(id);
    if(!node)return;
    if(!roots.has(id))roots.set(id,createRoot(node));
    roots.get(id).render(h(Context.Provider,{value:view},h(Component,props)));
  }));
}
