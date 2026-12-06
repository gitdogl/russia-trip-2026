/*
 * 四个页签由React紧凑列表展示，按日期或分类分组，详情展开，编辑直接在列表内完成。
 * 本机保存相对云端基线的改动；显式发布前统一校验草稿，成功后切换基线。
 * 费用按订单记录，人民币和卢布分别重算；空金额保持空白。
 * 票券和跨城费用共用日期列表及下载章节，原数据集合与金额统计保持独立。
 * 游玩页固定三个城市，按日期和顺序排列；旧字段保留，起止时间计算时长并提示重叠。
 */
(async () => {
  'use strict';
  const {renderLists}=await import('./react-lists.js?v=transport-20261206');
  const trip = JSON.parse(document.getElementById('trip-data').textContent);
  const storageKey = 'russia-trip-editor-v1';
  const oldPackingKey = 'russia-packing-2027-v1';
  const $ = id => document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const clone = value => JSON.parse(JSON.stringify(value));
  const field = (key, label, type = 'text', required = false, options = []) => ({key, label, type, required, options});
  const status = () => field('status', '状态', 'select', false, ['未确认','待订','已确定','已出票','已预订','已取消']);
  const moneyFields = () => [field('currency','币种','select',false,['CNY','RUB']),field('budget','预算金额','money'),field('actual','实际总额','money'),field('paid','已付金额','money')];
  const routeCities = ['莫斯科','圣彼得堡','摩尔曼斯克'];
  const routeColumns = ['date','order','startTime','endTime','kind','name','details','route','estimatedCost','reservation','link','planStatus','note'];
  const schemas = {
    days: {label:'每日行程', fields:[field('date','日期','text',true),field('city','城市 / 路段','text',true),field('plan','行程安排','textarea'),field('note','备注','textarea'),field('stay','住宿计划')]},
    tickets: {label:'机票或火车票', fields:[field('window','计划日期'),field('route','路段','text',true),field('mode','交通方式'),status(),field('number','航班 / 车次'),field('from','出发机场 / 车站'),field('to','到达机场 / 车站'),field('departure','票面出发（当地时间）'),field('arrival','票面到达（当地时间）'),field('price','航段票价说明'),field('note','备注','textarea')]},
    transportCosts: {label:'跨城交通费用', fields:[field('window','计划日期'),field('item','费用项目','text',true),status(),...moneyFields(),field('note','备注','textarea')]},
    groundCosts: {label:'接驳或市内路费', fields:[field('window','计划日期'),field('item','费用项目','text',true),field('mode','交通方式'),status(),...moneyFields(),field('note','备注','textarea')]},
    hotels: {label:'住宿', fields:[field('city','城市 / 停留段','text',true),field('nights','住宿计划'),field('plannedNights','计划晚数'),status(),field('name','酒店名称'),field('roomType','房型'),field('checkIn','实际入住日期'),field('checkOut','实际离店日期'),field('rooms','间数','integer'),...moneyFields(),field('note','备注','textarea')]},
    packingGroups: {label:'物品分类', fields:[field('title','分类名称','text',true),field('description','分类说明','textarea')]},
    packingItems: {label:'携带物品', fields:[field('groupId','所属分类','group',true),field('name','物品名称','text',true),field('quantity','数量（例如：2件）'),field('model','型号 / 规格'),field('tag','提示标签'),field('note','物品说明','textarea')]},
    activities: {label:'游玩或吃饭路线', fields:[field('date','日期','routeDate'),field('order','顺序','integer'),field('startTime','开始时间','time'),field('endTime','结束时间','time'),field('kind','类型','select',false,['景点','早餐','午餐','晚餐','交通','休息','其他']),field('name','地点 / 项目名称','text',true),field('details','具体安排','textarea'),field('route','上一站 → 这里','textarea'),field('estimatedCost','预计费用','textarea'),field('reservation','预约 / 开放限制','textarea'),field('link','地图 / 参考链接','url'),field('planStatus','计划状态','select',false,['待补充','待确认','已确定','备选']),field('note','备注','textarea'),field('city','城市','select',false,routeCities),field('address','详细地址'),field('time','旧版时间'),field('updatedBy','最近修改人'),field('updatedAt','最近修改时间')]},
    specialItems: {label:'特殊事项', fields:[field('name','事项名称','text',true),field('phase','办理阶段','select',false,['出发前','抵达后','旅行中','返程前']),field('status','办理状态','select',false,['待办','进行中','已完成','不适用']),field('deadline','计划时间 / 截止日期'),field('note','办理步骤 / 备注','textarea'),field('link','参考链接','url')]}
  };
  const keys = Object.keys(schemas);
  const extraFields = ['basis','sources'];
  const emptyState = () => ({version:1, changes:{}, additions:{}, deletions:{}, checked:{}});
  let state = emptyState();
  let undoState = null;
  let brokenStorage = '';
  const drafts = new Map();
  let pendingImport = null;
  let publishing = false;

  function normalize(key, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('清单项格式不正确。');
    if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id) || ['__proto__','constructor','prototype'].includes(value.id)) throw Error('清单项标识不正确。');
    const row = {id:value.id};
    schemas[key].fields.forEach(f => {
      const text = value[f.key] == null ? '' : String(value[f.key]);
      if (text.length > 20000) throw Error(f.label + '内容过长。');
      row[f.key] = text;
    });
    if (key === 'activities') {
      const aliases={'moscow':'莫斯科','москва':'莫斯科','saint petersburg':'圣彼得堡','st. petersburg':'圣彼得堡','санкт-петербург':'圣彼得堡','murmansk':'摩尔曼斯克','мурманск':'摩尔曼斯克'};
      row.city=aliases[row.city.trim().toLowerCase()] || row.city.trim();
      row.date=routeDate(row.date);
      const range=row.time.match(/^(\d{1,2}:\d{2})\s*[-—–~～至]\s*(\d{1,2}:\d{2})$/);
      if (value.startTime==null && value.endTime==null && range && routeMinutes(range[2].padStart(5,'0'))>routeMinutes(range[1].padStart(5,'0'))) {
        if (!row.startTime) row.startTime=range[1].padStart(5,'0');
        if (!row.endTime) row.endTime=range[2].padStart(5,'0');
      }
      if (row.kind==='游玩') row.kind='景点';
    }
    if (key === 'packingItems') {
      row.basis = ['verified','suggestion','video','user'].includes(value.basis) ? value.basis : 'user';
      row.sources = Array.isArray(value.sources) ? value.sources.filter(id => trip.packing.sources.some(source => source.id === id)) : [];
    }
    return row;
  }
  const rawDefaults = Object.fromEntries(['days','tickets','transportCosts','groundCosts','hotels','activities','specialItems'].map(key => [key, trip[key] || []]));
  rawDefaults.packingGroups = trip.packing.groups.map(({id,title,description}) => ({id,title,description}));
  rawDefaults.packingItems = trip.packing.groups.flatMap(group => group.items.map(item => ({...item, groupId:group.id})));
  let defaults = Object.fromEntries(keys.map(key => [key, rawDefaults[key].map(row => normalize(key,row))]));

  // 默认内容与本机改动按稳定ID合并，网站更新不会覆盖已经编辑的字段。
  function rows(key, value = state) {
    const removed = value.deletions[key] || [];
    const result = defaults[key].filter(row => !removed.includes(row.id)).map(row => normalize(key,{...row,...(value.changes[key]?.[row.id] || {}),id:row.id}))
      .concat((value.additions[key] || []).filter(row => !removed.includes(row.id)).map(row => normalize(key,row)));
    // 已删除的分类在发布内容更新后仍保持删除，其下后来新增的默认物品也不重新出现。
    return key==='packingItems' ? result.filter(row=>!(value.deletions.packingGroups || []).includes(row.groupId)) : result;
  }
  function validateCollections(collections) {
    keys.forEach(key => {
      if (!Array.isArray(collections[key]) || collections[key].length > 5000) throw Error('备份缺少清单或条目过多：' + schemas[key].label);
      const ids = new Set();
      collections[key].forEach(row => {
        if (ids.has(row.id)) throw Error('存在重复的清单项标识。');
        ids.add(row.id);
        schemas[key].fields.forEach(f => {
          const text = row[f.key];
          if (f.required && !text.trim()) throw Error('请填写' + f.label + '。');
          if (text && f.type === 'money' && (!/^\d+(\.\d{1,2})?$/.test(text) || !Number.isFinite(Number(text)))) throw Error(f.label + '须为非负金额，最多两位小数。');
          if (text && f.type === 'integer' && !/^[1-9]\d*$/.test(text)) throw Error(f.label + '须为正整数。');
          if (text && f.type === 'url' && !/^https?:\/\//i.test(text)) throw Error('参考链接请使用 http 或 https 地址。');
        });
        if (['transportCosts','groundCosts','hotels'].includes(key) && ['budget','actual','paid'].some(f => row[f] !== '') && !['CNY','RUB'].includes(row.currency)) throw Error('填写费用时请选择币种。');
        if (key==='activities') {
          if (['startTime','endTime'].some(key=>row[key]&&routeMinutes(row[key])===null)) throw Error('开始和结束时间请填写24小时制时分。');
          if (row.startTime && row.endTime && routeMinutes(row.endTime)<=routeMinutes(row.startTime)) throw Error('结束时间须晚于开始时间；跨日安排请分到对应日期。');
        }
      });
    });
    const groups = new Set(collections.packingGroups.map(group => group.id));
    if (collections.packingItems.some(item => !groups.has(item.groupId))) throw Error('物品所属分类不存在。');
  }
  function collections(value = state) { return Object.fromEntries(keys.map(key => [key, rows(key,value)])); }
  // 兼容旧备份中的“1月3日”，不擅自改写无法识别的日期或时间说明。
  function routeDate(value) {
    const match=String(value || '').match(/^(?:2027年)?(\d{1,2})月(\d{1,2})日/);
    return match ? '2027-'+match[1].padStart(2,'0')+'-'+match[2].padStart(2,'0') : String(value || '');
  }
  function routeMinutes(value) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0,2))*60+Number(value.slice(3)) : null;
  }
  function routeDuration(row) {
    const start=routeMinutes(row.startTime),end=routeMinutes(row.endTime);
    return start!==null && end!==null && end>start ? '停留 '+(end-start)+' 分钟' : '';
  }
  function readState(raw) {
    const value = JSON.parse(raw);
    if (!value || value.version !== 1 || !value.changes || !value.additions || !value.deletions || !value.checked) throw Error('本机数据格式不正确。');
    keys.forEach(key => {
      if (value.additions[key] && !Array.isArray(value.additions[key])) throw Error('本机新增数据格式不正确。');
      if (value.deletions[key] && !Array.isArray(value.deletions[key])) throw Error('本机删除记录格式不正确。');
    });
    validateCollections(collections(value));
    return value;
  }
  // 先载入云端基线，再叠加本机改动；有未发布修改时仍使用原基线。
  let baseChecked = {};
  if (window.tripPublisher) {
    const base = await window.tripPublisher.loadBase({format:'russia-trip-checklists',version:1,collections:clone(defaults),checked:{}});
    try {
      const loaded = Object.fromEntries(keys.map(key=>[key,base.snapshot.collections[key].map(row=>normalize(key,row))]));
      validateCollections(loaded);
      defaults = loaded;
      baseChecked = base.snapshot.checked || {};
    } catch (error) { $('cloud-status').textContent='云端清单格式异常，暂用内置清单；请先导出备份。'; }
  }
  state.checked = clone(baseChecked);
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try { state = readState(saved); state.checked = {...baseChecked,...state.checked}; } catch (error) { brokenStorage = saved; }
    } else {
      const old = JSON.parse(localStorage.getItem(oldPackingKey) || '{}');
      defaults.packingItems.forEach(item => { if (old?.[item.id] === true) state.checked[item.id] = true; });
    }
  } catch (error) { /* 存储不可用时仍可读取发布内容，保存时显示实际错误。 */ }

  function announce(message) {
    $('editor-status').textContent = message;
    $('change-notice').hidden = !message;
    $('undo-notice').hidden = !undoState;
  }
  function commit(next, message, allowBroken = false) {
    if (publishing) throw Error('正在发布，请等待提交结果。');
    if (brokenStorage && !allowBroken) throw Error('本机数据读取异常。请先导出原始备份，再导入有效备份。');
    validateCollections(collections(next));
    next.updatedAt = new Date().toISOString();
    try { localStorage.setItem(storageKey,JSON.stringify(next)); }
    catch (error) { throw Error('浏览器未能保存修改，请检查存储空间或浏览器权限。当前内容尚未改动。'); }
    undoState = clone(state);
    state = next;
    brokenStorage = '';
    render();
    $('undo-change').hidden = false;
    announce(message);
  }
  function titleOf(row) { return row.title || row.name || row.item || row.route || row.city || row.date || '该条目'; }
  function draftFor(key,id) { return [...drafts.values()].find(draft=>draft.key===key && draft.id===id); }
  function amount(value) { return value === '' || value == null ? null : Number(value); }
  function subtotal(items,key) {
    const values = items.map(item=>amount(item[key])).filter(value=>value !== null && Number.isFinite(value));
    return values.length ? (values.reduce((sum,value)=>sum+Math.round(value*100),0)/100).toFixed(2) : '';
  }
  function expenseRows() {
    return [['transportCosts','机票与跨城交通'],['groundCosts','接驳与市内路费'],['hotels','住宿']].flatMap(([key,category])=>rows(key).map(row=>({...row,category})));
  }
  // React只替换展示层，原本机差量、撤销、备份与发布协议继续使用。
  function render() {
    const data=collections(),tickets=data.tickets,expenses=expenseRows();
    const booked=tickets.filter(row=>row.status==='已出票').length,pending=tickets.filter(row=>row.status==='待订').length;
    $('hero-ticket-status').textContent='已出票 '+booked+' 段';
    $('hero-pending-status').textContent='待订 '+pending+' 段';
    $('booking-summary').textContent='共 '+tickets.length+' 段；已出票 '+booked+' 段；待订 '+pending+' 段；费用 '+data.transportCosts.length+' 笔。';
    $('date-note').textContent=trip.dateNote;
    $('amount-status').textContent='已有金额 '+expenses.filter(row=>['budget','actual','paid'].some(key=>row[key]!=='')).length+' / '+expenses.length+' 项。';
    const airfare=subtotal(data.transportCosts.filter(row=>row.status==='已出票'&&row.currency==='CNY'),'actual');
    $('known-cost').textContent=airfare?'已出票交通费用 ¥'+Number(airfare).toLocaleString('zh-CN'):'交通金额待补充';
    const checked=data.packingItems.filter(row=>state.checked[row.id]===true).length;
    $('packing-progress-text').textContent='已勾选 '+checked+' / '+data.packingItems.length+' 项';
    $('packing-progress').max=Math.max(data.packingItems.length,1);
    $('packing-progress').value=checked;
    renderLists({trip,data,schemas,drafts:[...drafts.values()],checked:state.checked,publishing,routeCities,routeColumns,
      routeDate,routeMinutes,routeDuration,sortedActivities,subtotal,onDraftChange:updateDraft,onCheck:checkPacking});
  }
  function updateDraft(token,key,value) {
    const draft=drafts.get(token);
    if (!draft||publishing) return;
    draft.values[key]=value;
    draft.error='';
    render();
  }
  function checkPacking(id,checked) {
    try { const next=clone(state);next.checked[id]=checked;commit(next,'物品勾选已保存。'); }
    catch(error) { render();announce(error.message); }
  }
  function sortedActivities(list) {
    return [...list].sort((a,b)=>(a.date || '9999').localeCompare(b.date || '9999') || (Number(a.order)||Infinity)-(Number(b.order)||Infinity) || a.startTime.localeCompare(b.startTime));
  }
  function routeField(key) { return schemas.activities.fields.find(f=>f.key===key); }
  function moveActivity(id,direction) {
    if (publishing) return;
    if ([...drafts.values()].some(draft=>draft.key==='activities')) throw Error('请先保存或取消正在编辑的游玩行，再调整顺序。');
    const current=rows('activities').find(row=>row.id===id);
    const list=sortedActivities(rows('activities').filter(row=>row.city===current.city&&row.date===current.date));
    const index=list.findIndex(row=>row.id===id),target=index+direction;
    if (target<0||target>=list.length) return;
    [list[index],list[target]]=[list[target],list[index]];
    const next=clone(state);
    list.forEach((row,index)=>setRecord(next,'activities',{...row,order:String(index+1)}));
    commit(next,'已调整'+current.date+'的游玩顺序。');
  }

  // 新增和编辑直接落在表格行中；未保存行彼此独立，其他操作重绘时保留已输入的值。
  function focusDraft(token) {
    const row=document.querySelector('[data-inline-token="'+token+'"]');
    if (!row) return;
    row.scrollIntoView({block:'center',inline:'nearest'});
    const input=row.querySelector('[data-field="name"],[data-field="title"]') || row.querySelector('[data-field]');
    input?.focus({preventScroll:true});
    input?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function openEditor(key,id='',groupId='') {
    if (publishing) return;
    const old=id?rows(key).find(row=>row.id===id):{};
    if (!old) return;
    if (key==='packingItems'&&!rows('packingGroups').length) { announce('请先新建并保存物品分类。'); return; }
    const existing=id?draftFor(key,id):null;
    if (existing) { focusDraft(existing.token); return; }
    const token='draft-'+crypto.randomUUID();
    const values={...old,...Object.fromEntries(schemas[key].fields.map(f=>[f.key,old[f.key] || '']))};
    const displayGroup=key==='packingItems'?(old.groupId || groupId || rows('packingGroups')[0].id):key==='activities'?(old.city || groupId):'';
    if (key==='packingItems'&&!id) values.groupId=displayGroup;
    if (key==='activities'&&!id) { values.city=routeCities.includes(groupId)?groupId:routeCities[0]; values.planStatus='待补充'; }
    drafts.set(token,{token,key,id,values,displayGroup,error:''});
    render();
    focusDraft(token);
  }
  // 行内保存和发布共用取值规则，避免发布漏掉仍在输入的字段。
  function draftRecord(draft) {
    const element=document.querySelector('[data-inline-token="'+draft.token+'"]');
    element?.querySelectorAll('[data-field]').forEach(input=>{
      if (input.validity.badInput) throw Error('请检查'+input.getAttribute('aria-label')+'的格式。');
      draft.values[input.dataset.field]=input.value;
    });
    const {key,id}=draft;
    const old=id?rows(key).find(row=>row.id===id):{};
    const row=normalize(key,{...old,...draft.values,id:id || 'user-'+crypto.randomUUID()});
    if (key==='packingItems'&&(!id || row.name!==old.name || row.note!==old.note)) { row.basis='user'; row.sources=[]; }
    if (key==='activities') {
      if (!routeCities.includes(row.city)) throw Error('请选择莫斯科、圣彼得堡或摩尔曼斯克。');
      if (!row.date) throw Error('请选择这项安排的日期。');
      if (!row.order) row.order=String(Math.max(0,...rows(key).filter(item=>item.id!==id&&item.city===row.city&&item.date===row.date).map(item=>Number(item.order)||0))+1);
      if (row.startTime||row.endTime||row.startTime!==old.startTime||row.endTime!==old.endTime) row.time=[row.startTime,row.endTime].filter(Boolean).join('—');
    }
    return row;
  }
  // 所有草稿先整体校验再一次保存；任一行无效时保留全部输入。
  function prepareSnapshot() {
    if (brokenStorage) throw Error('本机数据读取异常，请先导出原始备份。');
    if (drafts.size) {
      const next=clone(state);
      const savedDrafts=new Map(drafts);
      try {
        drafts.forEach(draft=>{
          const row=draftRecord(draft);
          if (draft.key==='activities'&&!draft.values.order) row.order=String(Math.max(0,...rows('activities',next).filter(item=>item.id!==row.id&&item.city===row.city&&item.date===row.date).map(item=>Number(item.order)||0))+1);
          setRecord(next,draft.key,row);
        });
        validateCollections(collections(next));
        drafts.clear();
        commit(next,'已保存正在编辑的清单项。');
      } catch(error) {
        savedDrafts.forEach((draft,token)=>drafts.set(token,draft));
        render();
        throw error;
      }
    }
    const checked={};
    rows('packingItems').forEach(item=>{if(state.checked[item.id]===true) checked[item.id]=true;});
    return {format:'russia-trip-checklists',version:1,collections:collections(),checked};
  }
  function setPublishing(value) {
    publishing=value;
    render();
    document.querySelectorAll('[data-create],[data-edit],[data-delete],[data-inline-save],[data-inline-cancel],[data-field],input[data-packing-item],#import-backup,#undo-change,#undo-notice').forEach(input=>{input.disabled=value;});
  }
  function saveInline(token) {
    const draft=drafts.get(token);
    if (!draft) return;
    try {
      const {key,id}=draft;
      const row=draftRecord(draft);
      const next=clone(state);
      setRecord(next,key,row);
      drafts.delete(token);
      commit(next,(id?'已更新':'已新建')+'“'+titleOf(row)+'”。');
    } catch (error) {
      draft.error=error.message;
      drafts.set(token,draft);
      render();
    }
  }
  function setRecord(next,key,row) {
    const base = defaults[key].find(value=>value.id===row.id);
    if (!base) {
      const added = next.additions[key] || [];
      const index = added.findIndex(value=>value.id===row.id);
      if (index < 0) added.push(row); else added[index]=row;
      next.additions[key] = added;
    } else {
      next.changes[key] ||= {};
      const patch = {};
      [...schemas[key].fields.map(f=>f.key),...(key==='packingItems'?extraFields:[])].forEach(field=>{ if (JSON.stringify(row[field])!==JSON.stringify(base[field])) patch[field]=clone(row[field]); });
      next.changes[key][row.id] = patch;
    }
  }
  function removeRecord(next,key,id) {
    next.additions[key] = (next.additions[key] || []).filter(row=>row.id!==id);
    if (defaults[key].some(row=>row.id===id)) next.deletions[key] = [...new Set([...(next.deletions[key] || []),id])];
    if (next.changes[key]) delete next.changes[key][id];
    if (key==='packingItems') delete next.checked[id];
  }
  function deleteRecord(key,id) {
    const row = rows(key).find(value=>value.id===id);
    if (!row) return;
    if ([...drafts.values()].some(draft=>(draft.key===key&&draft.id===id)||(key==='packingGroups'&&draft.key==='packingItems'&&draft.displayGroup===id))) { announce('请先保存或取消该分类中正在编辑的行。'); return; }
    const next = clone(state);
    let extra = '';
    if (key==='packingGroups') {
      const items = rows('packingItems').filter(item=>item.groupId===id);
      items.forEach(item=>removeRecord(next,'packingItems',item.id));
      extra = '及其中 '+items.length+' 项物品';
    }
    removeRecord(next,key,id);
    commit(next,'已删除“'+titleOf(row)+'”'+extra+'，可点击撤销。');
  }
  // 弹框仅用于备份导入确认，清单新增与编辑不再使用弹框。
  $('editor-form').addEventListener('submit',event=>{
    event.preventDefault();
    if (!pendingImport) return;
    try { commit(pendingImport,'备份已导入，可撤销本次导入。',true); pendingImport=null; $('item-editor').close(); }
    catch (error) { $('editor-error').textContent=error.message; }
  });
  $('editor-cancel').addEventListener('click',()=>$('item-editor').close());
  $('item-editor').addEventListener('close',()=>{ pendingImport=null; });
  document.addEventListener('keydown',event=>{
    if (event.isComposing || event.keyCode===229) return;
    const row=event.target.closest('[data-inline-token]');
    if (row&&event.key==='Enter'&&(event.target.matches('input') || (event.target.matches('textarea')&&event.ctrlKey))) { event.preventDefault();saveInline(row.dataset.inlineToken); }
  });
  document.addEventListener('click',event=>{
    const button = event.target.closest('button');
    if (!button) return;
    try {
      if (button.dataset.inlineSave) saveInline(button.dataset.inlineSave);
      if (button.dataset.inlineCancel) { drafts.delete(button.dataset.inlineCancel);render(); }
      if (button.dataset.create) openEditor(button.dataset.create,'',button.dataset.group || '');
      if (button.dataset.edit) openEditor(button.dataset.edit,button.dataset.id);
      if (button.dataset.delete) deleteRecord(button.dataset.delete,button.dataset.id);
      if (button.dataset.activityMove) moveActivity(button.dataset.id,Number(button.dataset.activityMove));
      if (button.dataset.packingScroll) $('packing-'+button.dataset.packingScroll).scrollIntoView({behavior:'smooth',block:'start'});
    } catch (error) { announce(error.message); }
  });
  $('undo-change').addEventListener('click',()=>{
    if (!undoState) return;
    if (drafts.size) { announce('请先保存或取消正在编辑的清单项，再撤销其他修改。'); return; }
    try {
      const previous=clone(undoState);
      commit(previous,'已撤销上一次修改。');
      undoState=null;
      $('undo-change').hidden=true;
      $('undo-notice').hidden=true;
    } catch (error) { announce(error.message); }
  });
  $('undo-notice').addEventListener('click',()=>$('undo-change').click());
  $('dismiss-notice').addEventListener('click',()=>{ $('change-notice').hidden=true; });

  // 备份包含当前完整清单和勾选值；导入先核对格式与条目数，再由用户确认替换。
  function downloadFile(name,content,type) {
    const url=URL.createObjectURL(new Blob([content],{type}));
    const link=document.createElement('a'); link.href=url; link.download=name; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $('export-backup').addEventListener('click',()=>{
    if (brokenStorage) { downloadFile('清单原始数据备份.txt',brokenStorage,'text/plain;charset=utf-8'); return; }
    const backup={format:'russia-trip-checklists',version:1,exportedAt:new Date().toISOString(),collections:collections(),checked:state.checked};
    downloadFile('俄罗斯旅行清单备份.json',JSON.stringify(backup,null,2),'application/json;charset=utf-8');
    announce('已导出已保存的清单备份。');
  });
  $('import-backup').addEventListener('click',()=>$('backup-file').click());
  $('backup-file').addEventListener('change',async event=>{
    try {
      const file=event.target.files[0]; if (!file) return;
      if (drafts.size) throw Error('请先保存或取消正在编辑的清单项。');
      if (file.size>2*1024*1024) throw Error('备份文件不能超过2MB。');
      const backup=JSON.parse(await file.text());
      if (backup.format!=='russia-trip-checklists' || backup.version!==1 || !backup.collections) throw Error('请选择本页导出的清单JSON备份。');
      const imported=Object.fromEntries(keys.map(key=>{
        if (!Array.isArray(backup.collections[key])) throw Error('备份缺少清单：'+schemas[key].label);
        return [key,backup.collections[key].map(row=>normalize(key,row))];
      }));
      validateCollections(imported);
      const next=emptyState();
      keys.forEach(key=>{
        const ids=new Set(imported[key].map(row=>row.id));
        next.deletions[key]=defaults[key].filter(row=>!ids.has(row.id)).map(row=>row.id);
        imported[key].forEach(row=>setRecord(next,key,row));
      });
      imported.packingItems.forEach(item=>{ if (backup.checked?.[item.id]===true) next.checked[item.id]=true; });
      pendingImport=next;
      $('editor-title').textContent='导入清单备份';
      $('editor-error').textContent='';
      $('editor-fields').innerHTML='<p class="wide">导入会替换当前浏览器的清单和勾选状态。建议先导出当前内容；导入后可撤销本次替换。</p><ul class="wide">'+keys.map(key=>'<li>'+schemas[key].label+'：'+imported[key].length+' 项</li>').join('')+'</ul>';
      $('editor-submit').textContent='确认导入并替换';
      $('item-editor').showModal();
    } catch (error) { announce('导入未执行：'+error.message); }
    finally { event.target.value=''; }
  });

  // 下载文档从当前页面数据生成，包含尚未发布到GitHub的本机改动。
  function markdownTable(headers,values) {
    const text=value=>String(value == null ? '' : value).replace(/\|/g,'／').replace(/[\r\n]+/g,'；');
    return '| '+headers.join(' | ')+' |\n| '+headers.map(()=>'---').join(' | ')+' |\n'+values.map(row=>'| '+row.map(text).join(' | ')+' |').join('\n')+'\n\n';
  }
  function exportDocument(name) {
    let text='';
    if (name==='packing') {
      text='# 携带物品清单\n\n';
      rows('packingGroups').forEach(group=>{
        text+='## '+group.title+'\n\n'+group.description+'\n\n';
        rows('packingItems').filter(item=>item.groupId===group.id).forEach(item=>{ text+='- ['+(state.checked[item.id]===true?'x':' ')+'] '+item.name+(item.quantity?'；数量：'+item.quantity:'')+(item.model?'；型号：'+item.model:'')+'：'+item.note+'\n'; });
        text+='\n';
      });
    } else if (name==='activities') {
      text='# 游玩与吃饭路线\n\n时间均为当地时间，交通填写上一站至本站。预计费用需注明币种和人均或总额，不计入机火酒汇总。\n\n';
      const groups=[...routeCities,...(rows('activities').some(row=>!routeCities.includes(row.city))?['待归类旧条目']:[])];
      groups.forEach(city=>{
        const list=sortedActivities(rows('activities').filter(row=>city==='待归类旧条目'?!routeCities.includes(row.city):row.city===city));
        text+='## '+city+'\n\n';
        text+=markdownTable(routeColumns.map(key=>routeField(key).label),list.map(row=>routeColumns.map(key=>{
          if (key==='name') return row.name+(row.address?'；地址：'+row.address:'');
          if (key==='startTime'&&!row.startTime&&row.time) return row.time;
          if (key==='endTime') return row.endTime+(routeDuration(row)?'；'+routeDuration(row):'');
          return row[key];
        })));
      });
    } else if (schemas[name]) {
      text='# '+schemas[name].label+'清单\n\n'+markdownTable(schemas[name].fields.map(f=>f.label),rows(name).map(row=>schemas[name].fields.map(f=>row[f.key])));
    } else {
      text='# 机火酒行程与费用清单\n\n';
      ['days','transport','groundCosts','hotels'].forEach(key=>{
        if(key==='transport') {
          text+='## 机票、火车票与费用\n\n票券按航段记录，费用按整笔订单记录；联程和往返套餐金额只计一次。\n\n';
          text+=markdownTable(['类型','计划日期','路段 / 费用项目','方式','状态','航班 / 车次','出发机场 / 车站','到达机场 / 车站','票面出发','票面到达','币种','预算金额','实际总额','已付金额','票价说明','备注'],[
            ...rows('tickets').map(row=>['票券',row.window,row.route,row.mode,row.status,row.number,row.from,row.to,row.departure,row.arrival,'','','','',row.price,row.note]),
            ...rows('transportCosts').map(row=>['费用',row.window,row.item,'',row.status,'','','','','',row.currency,row.budget,row.actual,row.paid,'',row.note])
          ]);
          return;
        }
        text+='## '+schemas[key].label+'\n\n'+markdownTable(schemas[key].fields.map(f=>f.label),rows(key).map(row=>schemas[key].fields.map(f=>row[f.key])));
      });
      const expenses=expenseRows();
      text+='## 费用已填小计\n\n'+markdownTable(['币种','预算','实际总额','已付金额'],['CNY','RUB'].map(currency=>[currency,...['budget','actual','paid'].map(key=>subtotal(expenses.filter(row=>row.currency===currency),key))]));
    }
    const filename = name==='packing'?'携带物品清单.md':name==='activities'?'游玩与吃饭路线.md':name==='specialItems'?'特殊事项清单.md':'行程与订票清单.md';
    downloadFile(filename,text,'text/markdown;charset=utf-8');
  }
  document.querySelectorAll('[data-download-list]').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();exportDocument(link.dataset.downloadList);}));

  $('packing-note').textContent='每项物品占一行，勾选后记录准备进度。点击名称展开说明和资料来源，编辑直接在列表内填写，保存后刷新仍保留。';
  $('packing-read-scope').textContent=trip.packing.readScope;
  const tabs=[...document.querySelectorAll('[role="tab"]')];
  function activateTab(name,focus=false) {
    const selected=tabs.find(tab=>tab.dataset.panel===name) || tabs[0];
    tabs.forEach(tab=>{ const active=tab===selected; tab.setAttribute('aria-selected',String(active)); tab.tabIndex=active?0:-1; $(tab.getAttribute('aria-controls')).hidden=!active; });
    if (focus) selected.focus();
  }
  tabs.forEach((tab,index)=>{
    tab.addEventListener('click',()=>{activateTab(tab.dataset.panel);history.replaceState(null,'','#'+tab.dataset.panel);});
    tab.addEventListener('keydown',event=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const target=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
      activateTab(tabs[target].dataset.panel,true); history.replaceState(null,'','#'+tabs[target].dataset.panel);
    });
  });
  window.addEventListener('hashchange',()=>activateTab(location.hash.slice(1)));
  render();
  activateTab(location.hash.slice(1));
  window.tripPublisher?.attachEditor({prepareSnapshot,setPublishing,hasDrafts:()=>drafts.size>0});
  if (brokenStorage) announce('本机数据读取异常，原始内容已保留。请先导出备份，再导入有效备份。');
})();
