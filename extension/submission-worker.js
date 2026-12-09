import {submitAssignment,reconcileSubmission} from './submission-api.js';
import {submissionList,submissionJob,submissionFiles,updateJob,pruneReceipts} from './submission-store.js';

const running=new Map();
export function startSubmission(id,getSession) {
  if(running.has(id)) return running.get(id);
  const work=processJob(id,getSession).finally(()=>running.delete(id));
  running.set(id,work);return work;
}
async function processJob(id,getSession) {
  const job=await submissionJob(id);
  if(!job || ['success','failed'].includes(job.status)) return;
  const session=async()=>{
    const s=await getSession(job.windowId,{bootstrap:false});
    if(s.studentId!==job.item.studentId || s.termId!==job.item.termId) throw Error('账号或学期已切换，请重新选择作业。');
    return s;
  };
  if(['submitting','unknown'].includes(job.status)) {
    // A worker restart or lost reply is never grounds for a second receipt request.
    let receipt;
    try {receipt=await reconcileSubmission({item:job.item,fileIds:job.fileIds||[],getSession:session});} catch {}
    if(receipt) await updateJob(id,{status:'success',message:'已核对官网提交记录。',receipt},true);
    else if(job.status!=='unknown') await updateJob(id,{status:'unknown',message:'提交回执尚未确认。请核对提交记录，避免重复提交。'},true);
    return;
  }
  if(job.status==='uploading') {
    await updateJob(id,{status:'failed',message:'附件上传中断，尚未提交作业。请重新选择文件。'},true);
    return;
  }
  let writeStarted=false;
  try {
    await session();
    const files=await submissionFiles(id);
    if(!files?.length) throw Error('待交文件已不可用，请重新选择。');
    await updateJob(id,{status:'uploading',message:'正在核对这份作业…'});
    const receipt=await submitAssignment({item:job.item,files,getSession:session,onProgress:async(status,message,extra={})=>{
      if(!['uploading','submitting'].includes(status)) throw Error('未知提交步骤');
      await updateJob(id,{status,message,...extra});
      if(status==='submitting') writeStarted=true;
    }});
    await updateJob(id,{status:'success',receipt,message:'伴学邦已接收这份作业。'},true);
  } catch(e) {
    const unknown=e.unknown===true || (writeStarted && !e.rejected && e.unknown!==false);
    await updateJob(id,{status:unknown?'unknown':'failed',message:unknown?'提交结果待核对。请查看官网回执，避免重复提交。':(e.message==='LOGIN'?'请重新登录后再交作业。':e.message)},true);
  }
}
export async function recoverSubmissions(getSession,includeUnknown=false) {
  const jobs=await submissionList();
  const active=jobs.filter(j=>['queued','uploading','submitting'].includes(j.status)||(includeUnknown&&j.status==='unknown'));
  await Promise.allSettled(active.map(j=>startSubmission(j.id,getSession)));
  await pruneReceipts();
}
