// The official student uploader and StudentSubmit drawer use these same-origin endpoints.
const origin = 'https://student.banxuebang.com';
const enc = encodeURIComponent;
const active = new Set();
const same = (a, b) => a != null && b != null && String(a) === String(b);

async function sessionFor(item, getSession) {
  const session = await getSession();
  if (!session?.token) throw Error('请先登录伴学邦学生端。');
  if (!item.id || !same(session.studentId,item.studentId) || !same(session.termId,item.termId) ||
      !session.subjects?.some(s=>same(s.id,item.courseId) && same(s.classId,item.classId))) {
    throw Error('账号、学期或课程已变化，请刷新待交列表。');
  }
  return session;
}

function request(session,path,options={}) {
  const {headers, ...init} = options;
  return fetch(origin+path,{
    cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(25000),
    ...init,
    headers:{Authorization:'Bearer '+session.token, VERSION:'CLOUDRISE', deviceType:'web', ...headers}
  });
}

function responseError(response) {
  return [401,403,208].includes(response.status)
    ? Error('登录状态已失效，请重新登录伴学邦。')
    : Error('伴学邦请求失败（'+response.status+'）。');
}

function accepted(response) {
  if (!response.ok || response.status===208) throw responseError(response);
}

async function read(session,path) {
  const res=await request(session,path);
  accepted(res);
  const body=await res.json();
  if (!same(body?.code,0)) throw Error('伴学邦未能返回最新作业状态。');
  return body.data;
}

function historyFor(item,session) {
  return read(session,'/gateway/bxb/student/activity/'+enc(item.id)+'/activity-work-correct/list?'+
    new URLSearchParams({studentId:item.studentId}));
}

function dueTime(value) {
  // The student portal supplies unzoned wall-clock dates in China Standard Time.
  const text=String(value ?? '');
  const local=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text);
  return Date.parse(local ? text.replace(' ','T')+'+08:00' : text);
}

async function inspect(item,session) {
  const prefix='/gateway/bxb/student/'+enc(item.studentId);
  const [pending,detail,history]=await Promise.all([
    read(session,prefix+'/course/'+enc(item.courseId)+'/un-submit-homework?'+
      new URLSearchParams({leamTermIds:item.termId,classId:item.classId})),
    read(session,prefix+'/activity/'+enc(item.id)+'/detail'),
    historyFor(item,session)
  ]);
  if (!Array.isArray(pending) || !pending.some(row=>same(row.id,item.id))) {
    throw Error('这项作业已不在待交列表，请刷新查看最新记录。');
  }
  if (!same(detail?.id,item.id) || !same(detail?.courseId,item.courseId) || !same(detail?.classId,item.classId)) {
    throw Error('这份作业与所选课程不符，请刷新待交列表。');
  }
  if (detail.scoreCategory!==0 || detail.homeworkType===1) throw Error('这项活动不支持在线交附件。');
  if (!Array.isArray(history) || history.some(row=>row?.id==null)) throw Error('无法核对提交记录。');
  const isCorrection=history.length>0;
  if (isCorrection) {
    if (detail.correction!==1 || history.at(-1).lastJudge?.needCorrect!==1) {
      throw Error('这份作业已有提交记录，当前没有待交订正。');
    }
  } else {
    const deadline=dueTime(detail.endTime);
    if (!Number.isFinite(deadline)) throw Error('无法核对这份作业的截止时间。');
    const days=detail.activityTask?.supplementType;
    if (Date.now()>=deadline && !(detail.activityTask?.supplement===1 &&
        (days===0 || (Number.isFinite(days) && days>0 && Date.now()<=deadline+days*86400000)))) {
      throw Error('已过截止时间，当前不允许补交。');
    }
  }
  return {
    title:String(detail.activityName || item.title || '作业'), course:String(item.course || ''),
    due:String(detail.endTime || ''),requirements:String(detail.activityContent || ''),
    attachments:(detail.fileList || []).map(f=>({name:String(f.fileName || f.name || '教师附件')})),
    isCorrection,canSubmit:true,historyKey:JSON.stringify(history.map(r=>String(r.id)))
  };
}

export async function getSubmissionDetails(item,getSession) {
  return inspect(item,await sessionFor(item,getSession));
}

function categoryFor(extension) {
  const ext=String(extension || '').replace(/^\./,'').toLowerCase();
  if (['png','jpg','jpeg'].includes(ext)) return 1;
  return ext==='mp4' ? 2 : 4;
}

async function uploadFile(item,file,session) {
  const data=new FormData();
  data.append('file',file,file.name);
  const res=await request(session,'/gateway/filesystem/file/simpleupload/'+enc(item.studentId),{
    method:'POST',body:data,signal:AbortSignal.timeout(300000)
  });
  accepted(res);
  const uploaded=(await res.json())?.result;
  if (!uploaded?.id) throw Error('官网未接受此附件。');
  const update=await request(session,'/gateway/filesystem/file/update/'+enc(uploaded.id));
  accepted(update);
  // Some filesystem deployments acknowledge activation with an empty body.
  const reply=(await update.text()).trim();
  if (reply.startsWith('{')) {
    const meta=JSON.parse(reply);
    if ((meta.code!=null && !same(meta.code,0)) || meta.result===false) throw Error('官网未能确认附件。');
  } else if (/^<|失败|error|^false$/i.test(reply)) throw Error('官网未能确认附件。');
  const name=uploaded.filename || file.name;
  return {fileId:uploaded.id,category:categoryFor(uploaded.ext),name,fileName:name,
    fileExt:uploaded.ext,fileType:uploaded.contenttype,fileLength:uploaded.timelength,
    fileSize:uploaded.filesize ?? file.size,creatorId:uploaded.userid,createTime:uploaded.uploaddate};
}

function findReceipt(history,fileIds) {
  const expected=fileIds.map(String).sort();
  if (!expected.length || !Array.isArray(history)) return null;
  for (const row of history) {
    const files=row?.fileList;
    if (!Array.isArray(files) || files.length!==expected.length) continue;
    const actual=files.map(f=>String(f.fileId ?? '')).sort();
    if (actual.every((value,i)=>value===expected[i])) {
      return {id:String(row.id ?? ''),submittedAt:String(row.createTime || ''),source:'history',
        fileNames:files.map(f=>String(f.fileName || f.name || '附件'))};
    }
  }
  return null;
}

export async function reconcileSubmission({item,fileIds,getSession}) {
  if (!Array.isArray(fileIds) || !fileIds.length) return null;
  const session=await sessionFor(item,getSession);
  return findReceipt(await historyFor(item,session),fileIds);
}

async function sendReceipt(item,files,session,isCorrection) {
  const res=await request(session,'/gateway/bxb/activityUser/receipt',{
    method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:null,activityId:item.id,childrenId:item.studentId,classId:item.classId,
      remark:'',isCorrectWork:isCorrection ? 1 : 0,fileList:files})
  });
  if (!res.ok || res.status===208) {
    const e=responseError(res);
    e.rejected=[400,401,403,404,405,413,415,422,208].includes(res.status);
    throw e;
  }
  const reply=await res.json();
  if (reply?.code===undefined || reply.code===null) throw Error('缺少官网回执。');
  if (!same(reply.code,0)) {
    const e=Error(String(reply.msg || reply.message || '官网未接受此次提交。').slice(0,240));
    e.rejected=true;
    throw e;
  }
  return {id:String(reply.data?.id ?? ''),submittedAt:String(reply.data?.createTime || ''),
    fileNames:files.map(f=>f.fileName),source:'response'};
}

export async function submitAssignment({item,files,getSession,onProgress}) {
  if (!Array.isArray(files) || !files.length || files.some(f=>!(f instanceof Blob) || !f.name)) {
    throw Error('请先把要交的文件拖到这条作业上。');
  }
  const key=JSON.stringify([item.studentId,item.termId,item.courseId,item.classId,item.id].map(String));
  if (active.has(key)) throw Error('这份作业正在提交，请等待回执。');
  active.add(key);
  try {
    let session=await sessionFor(item,getSession);
    const first=await inspect(item,session);
    if (item.expectedHistoryKey != null && item.expectedHistoryKey!==first.historyKey) {
      throw Error('确认后作业记录已更新，请刷新并重新核对。');
    }
    const uploaded=[];
    for (const file of files) {
      await onProgress('uploading','上传 '+(uploaded.length+1)+' / '+files.length+' · '+file.name);
      try { uploaded.push(await uploadFile(item,file,session)); }
      catch (e) { throw Error('附件未全部上传，作业尚未提交。失败文件：'+file.name+'。'+e.message); }
    }
    session=await sessionFor(item,getSession);
    const latest=await inspect(item,session);
    if (latest.historyKey!==first.historyKey || latest.isCorrection!==first.isCorrection) {
      throw Error('上传期间作业记录已变化，请刷新核对。');
    }
    const fileIds=uploaded.map(f=>String(f.fileId));
    await onProgress('submitting','正在向官网提交',{fileIds});
    let ack;
    try { ack=await sendReceipt(item,uploaded,session,latest.isCorrection); }
    catch (e) {
      let recovered;
      try { recovered=findReceipt(await historyFor(item,session),fileIds); } catch { /* The acknowledgement remains unavailable. */ }
      if (recovered) return recovered;
      if (e.rejected) {
        e.unknown=false;
        throw e;
      }
      const unknown=Error('尚未收到官网回执，请核对提交记录后再操作。');
      unknown.unknown=true;
      throw unknown;
    }
    try { return findReceipt(await historyFor(item,session),fileIds) || ack; }
    catch { return ack; } // A code=0 response is itself an official acknowledgement.
  } finally {
    active.delete(key);
  }
}
