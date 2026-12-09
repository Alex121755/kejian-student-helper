import assert from 'node:assert/strict';
const state={},alarms=new Map(),notices=new Map(),listeners={};
const event=type=>({addListener:fn=>listeners[type]=fn});
let calls=0, failDelivery=false;
global.chrome={
  extension:{inIncognitoContext:false},
  storage:{local:{get:async k=>structuredClone({[k]:state[k]}),set:async v=>Object.assign(state,structuredClone(v))}},
  alarms:{get:async k=>alarms.get(k),create:async(k,v)=>alarms.set(k,{name:k,scheduledTime:v.when}),clear:async k=>alarms.delete(k),onAlarm:event('alarm')},
  runtime:{getURL:k=>'extension://id/'+k,onStartup:event('startup'),onInstalled:event('install')},
  notifications:{
    getAll:cb=>cb(Object.fromEntries(notices)),
    clear:(id,cb)=>cb(notices.delete(id)),
    create:(id,opts,cb)=>{if(failDelivery){chrome.runtime.lastError={message:'denied'};cb();delete chrome.runtime.lastError;}else{calls++;notices.set(id,opts);cb(id)}},
    getPermissionLevel:cb=>cb('granted')
  }
};
const engine=await import('../extension/reminders.js');
const {setReminderAccount:set,handleReminder:req,registerReminderEvents:register}=engine;
const ts=s=>Date.parse('2030-05-'+s+':00+08:00');
let now=ts('01T12:00');Date.now=()=>now;
const input={kind:'Quiz',title:'练习测验',course:'示例课程',date:'2030-05-04',time:'09:00',policy:'evening'};
const a=m=>req('a',m),b=m=>req('b',m);
const tick=()=>a({op:'list'});
register();await set('a');
let row=(await a({op:'save',item:input})).rows[0];
assert.equal([...alarms.values()][0].scheduledTime,ts('03T20:00'));
await assert.rejects(a({op:'save',id:row.id,revision:0,item:input}),/其他窗口/);
await assert.rejects(a({op:'save',item:{...input,date:'2030-02-31'}}),/日期/);
row=(await a({op:'save',id:row.id,revision:row.revision,item:{...input,policy:'halfHour'}})).rows[0];
assert.equal([...alarms.values()][0].scheduledTime,ts('04T08:30'));
await set('b');assert.equal(alarms.size,0);
assert.deepEqual((await b({op:'list'})).rows,[]);await assert.rejects(a({op:'list'}),/切换/);
await set('a');assert.equal(alarms.size,1);
now=ts('04T08:45');alarms.clear();listeners.startup();await tick();assert.equal(calls,1);assert.equal(alarms.size,0);
listeners.alarm({name:'planner.notify'});await tick();assert.equal(calls,1);
row=(await a({op:'done',id:row.id,revision:row.revision,done:true})).rows[0];assert(row.done);assert.equal(notices.size,0);
row=(await a({op:'done',id:row.id,revision:row.revision,done:false})).rows[0];assert(!row.done);assert.equal(calls,1);
await a({op:'remove',id:row.id,revision:row.revision});assert.deepEqual((await tick()).rows,[]);
now=ts('01T12:00');const later=(await a({op:'save',item:{...input,time:'',policy:'morning'}})).rows[0];assert.equal([...alarms.values()][0].scheduledTime,ts('04T07:00'));
now=ts('04T07:05');failDelivery=true;listeners.alarm({name:'planner.notify'});await tick();assert.equal([...alarms.values()][0].scheduledTime,ts('04T07:20'));failDelivery=false;now=ts('04T07:20');listeners.alarm({name:'planner.notify'});await tick();assert.equal(calls,2);
await set(null);assert.equal(notices.size,0);await assert.rejects(a({op:'list'}),/切换/);await set('a');assert.equal((await tick()).rows[0].id,later.id);
const concurrent=await Promise.all([a({op:'save',item:{...input,title:'A',policy:'none'}}),a({op:'save',item:{...input,title:'B',policy:'none'}})]);assert.equal((await tick()).rows.length,3);
console.log('Passed planner CRUD, revisions, validation, concurrent edits, account isolation, logout, Shanghai schedules, missed alarms, duplicate events and retries.');
