// Both the panel and service worker use the extension origin's IndexedDB.
// Files and the user's confirmation enter the queue in one transaction.
let opening;
function database() {
  if(!opening) opening=new Promise((resolve,reject)=>{
    const req=indexedDB.open('kejian-submissions',1);
    req.onupgradeneeded=()=>{
      const db=req.result, jobs=db.createObjectStore('jobs',{keyPath:'id'});
      jobs.createIndex('byTask','task');jobs.createIndex('byStudent','item.studentId');
      db.createObjectStore('files');
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>{opening=null;reject(req.error)};
  });
  return opening;
}
function finished(tx) {
  return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('保存失败'));tx.onerror=()=>{};});
}
function read(req) {
  return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
}
export async function queueSubmission(item,files,windowId) {
  if(!Array.isArray(files)||!files.length||files.some(f=>!(f instanceof File))) throw Error('请选择要交的文件。');
  const db=await database(), tx=db.transaction(['jobs','files'],'readwrite'), done=finished(tx);
  const jobs=tx.objectStore('jobs');
  const task=JSON.stringify([item.studentId,item.termId,item.courseId,item.classId,item.id]);
  const old=await read(jobs.index('byTask').getAll(task));
  if(old.some(j=>['queued','uploading','submitting','unknown'].includes(j.status))) {
    await done;throw Error('这份作业已有提交记录，请先查看下方的提交状态。');
  }
  if(item.expectedHistoryKey!=null && old.some(j=>j.status==='success'&&j.item.expectedHistoryKey===item.expectedHistoryKey)) {
    await done;throw Error('这次作业已有成功回执，请查看下方的提交记录。');
  }
  const id=crypto.randomUUID(),now=Date.now();
  jobs.add({id,task,item,windowId,status:'queued',message:'等待上传',createdAt:now,updatedAt:now,files:files.map(f=>({name:f.name,size:f.size}))});
  tx.objectStore('files').put(files,id);
  await done;return id;
}
export async function submissionJob(id) {
  const db=await database();return read(db.transaction('jobs').objectStore('jobs').get(id));
}
export async function submissionFiles(id) {
  const db=await database();return read(db.transaction('files').objectStore('files').get(id));
}
export async function submissionList(studentId) {
  const db=await database();const store=db.transaction('jobs').objectStore('jobs');
  return read(studentId==null?store.getAll():store.index('byStudent').getAll(studentId));
}
export async function updateJob(id,changes,releaseFiles=false) {
  const db=await database(),tx=db.transaction(['jobs','files'],'readwrite'),done=finished(tx);
  const store=tx.objectStore('jobs'),job=await read(store.get(id));
  if(job) store.put({...job,...changes,updatedAt:Date.now()});
  if(releaseFiles) tx.objectStore('files').delete(id);
  await done;
}
export async function pruneReceipts() {
  const stale=(await submissionList()).filter(j=>['success','failed'].includes(j.status)&&j.updatedAt<Date.now()-30*86400000);
  if(!stale.length) return;
  const db=await database(),tx=db.transaction(['jobs','files'],'readwrite'),done=finished(tx);
  for(const j of stale){tx.objectStore('jobs').delete(j.id);tx.objectStore('files').delete(j.id);}
  await done;
}
