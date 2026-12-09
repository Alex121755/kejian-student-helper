// Runs inside the isolated world of the official student page.
export function readStudentSession() {
  if (location.origin !== 'https://student.banxuebang.com') return null;
  const parse = key => JSON.parse(localStorage.getItem(key) || 'null');
  const student = parse('userInfo'), token = parse('tokens')?.access_token;
  if (!student?.id || !token) return null;
  const termId = localStorage.getItem('currTermId'), subjects = parse('subjectList');
  return {
    studentId:student.id, token, termId, ready:Array.isArray(subjects) && !!termId,
    campusId:parse('curClass')?.campusId || student.campusId,
    school:student.campusName || student.schoolName || '',name:student.userName || '',
    subjects:(subjects || []).filter(s=>s.id && s.classId).map(s=>({id:s.id,classId:s.classId,name:s.cnName||s.enName||'课程'}))
  };
}
