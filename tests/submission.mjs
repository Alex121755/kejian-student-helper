import assert from 'node:assert/strict';
import {getSubmissionDetails,submitAssignment,reconcileSubmission} from '../extension/submission-api.js';
const item={studentId:'student',id:'work',courseId:'course',classId:'class',termId:'term',course:'示例课'};
const session={studentId:item.studentId,termId:item.termId,subjects:[{id:item.courseId,classId:item.classId}],token:'sample'};
const normal={id:item.id,courseId:item.courseId,classId:item.classId,scoreCategory:0,homeworkType:0,
  activityName:'练习',activityContent:'请交 PDF',endTime:'2099-01-01 10:00:00',activityTask:{supplement:0},fileList:[{fileName:'说明.pdf'}]};
const files=['一.pdf','二.png'].map(name=>new File(['mock'],name));
const original=globalThis.fetch;
function fixture(opts={}) {
  let reads=0,sessions=0,uploads=0,activated=0,puts=0,form,history=structuredClone(opts.history || []);
  const progress=[];const failUnknown=()=>{throw Error('connection interrupted');};
  const ok=payload=>Response.json(payload);
  let captured;
  globalThis.fetch=async (url,init)=>{
    const target=new URL(url);const p=target.pathname, verb=init.method || 'GET';
    assert.equal(target.origin,'https://student.banxuebang.com');assert.equal(init.headers.Authorization,'Bearer sample');
    if (p.includes('un-submit-homework')) {reads++;return ok({code:0,data:opts.closed && reads>=opts.closed ? [] : [{id:item.id}]});}
    if (p.endsWith('/detail')) return ok({code:0,data:{...normal,...opts.detail}});
    if (p.includes('activity-work-correct/list')) return ok({code:0,data:history});
    if (p.includes('simpleupload')) {
      assert.equal(verb,'POST');uploads++;
      if (opts.failFile===uploads) return ok({result:'上传失败'});
      const f=init.body.get('file');
      assert(f instanceof Blob);assert.equal(f.name,files[uploads-1].name);
      return ok({result:{id:'id-'+uploads,filename:f.name,ext:f.name.split('.').at(-1),contenttype:'',filesize:f.size}});
    }
    if (p.includes('/file/update/')) {activated++;return new Response('');}
    if (p.endsWith('/activityUser/receipt')) {
      puts++;assert.equal(verb,'PUT');assert.deepEqual(progress.at(-1),['submitting','正在向官网提交',{fileIds:['id-1','id-2']}]);
      form=JSON.parse(init.body);
      assert.equal(form.activityId,item.id);assert.equal(form.classId,item.classId);assert.equal(form.childrenId,item.studentId);
      assert.deepEqual(form.fileList.map(f=>f.category),[4,1]);
      captured={id:'receipt',createTime:'2030-04-20 09:30',fileList:structuredClone(form.fileList)};
      if (!opts.missing && !opts.reject) history.push(captured);
      if (opts.unknown) failUnknown();
      return ok(opts.reject ? {code:1,msg:'不允许提交'} : {code:0});
    }
    throw Error('Unexpected endpoint '+p);
  };
  const getSession=async()=>{
    sessions++;
    return sessions===2 && opts.switchUser ? {...session,studentId:'other'}:session;
  };
  return {args:{item,files,getSession,onProgress:async(...a)=>{progress.push(a);if(opts.stopProgress && a[0]==='submitting')throw Error('persist failed');}},
    get result(){return {reads,uploads,activated,puts,progress,form}},capture:()=>history.push(captured)};
}
try {
  let f=fixture(); const details=await getSubmissionDetails(item,f.args.getSession);
  assert.equal(details.requirements,'请交 PDF'); assert.deepEqual(details.attachments,[{name:'说明.pdf'}]);assert.equal(f.result.uploads,0);
  f=fixture(); const r=await submitAssignment(f.args);
  assert.equal(r.source,'history');assert.equal(r.id,'receipt');assert.equal(f.result.form.isCorrectWork,0);
  f=fixture({missing:true});assert.equal((await submitAssignment(f.args)).source,'response');
  f=fixture({unknown:true});assert.equal((await submitAssignment(f.args)).source,'history');assert.equal(f.result.puts,1);
  f=fixture({unknown:true,missing:true});await assert.rejects(submitAssignment(f.args),e=>e.unknown===true);
  assert.equal(await reconcileSubmission({...f.args,fileIds:['wrong']}),null);f.capture();
  assert.equal((await reconcileSubmission({...f.args,fileIds:['id-2','id-1']})).id,'receipt');
  assert.equal(f.result.puts,1);
  f=fixture({reject:true});await assert.rejects(submitAssignment(f.args),e=>/不允许/.test(e.message) && !e.unknown);
  f=fixture({failFile:2});await assert.rejects(submitAssignment(f.args),/未全部上传.*二.png/);assert.equal(f.result.puts,0);
  f=fixture({closed:1});await assert.rejects(submitAssignment(f.args),/待交列表/);assert.equal(f.result.uploads,0);
  f=fixture({closed:2});await assert.rejects(submitAssignment(f.args),/待交列表/);assert.equal(f.result.puts,0);
  f=fixture({detail:{homeworkType:1}});await assert.rejects(submitAssignment(f.args),/不支持/);assert.equal(f.result.uploads,0);
  f=fixture({detail:{endTime:'2020-01-01 10:00:00',activityTask:{supplement:1,supplementType:2}}});
  await assert.rejects(submitAssignment(f.args),/截止/);assert.equal(f.result.uploads,0);
  f=fixture({detail:{endTime:'2020-01-01 10:00:00',activityTask:{supplement:1,supplementType:0}}});
  assert.equal((await submitAssignment(f.args)).source,'history');
  f=fixture({history:[{id:'old',lastJudge:{needCorrect:1}}],detail:{correction:1}});
  assert.equal((await submitAssignment(f.args)).id,'receipt');assert.equal(f.result.form.isCorrectWork,1);
  f=fixture({history:[{id:'old'}]});await assert.rejects(submitAssignment(f.args),/已.*提交/);assert.equal(f.result.uploads,0);
  f=fixture({switchUser:true});await assert.rejects(submitAssignment(f.args),/变化/);assert.equal(f.result.puts,0);
  f=fixture({stopProgress:true});await assert.rejects(submitAssignment(f.args),/persist failed/);assert.equal(f.result.puts,0);
  f=fixture();const inFlight=submitAssignment(f.args);await assert.rejects(submitAssignment(f.args),/正在提交/);await inFlight;
  assert.equal(f.result.puts,1);
  console.log('Submission adapter verified: preview, first submission, late/correction rules, partial upload, account/state changes, duplicate clicks, rejection, unknown reply and receipt reconciliation.');
} finally {globalThis.fetch=original;}
