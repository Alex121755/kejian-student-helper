const policyLabels = {
  evening:'前一天 20:00', morning:'当天 07:00', halfHour:'提前 30 分钟', start:'开始时', none:'仅记入日历'
};
const shanghaiToday = () => new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'
}).format(new Date());

function node(tag,text,cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(label,cls,action) {
  const b = node('button',label,cls);
  b.type = 'button'; b.onclick = action;
  return b;
}
function labeled(label,input) {
  const wrapper = node('label',null,'rm-field');
  wrapper.append(node('span',label),input);
  return wrapper;
}
const chronological = (a,b) => (a.date+a.time).localeCompare(b.date+b.time) || a.title.localeCompare(b.title,'zh');
function shifted(date,n) {
  const d = new Date(date+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+n);
  return d.toISOString().slice(0,10);
}

export async function showDayReminders(container,{request,date,onOpen}) {
  try {
    const {rows} = await request('reminders',{op:'list'});
    const items = rows.filter(r=>r.date===date && !r.done).sort(chronological);
    if (!items.length) {container.replaceChildren();return;}
    const section = node('section',null,'rm-summary');
    const head = node('div',null,'rm-bar');
    head.append(node('strong','当天提醒'));
    if (onOpen) head.append(button('查看','link',()=>onOpen(date)));
    section.append(head);
    for (const row of items) section.append(node('p',[row.time,row.kind,row.course,row.title].filter(Boolean).join(' · ')));
    container.replaceChildren(section);
  } catch { container.replaceChildren(); }
}

export async function mountReminders(container,{request,date=shanghaiToday(),onDateChange}) {
  let selected = date, model = await request('reminders',{op:'list'}), busy = false;
  const root = node('section',null,'rm-planner');
  const status = node('p',null,'rm-error'); status.setAttribute('role','status');
  const content = node('div');
  root.append(status,content); container.replaceChildren(root);

  function changeDay(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    selected = value;
    onDateChange?.(selected);
    draw();
  }
  async function mutate(args,success) {
    if (busy) return;
    busy = true;
    root.inert = true; status.textContent = '';
    try {
      model = await request('reminders',{...args,expectedStudentId:model.studentId});
      if (success) success(); else draw();
      return true;
    } catch(e) { status.textContent=e.message; return false; }
    finally { root.inert=false;busy=false; }
  }
  function edit(row) {
    status.textContent = '';
    const form = node('form',null,'rm-form');
    const header = node('div',null,'rm-bar');
    header.append(node('h2',row?'编辑事项':'添加事项'),button('取消','link',draw));
    const kind = node('select');
    for (const k of ['Quiz','考试','其他']) kind.append(new Option(k,k));
    kind.value = row?.kind || 'Quiz';
    const title = node('input'); title.type='text';title.required=true;title.maxLength=100;
    title.placeholder='例如：第 4 章小测';title.value=row?.title || '';
    const course = node('input'); course.maxLength=80;course.value=row?.course || '';
    const day = node('input');day.type='date';day.required=true;day.value=row?.date || selected;
    const time = node('input');time.type='time';time.value=row?.time || '';
    const policy=node('select');
    function options(value) {
      policy.replaceChildren();
      for(const [v,label] of Object.entries(policyLabels)) {
        if (!time.value && ['halfHour','start'].includes(v)) continue;
        policy.append(new Option(label,v));
      }
      policy.value=[...policy.options].some(o=>o.value===value)?value:'evening';
    }
    options(row?.policy || 'evening');
    time.oninput=()=>options(policy.value);
    const top = node('div',null,'rm-inputs'), times = node('div',null,'rm-inputs');
    top.append(labeled('类型',kind),labeled('课程（选填）',course));
    times.append(labeled('日期',day),labeled('时间（选填）',time));
    const save = node('button','保存','primary');save.type='submit';
    const actions=node('div',null,'rm-form-actions');actions.append(save);
    if(row) {
      const remove=button('删除事项','link rm-danger',()=>{
        if (remove.dataset.confirmed) {void mutate({op:'remove',id:row.id,revision:row.revision});return;}
        remove.dataset.confirmed='1';remove.textContent='确认删除';
      });
      actions.append(remove);
    }
    form.append(header,labeled('事项名称',title),top,times,labeled('上海时间提醒',policy),actions);
    form.onsubmit=e=>{
      e.preventDefault();
      if (!title.value.trim()) {title.setCustomValidity('请填写事项名称');title.reportValidity();title.setCustomValidity('');return;}
      void mutate({op:'save',id:row?.id,revision:row?.revision,item:{
        title:title.value.trim(),kind:kind.value,course:course.value.trim(),date:day.value,time:time.value,policy:policy.value
      }},()=>changeDay(day.value));
    };
    content.replaceChildren(form);title.focus();
  }
  function entry(r,dated) {
    const item = node('div',null,'rm-item');
    const done = node('input');done.type='checkbox';done.checked=r.done;
    done.setAttribute('aria-label',(r.done?'恢复 ':'完成 ')+r.title);
    done.onchange=async()=>{
      const saved=await mutate({op:'done',id:r.id,revision:r.revision,done:done.checked});
      if (!saved) done.checked=r.done;
    };
    const text = node('div',null,r.done?'rm-text rm-done':'rm-text');
    text.append(node('strong',r.title),node('small',[dated?r.date:null,r.time || '全天',r.kind,r.course].filter(Boolean).join(' · ')));
    const modify = button('编辑','link',()=>edit(r));modify.setAttribute('aria-label','编辑 '+r.title);
    item.append(done,text,modify);return item;
  }
  function draw() {
    status.textContent='';content.replaceChildren();
    const head=node('div',null,'rm-bar');
    head.append(node('h2','个人事项'),button('＋ 添加事项','rm-add',()=>edit()));
    const calendar=node('div',null,'rm-datebar');
    const day=node('input');day.type='date';day.value=selected;day.setAttribute('aria-label','查看日期');
    day.onchange=()=>changeDay(day.value);
    const prev=button('‹','rm-step',()=>changeDay(shifted(selected,-1))), next=button('›','rm-step',()=>changeDay(shifted(selected,1)));
    prev.setAttribute('aria-label','前一天');next.setAttribute('aria-label','后一天');
    calendar.append(prev,day,next,button('今天','link',()=>changeDay(shanghaiToday())));
    content.append(head,calendar);
    const daily=model.rows.filter(r=>r.date===selected).sort((a,b)=>Number(a.done)-Number(b.done)||chronological(a,b));
    if(daily.length) {
      const list = node('div',null,'rm-list');daily.forEach(r=>list.append(entry(r,false)));content.append(list);
    } else content.append(node('p','这天还没有个人事项。','rm-empty'));
    const upcoming=model.rows.filter(r=>!r.done && r.date>shanghaiToday() && r.date!==selected).sort(chronological);
    if(upcoming.length) {
      content.append(node('h3','即将到来','rm-subhead'));
      const list=node('div',null,'rm-list');upcoming.forEach(r=>list.append(entry(r,true)));content.append(list);
    }
    if(model.permission==='denied') content.append(node('p','系统通知已关闭。可在系统设置中允许浏览器发送通知。','note'));
  }
  onDateChange?.(selected);draw();
}
