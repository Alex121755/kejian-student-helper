import {bindSubmission,mountSubmissionHistory} from './submit-ui.js';
import {mountReminders,showDayReminders} from './reminders-ui.js';
const popupWindow = chrome.windows.getCurrent();
const site = 'https://student.banxuebang.com';
const main = document.querySelector('main');
const account = document.querySelector('#account');
let view = 'day', generation = 0, subjectKey = '', page = 1;
let subjects = null;
let pendingByCourse = new Set();
const taskKey = item => JSON.stringify([item.studentId,item.termId,item.courseId,item.classId,item.id]);
const schoolToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let today=schoolToday();
let selected = today;

function el(tag,text,cls) {
  const node=document.createElement(tag);
  if(text!=null) node.textContent=text;
  if(cls) node.className=cls;
  return node;
}
function button(label,cls,action) {
  const b=el('button',label,cls);
  b.addEventListener('click',action);
  return b;
}
function openSite(path) {
  chrome.tabs.create({url:new URL(path,site).href});
}
async function request(action,fields={}) {
  const result=await chrome.runtime.sendMessage({action,windowId:(await popupWindow).id,...fields});
  if(!result || result.error) throw Error(result?.error || '插件未收到伴学邦的回复。');
  return result.value;
}
function head(title,meta='') {
  const box=el('div',null,'head');
  box.append(el('h1',title),el('span',meta,'meta'));
  main.append(box);
  return box.lastChild;
}
function state(parent,title,detail,action) {
  const card=el('section',null,'state');
  card.append(el('h2',title));
  if(detail) card.append(el('p',detail));
  if(action) card.append(action);
  parent.append(card);
}
function setLoading() {
  const box=el('div');
  const status=el('div','正在读取伴学邦…','wait');
  status.setAttribute('role','status');
  box.append(status);
  main.append(box);
  return box;
}
function weekStrip() {
  const strip=el('div',null,'week');
  const base=new Date(today+'T00:00:00Z');
  base.setUTCDate(base.getUTCDate()-(base.getUTCDay()+6)%7);
  for(const w of '一二三四五六日') {
    const date=base.toISOString().slice(0,10);
    const b=button('',null,()=>{selected=date;render()});
    b.setAttribute('aria-pressed',String(selected===date));
    b.setAttribute('aria-label',date+' 星期'+w);
    b.append(el('span',date===today?'今天':'周'+w),el('b',String(base.getUTCDate())));
    strip.append(b);
    base.setUTCDate(base.getUTCDate()+1);
  }
  main.append(strip);
}
async function schedule(epoch) {
  const meta=head(selected===today?'今日课表':'每日课表',selected.slice(0,7).replace('-',' / '));
  weekStrip();
  const reminders=el('div');main.append(reminders);
  const body=setLoading();
  const {day,name,school}=await request('day',{date:selected});
  if(epoch!==generation) return;
  void showDayReminders(reminders,{request,date:selected,onOpen:()=>{view='reminders';render();}}).catch(()=>{});
  body.replaceChildren();
  account.textContent=[school,name].filter(Boolean).join(' · ') || '已连接伴学邦';
  meta.textContent=[day.weekday,day.lessons.length+' 节课'].join(' · ');
  if(day.status!=='ok') {
    const states={'outside-term':['这一天在所选学期之外',[day.termStart,day.termEnd].filter(Boolean).join(' 至 ')],
      'no-schedule':['尚未取得课表','可进入伴学邦的「我的课表」查看发布状态。'],
      'no-term':['未找到所选学期','请在学生端确认当前学期。'],
      'no-classes':['当天没有排课',day.termName || '']};
    const [title,detail]=states[day.status] || ['暂时没有课表',''];
    if(day.status!=='no-classes') meta.textContent=day.weekday;
    state(body,title,detail);
  } else {
    const rows=el('div',null,'rows');
    for(const lesson of day.lessons) {
      const row=el('div',null,'lesson'), times=el('div',null,'times'), detail=el('div');
      times.append(el('b',lesson.start || '—'),el('small',lesson.end || '—'));
      detail.append(el('strong',lesson.title),el('p',[lesson.room,lesson.teacher].filter(Boolean).join(' · ') || lesson.period,'meta'));
      row.append(times,detail);rows.append(row);
    }
    body.append(rows);
  }
  body.append(el('p','按学期周课表显示，临时调课以学校通知为准。','note'));
}
function taskRow(item,canCompose,subtitle) {
  const openFullForm=()=>{
    const target=new URL('/achievement_detail',site);
    target.searchParams.set('activityId',item.id);
    const context=new URLSearchParams({helperCourse:item.courseId,helperClass:item.classId,helperTerm:item.termId,helperStudent:item.studentId});
    if(canCompose)context.set('helperAction','compose');
    target.hash=context;openSite(target.href);
  };
  const row=el('button',null,'task');
  row.type='button';
  if(canCompose) bindSubmission(row,item,{request,openFullForm});
  else row.addEventListener('click',openFullForm);
  const content=el('span');
  const due=item.due?'截止 '+String(item.due).slice(0,16):'';
  content.append(el('strong',item.title),el('span',[subtitle,due].filter(Boolean).join(' · '),'meta'));
  row.append(content,canCompose ? el('span','拖入文件','compose-label') : el('span','↗','arrow'));
  return row;
}
async function homework(epoch) {
  const meta=head('我的作业');
  const body=setLoading();
  let initial;
  if(!subjects) {
    initial=await request('pending');
    if(epoch!==generation) return;
    subjects=initial.subjects;
    subjectKey='';
  }
  const select=el('select');
  select.append(new Option('所有课程 · 待提交',''));
  for(const [index,subject] of subjects.entries()) select.append(new Option(subject.name,String(index+1)));
  select.value=subjectKey;
  select.onchange=()=>{subjectKey=select.value;page=1;render()};
  const field=el('label',null,'field');
  field.append(el('span','查看'),select);
  main.insertBefore(field,body);
  const s=subjects[Number(subjectKey)-1];
  const result=s ? await request('recent',{course:s.id,classId:s.classId,page}) : initial || await request('pending');
  if(epoch!==generation) return;
  body.replaceChildren();
  if(!s) {
    pendingByCourse=new Set(result.rows.map(taskKey));
    subjects=result.subjects || subjects;
  }
  meta.textContent=s?'课程记录':'待提交';
  if(result.missed?.length) body.append(el('p','以下课程读取失败：'+result.missed.join('、')+'。请刷新重试。','note'));
  if(!result.rows.length) {
    if(!result.missed?.length) state(body,s?'这门课程暂无记录':'目前没有待提交的作业',s?'可切换课程继续查看。':'选择一门课程可查看以往记录和作业详情。');
  } else {
    const rows=el('div',null,'rows');
    for(const item of result.rows) rows.append(taskRow(item,pendingByCourse.has(taskKey(item)),s?item.type:item.course));
    body.append(rows);
  }
  if(s && (result.total>15 || page>1)) {
    const bar=el('div',null,'pager');
    const prev=button('上一页','link',()=>{page--;render()}),next=button('下一页','link',()=>{page++;render()});
    prev.disabled=page===1;next.disabled=page*15>=result.total;bar.append(prev,el('span',String(page),'meta'),next);body.append(bar);
  }
  const history=el('section');body.append(history);
  await mountSubmissionHistory(history,{request,onComplete:refreshWork});

}
function refreshWork() {
  if(view==='work') {subjects=null;void render();}
}
async function reminderView(epoch) {
  head('每日提醒');
  const personal=el('div'),assignments=el('section',null,'due-section');
  main.append(personal,assignments);
  let dueLoad;
  const onDateChange=async date=>{
    if(epoch!==generation) return;
    selected=date;
    const wanted=date;
    assignments.replaceChildren(el('h2','当天截止的作业'),el('p','正在读取…','meta'));
    try {
      dueLoad ||= request('pending');
      const result=await dueLoad;
      if(epoch!==generation || selected!==wanted) return;
      const list=result.rows.filter(item=>String(item.due).slice(0,10)===date);
      assignments.replaceChildren(el('h2','当天截止的作业'));
      if(!list.length) assignments.append(el('p',result.missed.length?'已读取课程中没有待交作业。':'当天没有截止的待交作业。','meta'));
      for(const item of list) {
        const row=taskRow(item,true,item.course);
        row.classList.add('due-task');
        assignments.append(row);
      }
      if(result.missed.length) assignments.append(el('p','部分课程读取失败：'+result.missed.join('、'),'note'));
    } catch(e) {
      dueLoad=null;
      if(epoch===generation && selected===wanted) assignments.replaceChildren(el('h2','当天截止的作业'),el('p','暂时无法读取，请刷新重试。','meta'));
    }
  };
  await mountReminders(personal,{request,date:selected,onDateChange});
  if(epoch!==generation)return;
  const history=el('section');main.append(history);
  mountSubmissionHistory(history,{request,onComplete:()=>{dueLoad=null;void onDateChange(selected);}});
}
function grades() {
  head('成绩试算');
  const card=el('section',null,'grade-card');
  const diagram=el('div',null,'equation');
  diagram.append(el('span','作业分数'),el('b','→'),el('span','课程总评'));
  card.append(diagram,el('h2','这次作业会影响多少？'),el('p','选择课程和作业，输入假设分数，查看课程总评预计变化的百分点。'),
    button('打开试算器 ↗','primary',()=>openSite('/achievement_list?bxb-helper=grades')));
  main.append(card);
}
async function render() {
  const now=schoolToday();
  if(now!==today){if(selected===today)selected=now;today=now;}
  const epoch=++generation;
  main.replaceChildren();
  document.querySelectorAll('nav button').forEach(b=>{
    if(b.dataset.view===view) b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  try {
    if(view==='day') await schedule(epoch);
    else if(view==='work') await homework(epoch);
    else if(view==='reminders') await reminderView(epoch);
    else grades();
  } catch(e) {
    if(epoch!==generation) return;
    main.replaceChildren();
    if(e.message==='LOGIN') {
      subjects=null;subjectKey='';page=1;
      account.textContent='等待登录';
      head('连接伴学邦');
      state(main,'登录你的学生账号','在伴学邦官网输入账号和密码。登录完成后，再点工具栏里的课间图标。',button('去官网登录 ↗','primary',()=>openSite('/login')));
    } else {
      head('连接遇到问题');
      state(main,'暂时无法读取',/Failed to fetch|Cannot access|Receiving end|NetworkError|Failed to execute/.test(e.message)?'请检查网络，或进入伴学邦重新登录后再试。':e.message,button('重试','primary',render));
    }
  }
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{view=b.dataset.view;if(view==='work')subjects=null;if(view==='day')selected=today;render()});
document.querySelector('#refresh').onclick=()=>{subjects=null;subjectKey='';page=1;render()};
document.querySelector('#official').onclick=()=>openSite('/');
chrome.storage.onChanged.addListener((changes,area)=>{
  const entry=changes.studentSession;
  if(area!=='session'||!entry)return;
  const identity=x=>x ? JSON.stringify([x.studentId,x.termId]) : '';
  if(identity(entry.oldValue)===identity(entry.newValue))return;
  for(const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  subjects=null;subjectKey='';page=1;pendingByCourse.clear();
  void render();
});
setInterval(()=>{if(view==='day'&&schoolToday()!==today)void render();},60000);
render();
