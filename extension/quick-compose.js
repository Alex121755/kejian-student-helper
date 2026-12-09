// Run only on detail pages opened from the extension's pending-work list.
(() => {
  'use strict';
  let intent;
  try {
    intent = JSON.parse(sessionStorage.getItem('bxbh-open-draft'));
    sessionStorage.removeItem('bxbh-open-draft');
  } catch { return; }
  if (!intent || intent.documentTime !== performance.timeOrigin) return;
  const expectedPage = () => location.pathname === '/achievement_detail' &&
    new URLSearchParams(location.search).get('activityId') === intent.activity;
  if (!expectedPage()) return;

  // The portal paints its empty submission list before its independent history request
  // resolves. Check the student's own history before choosing a first draft or correction.
  const controller = new AbortController();
  let historyIds;
  const observer = new MutationObserver(tryOpen);
  const timer = setTimeout(finish, 13000);
  function finish() {
    observer.disconnect();
    clearTimeout(timer);
    controller.abort();
  }
  function tryOpen() {
    if (controller.signal.aborted) return;
    if (!expectedPage()) { finish(); return; }
    const root = document.querySelector('.achievement_detail_container');
    const vm = root?.__vue__;
    const record = vm?.homeworkDetail;
    if (vm?.show) { finish(); return; }
    if (!historyIds || !record?.id || vm?.$options?.name !== 'achievement_detail') return;
    if (String(record.id) !== intent.activity || String(record.courseId) !== intent.course ||
        String(record.classId) !== intent.classId || String(vm.userInfo?.id) !== intent.student ||
        String(vm.curSubject?.id) !== intent.course || String(vm.curSubject?.classId) !== intent.classId ||
        String(vm.$store.state.currTermId) !== intent.termId) {
      finish();
      return;
    }
    if (!Array.isArray(vm.submitList) || vm.submitList.length !== historyIds.length ||
        vm.submitList.some((row,i) => String(row.id) !== historyIds[i])) return;
    const labels = historyIds.length ? ['提交订正'] : ['提交作业','去补交'];
    // These visible detail-page controls are bound to the drawer-opening method.
    // The identically named final submission control belongs to a different component.
    const heading = Array.from(root.querySelectorAll('span')).find(node =>
      !node.childElementCount && node.textContent.trim() === '学生提交');
    const panel = heading?.parentElement?.parentElement;
    const available = panel && Array.from(panel.querySelectorAll('div.cursor-pointer')).some(node =>
      !node.childElementCount && node.getClientRects().length && labels.includes(node.textContent.trim()));
    if (!available || typeof vm.clickSubmit !== 'function') return;
    finish();
    vm.clickSubmit(historyIds.length ? 1 : 0);
  }

  async function readHistory() {
    try {
      const token = JSON.parse(localStorage.getItem('tokens'))?.access_token;
      if (!token) { finish(); return; }
      const path = '/gateway/bxb/student/activity/' + encodeURIComponent(intent.activity) +
        '/activity-work-correct/list?' + new URLSearchParams({studentId:intent.student});
      const response = await fetch(path, {
        headers: {Authorization:'Bearer '+token, VERSION:'CLOUDRISE', deviceType:'web'},
        cache:'no-store', redirect:'error', signal:controller.signal
      });
      if (!response.ok) { finish(); return; }
      const result = await response.json();
      if (result.code !== 0 || !Array.isArray(result.data)) { finish(); return; }
      historyIds = result.data.map(row=>String(row.id));
      tryOpen();
    } catch { finish(); }
  }
  observer.observe(document.documentElement, {childList:true, attributes:true, subtree:true});
  for (const type of ['pagehide','pointerdown','keydown']) {
    window.addEventListener(type,finish,{capture:true,once:true,signal:controller.signal});
  }
  void readHistory();
})();
