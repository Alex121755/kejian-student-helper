const origin = 'https://student.banxuebang.com';
export async function officialGet(ctx,path) {
  const url = new URL(path,origin);
  if(url.origin!==origin || !url.pathname.startsWith('/gateway/')) throw Error('官网请求地址无效。');
  const res=await fetch(url,{headers:{Authorization:'Bearer '+ctx.token,VERSION:'CLOUDRISE',deviceType:'web'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if ([401,403,208].includes(res.status)) throw Error('LOGIN');
  if (!res.ok) throw Error('伴学邦暂时无法读取（'+res.status+'）');
  const body=await res.json();
  if ([401,403].includes(Number(body.code))) throw Error('LOGIN');
  if (Number(body.code)!==0) throw Error('伴学邦未返回所请求的数据。');
  return body.data;
}
export async function courseWork(ctx,subject,pending,page=1) {
  const query=new URLSearchParams({leamTermIds:ctx.termId,classId:subject.classId});
  if (!pending) {query.set('size','15');query.set('page',String(page));}
  const path='/gateway/bxb/student/'+encodeURIComponent(ctx.studentId)+'/course/'+encodeURIComponent(subject.id)+'/'+(pending?'un-submit-homework':'page-query-homework');
  const data=await officialGet(ctx,path+'?'+query);
  const rows=pending?data:data?.aaData;
  if (!Array.isArray(rows)) throw Error('作业数据格式已发生变化。');
  return {total:pending?rows.length:Number(data.iTotalRecords),rows:rows.filter(v=>v.id).map(v=>({
    id:v.id,studentId:ctx.studentId,courseId:subject.id,classId:subject.classId,termId:ctx.termId,title:v.activityName||'未命名作业',course:subject.name,due:v.endTime||'',type:v.scoreTypeName||''
  }))};
}
