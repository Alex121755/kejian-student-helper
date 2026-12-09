import {fetchSchedule} from './schedule.js';
import {courseWork,officialGet} from './portal.js';
import {readStudentSession} from './session.js';
import {getSubmissionDetails} from './submission-api.js';
import {submissionJob,submissionList} from './submission-store.js';
import {recoverSubmissions,startSubmission} from './submission-worker.js';
import {registerReminderEvents,setReminderAccount,handleReminder} from './reminders.js';

const site='https://student.banxuebang.com';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const SESSION='studentSession';
const SESSION_STATE='studentSessionState';
const sweep='submissionRecovery';
const claimed=new Set();
let bootstrapTab,bootstrapId,saveChain=Promise.resolve();

function saveSession(session,rejectedToken) {
  const save=async()=>{
    const state=await chrome.storage.session.get([SESSION,SESSION_STATE]);
    const previous=state[SESSION], blocked=state[SESSION_STATE];
    if(rejectedToken && previous?.token!==rejectedToken) return false;
    if(session && blocked?.token===session.token) return false;
    if(session) {
      if(JSON.stringify(previous)!==JSON.stringify(session))await chrome.storage.session.set({[SESSION]:session});
      if(blocked)await chrome.storage.session.remove(SESSION_STATE);
    } else {
      if(rejectedToken || !blocked)await chrome.storage.session.set({[SESSION_STATE]:rejectedToken?{token:rejectedToken}:{signedOut:true}});
      if(previous)await chrome.storage.session.remove(SESSION);
    }
    await setReminderAccount(session?.studentId ?? null);
    return true;
  };
  saveChain=saveChain.then(save,save);return saveChain;
}
async function capture(tabId) {
  const [{result}]=await chrome.scripting.executeScript({target:{tabId},func:readStudentSession});
  return result;
}
async function hydrate(windowId) {
  // Restore a pre-existing site login once when Chrome's memory cache is empty.
  let mine;
  try {
    const options={url:site+'/',active:false};
    if(Number.isInteger(windowId)&&windowId>=0) options.windowId=windowId;
    mine=await chrome.tabs.create(options);bootstrapId=mine.id;
    const deadline=Date.now()+12000;
    while(Date.now()<deadline){
      const tab=await chrome.tabs.get(mine.id);
      if(tab.status==='complete'&&tab.url?.startsWith(site+'/')){
        const session=await capture(mine.id);
        if(session?.ready){if(await saveSession(session))return session;break;}
        if(!session&&new URL(tab.url).pathname==='/login') break;
      }
      await pause(160);
    }
    throw Error('LOGIN');
  } finally {
    if(mine) {
      const tab=await chrome.tabs.get(mine.id).catch(()=>null);
      if(tab&&!claimed.has(mine.id)&&!tab.active&&(tab.pendingUrl||tab.url)?.startsWith(site+'/')) await chrome.tabs.remove(mine.id).catch(()=>{});
      claimed.delete(mine.id);bootstrapId=undefined;
    }
  }
}
chrome.tabs.onActivated.addListener(({tabId})=>{if(tabId===bootstrapId)claimed.add(tabId);});
async function getSession(windowId,{bootstrap=true}={}) {
  // If a portal is open, respect sign-out or a switch of student/term immediately.
  const tabs=(await chrome.tabs.query({url:site+'/*'})).filter(t=>!t.discarded&&t.id!==bootstrapId)
    .sort((a,b)=>Number(b.active)-Number(a.active));
  let sawPortal=false;
  for(const t of tabs) {
    let s;
    try{s=await capture(t.id);}catch{continue}
    sawPortal=true;
    if(!s){await saveSession(null);throw Error('LOGIN');}
    if(s.ready){if(await saveSession(s))return s;throw Error('LOGIN');}
  }
  if(sawPortal)throw Error('课程列表仍在加载，请稍后刷新。');
  await saveChain.catch(()=>{});
  const state=await chrome.storage.session.get([SESSION,SESSION_STATE]);
  if(state[SESSION]?.ready) return state[SESSION];
  if(!bootstrap || state[SESSION_STATE])throw Error('LOGIN');
  if(!bootstrapTab)bootstrapTab=hydrate(windowId).finally(()=>{bootstrapTab=null});
  return bootstrapTab;
}
async function pending(ctx) {
  const rows=[],missed=[],todo=[...ctx.subjects];
  async function collect(){while(todo.length){
    const course=todo.shift();
    try{rows.push(...(await courseWork(ctx,course,true)).rows);}
    catch(e){if(e.message==='LOGIN')throw e;missed.push(course.name);}
  }}
  await Promise.all(Array.from({length:Math.min(3,todo.length)},collect));
  rows.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
  return {rows,missed,subjects:ctx.subjects,studentId:ctx.studentId};
}
async function dispatch(msg) {
  const ctx=await getSession(msg.windowId,{bootstrap:!['submissionDetails','submitStart','submissionJobs','submissionVerify'].includes(msg.action)});
  try { return await handle(msg,ctx); }
  catch(e) {
    if(e.message==='LOGIN') await saveSession(null,ctx.token);
    throw e;
  }
}
async function handle(msg,ctx) {
  const session=()=>getSession(msg.windowId,{bootstrap:false});
  if(msg.action==='day') return {day:await fetchSchedule({...ctx,get:path=>officialGet(ctx,path)},msg.date),name:ctx.name,school:ctx.school};
  if(msg.action==='subjects') return ctx.subjects;
  if(msg.action==='recent'){
    const subject=ctx.subjects.find(s=>s.id===msg.course&&s.classId===msg.classId);
    if(!subject)throw Error('请重新选择课程。');
    return courseWork(ctx,subject,false,Math.max(1,Number(msg.page)||1));
  }
  if(msg.action==='pending') return pending(ctx);
  if(msg.action==='reminders') return handleReminder(ctx.studentId,msg);
  if(msg.action==='submissionDetails') return getSubmissionDetails(msg.item,session);
  if(msg.action==='submitStart') {
    const job=await submissionJob(msg.jobId);
    if(!job||ctx.studentId!==job.item.studentId) throw Error('没有找到本账号的提交。');
    void startSubmission(job.id,getSession).catch(console.error);
    return {id:job.id};
  }
  if(msg.action==='submissionVerify') {
    const job=await submissionJob(msg.jobId);
    if(!job||ctx.studentId!==job.item.studentId)throw Error('没有找到本账号的提交。');
    if(job.status==='unknown')await startSubmission(job.id,getSession);
    const latest=await submissionJob(job.id);
    return {status:latest.status,receipt:latest.receipt,message:latest.message};
  }
  if(msg.action==='submissionJobs') {
    const jobs=(await submissionList(ctx.studentId)).sort((a,b)=>b.createdAt-a.createdAt);
    for(const j of jobs.filter(j=>j.status==='queued'))void startSubmission(j.id,getSession).catch(console.error);
    return jobs.slice(0,30).map(({id,item,status,message,updatedAt,files,receipt})=>({id,item,status,message,updatedAt,files,receipt}));
  }
  throw Error('未知操作');
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.id!==chrome.runtime.id) return;
  if(msg.action==='portalSessionChanged'&&sender.tab?.id&&sender.frameId===0&&sender.origin===site){
    capture(sender.tab.id).then(saveSession).then(()=>reply(true),()=>reply(false));return true;
  }
  if(sender.url!==chrome.runtime.getURL('popup.html')) return;
  dispatch(msg).then(value=>reply({value}),e=>reply({error:e.message}));
  return true;
});

registerReminderEvents();
async function initialize() {
  await chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
  await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  if(!(await chrome.alarms.get(sweep)))await chrome.alarms.create(sweep,{periodInMinutes:2});
  await recoverSubmissions(getSession,true);
}
chrome.runtime.onInstalled.addListener(async details=>{
  await initialize();
  if(details.reason==='install') await chrome.tabs.create({url:chrome.runtime.getURL('welcome.html')});
});
chrome.runtime.onStartup.addListener(initialize);
chrome.alarms.onAlarm.addListener(a=>{if(a.name===sweep)void recoverSubmissions(getSession,true);});
