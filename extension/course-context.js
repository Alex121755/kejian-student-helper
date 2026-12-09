// The portal constructs the submission using its active course and class.
(() => {
  if (location.pathname !== '/achievement_detail') return;
  const args = new URLSearchParams(location.hash.slice(1));
  if (!args.has('helperCourse')) return;
  try {
    const subjects = JSON.parse(localStorage.getItem('subjectList') || '[]');
    const course = subjects.find(s => String(s.id) === args.get('helperCourse') &&
      String(s.classId) === args.get('helperClass'));
    const student = JSON.parse(localStorage.getItem('userInfo') || 'null');
    const termId = localStorage.getItem('currTermId');
    if (!course || String(student?.id) !== args.get('helperStudent') || args.get('helperTerm') !== termId) {
      location.replace('/achievement_list');
      return;
    }
    localStorage.setItem('curSubject', JSON.stringify(course));
    history.replaceState(history.state, '', location.pathname + location.search);
    const activity = new URLSearchParams(location.search).get('activityId');
    if (args.get('helperAction') === 'compose' && activity) {
      sessionStorage.setItem('bxbh-open-draft', JSON.stringify({
        documentTime: performance.timeOrigin, activity, student: String(student.id),
        course: String(course.id), classId: String(course.classId), termId
      }));
    }
  } catch {
    location.replace('/achievement_list');
  }
})();
