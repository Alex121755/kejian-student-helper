// Keep each student's planner on this device. Incognito and regular workers have
// separate schedules even on Chromium versions that share extension storage.
const space = chrome.extension.inIncognitoContext ? 'planner.private.' : 'planner.';
const accountKey = space + 'active';
const alarmName = space + 'notify';
const recordKey = student => space + 'student.' + encodeURIComponent(student);
const policies = new Set(['none','evening','morning','start','halfHour']);
const kinds = new Set(['Quiz','考试','其他']);
let chain = Promise.resolve();

function serial(fn) {
  const result = chain.then(fn);
  chain = result.catch(() => {});
  return result;
}
async function get(key, fallback) {
  return (await chrome.storage.local.get(key))[key] ?? fallback;
}
const put = (key,value) => chrome.storage.local.set({[key]:value});
const noticeId = row => space + row.id;

// Chrome added promise signatures for notifications in v116. The extension
// also runs on earlier MV3 versions, which use the callback form.
function notification(method,...args) {
  return new Promise((resolve,reject)=>chrome.notifications[method](...args,value=>{
    const error = chrome.runtime.lastError;
    if (error) reject(Error(error.message)); else resolve(value);
  }));
}
function fields(value) {
  const {kind, date, time = '', policy} = value || {};
  const title = String(value?.title || '').trim(), course = String(value?.course || '').trim();
  if (!kinds.has(kind) || !title || title.length > 100 || course.length > 80) throw Error('请填写事项名称并选择类型。');
  const day = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+day) || day.toISOString().slice(0,10) !== date) throw Error('请选择有效日期。');
  if (time !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('请填写有效时间。');
  if (!policies.has(policy) || (!time && ['start','halfHour'].includes(policy))) throw Error('请选择有效提醒时间。');
  return {kind,date,time,policy,title,course};
}

function notifyTime(row) {
  const day = Date.parse(row.date + 'T00:00:00+08:00');
  if (row.policy === 'none') return null;
  if (row.policy === 'evening') return day - 4*3600000;
  if (row.policy === 'morning') return day + 7*3600000;
  const start = Date.parse(row.date + 'T' + row.time + ':00+08:00');
  return start - (row.policy === 'halfHour' ? 1800000 : 0);
}
function alreadyEnded(row) {
  const end = Date.parse(row.date + 'T' + (row.time || '23:59') + ':59+08:00');
  return Date.now() > end;
}

async function reconcile() {
  const student = await get(accountKey, null);
  const rows = student ? await get(recordKey(student), []) : [];
  let next = Infinity, changed = false;
  const now = Date.now();
  for (const row of rows) {
    if (row.done || row.delivered || row.policy === 'none') continue;
    const when = notifyTime(row);
    if (when > now) { next = Math.min(next, when); continue; }
    try {
      const existing = await notification('getAll');
      const key = noticeId(row);
      if (!Object.prototype.hasOwnProperty.call(existing,key)) {
        await notification('create',key, {
          type:'basic', iconUrl:chrome.runtime.getURL('icons/128.png'),
          title:row.kind + ' · ' + row.title,
          message:[row.date + (row.time ? ' ' + row.time : ' 全天'), row.course].filter(Boolean).join(' · ')
        });
      }
      row.delivered = true;
      changed = true;
    } catch {
      next = Math.min(next,now + 15*60000);
    }
  }
  if (changed) await put(recordKey(student), rows);
  const alarm = await chrome.alarms.get(alarmName);
  if (!Number.isFinite(next)) {
    if (alarm) await chrome.alarms.clear(alarmName);
  } else if (!alarm || Math.abs(next - alarm.scheduledTime) > 1000) {
    await chrome.alarms.create(alarmName,{when:next});
  }
}
export function registerReminderEvents() {
  const wake = () => { void serial(reconcile).catch(()=>{}); };
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === alarmName) wake(); });
  chrome.runtime.onStartup.addListener(wake);
  chrome.runtime.onInstalled.addListener(wake);
  wake();
}
export function setReminderAccount(id) {
  const student = id == null ? null : String(id);
  return serial(async()=>{
    if (await get(accountKey,null) === student) return;
    await put(accountKey,student);
    const notices = Object.keys(await notification('getAll').catch(()=>({})));
    await Promise.all(notices.filter(k=>k.startsWith(space) && /^[a-f0-9-]{36}$/.test(k.slice(space.length))).map(k=>notification('clear',k).catch(()=>{})));
    await reconcile();
  });
}
export function handleReminder(id,msg) {
  return serial(async()=>{
    if (id == null || !String(id)) throw Error('LOGIN');
    const student = String(id), key = recordKey(student);
    if (await get(accountKey,null) !== student || (msg.expectedStudentId != null && String(msg.expectedStudentId) !== student)) {
      throw Error('账号已切换，请刷新提醒。');
    }
    let rows = await get(key,[]);
    const old = msg.id && rows.find(r=>r.id === msg.id);
    if (msg.op !== 'list') {
      if (msg.id && !old) throw Error('事项已删除，请刷新提醒。');
      if (old && msg.revision !== old.revision) throw Error('事项已在其他窗口变更，请刷新提醒。');
      if (msg.op === 'save') {
        const data = fields(msg.item);
        const row = old || {id:crypto.randomUUID(), done:false, revision:0};
        const reschedule = !old || (notifyTime(row) !== notifyTime(data)) || row.policy !== data.policy;
        Object.assign(row,data,{revision:row.revision + 1});
        if (reschedule) row.delivered = alreadyEnded(row);
        if (!old) rows.push(row);
      } else if (msg.op === 'done' && old && typeof msg.done === 'boolean') {
        old.done = msg.done;
        old.revision++;
      } else if (msg.op === 'remove' && old) {
        rows = rows.filter(r=>r.id !== old.id);
      } else throw Error('无效的提醒操作。');
      await put(key,rows);
      if (old) await notification('clear',noticeId(old)).catch(()=>{});
      await reconcile();
    }
    const permission = await notification('getPermissionLevel').catch(()=>'unknown');
    return {studentId:student,rows:rows.map(({delivered,...publicFields})=>publicFields),permission};
  });
}
