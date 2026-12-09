import {queueSubmission} from './submission-store.js';

const running = new Set(['queued', 'uploading', 'submitting']);
const phases = {
  queued: '等待上传', uploading: '正在上传附件', submitting: '正在提交',
  success: '已提交', failed: '提交失败', unknown: '结果待核对'
};
const observers = new Set();
const awaitingSuccess = new Set();
let polling = false, refreshNeeded = false, pollTimer;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function button(text, cls, fn) {
  const b = node('button', text, cls);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
function bytes(size) {
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + ' KB';
  return (size / (1024 * 1024)).toFixed(1) + ' MB';
}
function clockTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString('zh-CN', {
    timeZone:'Asia/Shanghai', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'
  });
}
function receiptText(job) {
  const receipt = job.receipt;
  if (!receipt) return '';
  return [receipt.id && ('回执号 ' + receipt.id), receipt.submittedAt && ('提交于 ' + clockTime(receipt.submittedAt))]
    .filter(Boolean).join(' · ');
}

// The history and the open confirmation share one poll. Stop polling once all jobs settle.
async function refreshJobs() {
  clearTimeout(pollTimer);
  if (polling) { refreshNeeded = true; return; }
  for (const watcher of observers) if (!watcher.root.isConnected) observers.delete(watcher);
  if (!observers.size) return;
  const batch = [...observers];
  polling = true;
  let delay = 0;
  try {
    const jobs = await batch[0].request('submissionJobs');
    if (jobs.some(job => running.has(job.status))) delay = 1350;
    for (const watcher of batch) if (watcher.root.isConnected && observers.has(watcher)) watcher.update(jobs);
  } catch (e) {
    for (const watcher of batch) if (watcher.root.isConnected && observers.has(watcher)) watcher.error(e);
    if (awaitingSuccess.size) delay = 4500;
  } finally {
    polling = false;
    if (refreshNeeded) { refreshNeeded = false; void refreshJobs(); }
    else if (delay) pollTimer = setTimeout(refreshJobs, delay);
  }
}
function observeJobs(root, request, update, error) {
  const watcher = {root, request, update, error};
  observers.add(watcher);
  void refreshJobs();
  return () => observers.delete(watcher);
}

function hasFiles(event) { return Array.from(event.dataTransfer?.types || []).includes('Files'); }
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, event => {
    if (!event.defaultPrevented && hasFiles(event)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'none';
    }
  });
}
function bindDrop(target, onDrop) {
  let depth = 0;
  const reset = () => { depth = 0; target.classList.remove('submission-over'); };
  target.addEventListener('dragenter', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    ++depth;
    target.classList.add('submission-over');
  });
  target.addEventListener('dragover', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  target.addEventListener('dragleave', event => {
    if (depth && --depth === 0) reset();
  });
  target.addEventListener('drop', event => {
    reset();
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const items = Array.from(event.dataTransfer.items).filter(i => i.kind === 'file');
    if (items.some(i => i.webkitGetAsEntry?.()?.isDirectory)) {
      return onDrop([], '请拖入文件。文件夹可先压缩，或打开后选中里面的文件。');
    }
    const files = Array.from(event.dataTransfer.files);
    onDrop(files, files.length ? '' : '未读到文件，请重新拖入或点击选择。');
  });
}
function messageFor(job) {
  if (job.message) return job.message;
  if (job.status === 'unknown') return '请先核对官网提交记录。';
  if (job.status === 'success') return '伴学邦已接收此次提交。';
  return '';
}

function verifyReceipt(job, request) {
  const box = node('div',null,'submission-verification');
  const result = node('span');
  result.setAttribute('role','status');
  const check = button('核对官网回执','link', async () => {
    check.disabled = true;
    result.textContent = '正在核对…';
    try {
      const verified = await request('submissionVerify', {jobId:job.id});
      if (verified.status === 'success') awaitingSuccess.add(job.id);
      result.textContent = verified.status === 'success' ? '已核对。' : '暂未找到匹配记录，可稍后再查。';
      void refreshJobs();
    } catch (e) {
      result.textContent = e.message || '核对失败，请重试。';
    } finally {
      check.disabled = false;
    }
  });
  box.append(check,result);
  return box;
}

function compose(item, opts, initialFiles, initialError, pickNow) {
  const dialog = node('dialog', null, 'submission-dialog');
  const head = node('div', null, 'submission-dialog-head');
  const label = node('span', '提交作业', 'submission-overline');
  const close = button('关闭', 'link', () => dialog.close());
  head.append(label, close);
  const title = node('h2', item.title);
  title.id = 'submission-dialog-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const meta = node('p', [item.course, item.due && ('截止 ' + item.due.slice(0,16))].filter(Boolean).join(' · '), 'meta');
  const content = node('div', null, 'submission-content');
  const details = node('div', '正在读取作业要求…', 'submission-requirements');
  const filesGrid = node('div', null, 'submission-attachments');
  const fileHeading = node('div', null, 'submission-file-head');
  const fileLabel = node('strong', '附件');
  const picker = node('input');
  picker.type = 'file'; picker.multiple = true; picker.hidden = true;
  const add = button('选择文件', 'link', () => picker.click());
  fileHeading.append(fileLabel, add);
  const list = node('ul', null, 'submission-file-list');
  filesGrid.append(fileHeading, list, picker);
  const feedback = node('p', initialError, 'submission-feedback');
  feedback.setAttribute('role','status');
  const actions = node('div', null, 'submission-actions');
  const full = button('官网完整表单 ↗', 'link', () => { dialog.close(); opts.openFullForm?.(); });
  if (!opts.openFullForm) full.hidden = true;
  const confirm = button('确认提交','primary', commit);
  actions.append(full, confirm);
  content.append(title, meta, details, filesGrid, feedback);
  dialog.append(head, content, actions);
  document.body.append(dialog);

  let expectedHistoryKey;
  let files = [...initialFiles], ready = false, committing = false, queued = false, unwatch;
  dialog.addEventListener('cancel', event => { if (committing && !queued) event.preventDefault(); });
  dialog.addEventListener('close', () => { unwatch?.(); dialog.remove(); });
  function renderFiles() {
    list.replaceChildren();
    fileLabel.textContent = files.length ? '附件（' + files.length + '）' : '附件';
    files.forEach((f, i) => {
      const li = node('li');
      const text = node('span', f.name + ' · ' + bytes(f.size));
      const remove = button('移除', 'link', () => { files.splice(i,1); renderFiles(); });
      remove.setAttribute('aria-label', '移除 ' + f.name);
      li.append(text,remove);
      list.append(li);
    });
    if (!files.length) list.append(node('li','将文件拖到这里，或点击「选择文件」。','submission-empty'));
    confirm.disabled = !files.length || !ready || committing;
  }
  function addFiles(more, error='') {
    if (committing) return;
    feedback.textContent = error;
    if (!error) files.push(...more);
    renderFiles();
  }
  bindDrop(filesGrid, addFiles);
  picker.addEventListener('change', () => { addFiles([...picker.files]); picker.value = ''; });
  async function loadDetails() {
    ready = false; renderFiles(); details.textContent = '正在读取作业要求…';
    try {
      const info = await opts.request('submissionDetails', {item});
      if (!dialog.isConnected) return;
      item = {...item,title:info.title || item.title,course:info.course || item.course,due:info.due || item.due};
      title.textContent = item.title;
      meta.textContent = [item.course, item.due && ('截止 ' + item.due.slice(0,16))].filter(Boolean).join(' · ');
      details.replaceChildren();
      if (info.requirements?.trim()) {
        details.append(node('strong','作业要求'), node('p',info.requirements));
      }
      if (info.attachments?.length) {
        details.append(node('strong','教师附件'));
        const names = node('ul');
        for (const file of info.attachments) names.append(node('li', file.name));
        details.append(names);
      }
      details.hidden = !details.childElementCount;
      if (info.isCorrection) label.textContent = '提交订正';
      if (info.canSubmit === false) throw Error(info.reason || '此作业目前无法提交。');
      expectedHistoryKey=info.historyKey;
      ready = true;
    } catch (e) {
      if (!dialog.isConnected) return;
      details.hidden = false;
      details.replaceChildren(node('p', e.message === 'LOGIN' ? '请重新登录伴学邦后再试。' : e.message), button('重新读取','link',loadDetails));
    }
    renderFiles();
  }
  async function commit() {
    if (committing || !ready || !files.length) return;
    committing = true; confirm.disabled = true; close.disabled = true; full.disabled = true;
    filesGrid.inert = true;
    feedback.textContent = '正在准备附件…';
    let jobId;
    try {
      const windowId = await opts.windowId ?? (await chrome.windows.getCurrent()).id;
      jobId = await queueSubmission({...item,expectedHistoryKey}, files, windowId);
    } catch (e) {
      committing = false; close.disabled = false; full.disabled = false; filesGrid.inert = false;
      feedback.textContent = e.message || '附件保存失败，请重试。';
      renderFiles();
      return;
    }
    queued = true;
    awaitingSuccess.add(jobId);
    // Ownership has moved to the worker. The dialog may now be closed safely.
    close.disabled = false; full.disabled = false;
    files = [];
    label.textContent = '提交进度';
    confirm.hidden = true;
    filesGrid.hidden = true;
    details.hidden = true;
    const saved = node('div',null,'submission-saved');
    saved.setAttribute('aria-live','polite');
    content.insertBefore(saved,feedback);
    let lastState;
    unwatch = observeJobs(dialog, opts.request, jobs => {
      const job = jobs.find(j => j.id === jobId);
      if (!job) return;
      const state = JSON.stringify(job);
      if (state === lastState) return;
      lastState = state;
      saved.dataset.phase = job.status;
      const phase = phases[job.status] || '正在处理';
      const receipt = receiptText(job);
      const names = job.files?.map(f => f.name).join('、');
      saved.replaceChildren(node('strong', phase));
      if (names) saved.append(node('p', names, 'submission-filenames'));
      if (receipt) saved.append(node('p', receipt, 'meta'));
      if (job.status === 'unknown') saved.append(verifyReceipt(job, opts.request));
      feedback.textContent = messageFor(job);
      if (!running.has(job.status)) label.textContent = '提交结果';
    }, e => { feedback.textContent = '暂时无法读取状态。' + (e.message || ''); });
    try { await opts.request('submitStart', {jobId}); }
    catch { feedback.textContent = '任务已保留。请在提交记录中查看处理状态。'; }
    void refreshJobs();
  }
  dialog.showModal();
  renderFiles();
  void loadDetails();
  if (pickNow) picker.click();
}

export function bindSubmission(row, item, options) {
  row.setAttribute('aria-haspopup','dialog');
  row.addEventListener('click', () => compose(item, options, [], '', true));
  bindDrop(row, (files, error) => compose(item, options, files, error, false));
}

export function mountSubmissionHistory(container, {request,onComplete}) {
  const section = node('section',null,'submission-history');
  section.setAttribute('aria-label','提交记录');
  container.append(section);
  const active = new Set();
  let signature;
  return observeJobs(section, request, jobs => {
    let complete = false;
    for (const job of jobs) {
      if (running.has(job.status)) active.add(job.id);
      else {
        if ((active.has(job.id) || awaitingSuccess.has(job.id)) && job.status === 'success') complete = true;
        active.delete(job.id);
        awaitingSuccess.delete(job.id);
      }
    }
    const hash = JSON.stringify(jobs);
    if (signature !== hash) {
      signature = hash;
      const opened = new Set([...section.querySelectorAll('details[open]')].map(el => el.dataset.id));
      section.replaceChildren();
      if (jobs.length) section.append(node('h2','提交记录'));
      for (const job of [...jobs].sort((a,b)=>b.updatedAt-a.updatedAt)) {
        const row = node('details');
        row.dataset.id = job.id;
        row.dataset.phase = job.status;
        row.open = opened.has(job.id);
        const summary = node('summary');
        summary.append(node('span',job.item.title), node('small',phases[job.status] || '处理中'));
        row.append(summary);
        const info = node('div',null,'submission-history-body');
        const byline = [job.item.course, clockTime(job.updatedAt)].filter(Boolean).join(' · ');
        if (byline) info.append(node('p',byline,'meta'));
        if (job.files?.length) info.append(node('p',job.files.map(f=>f.name).join('、'),'submission-filenames'));
        if (messageFor(job)) info.append(node('p', messageFor(job)));
        const receipt = receiptText(job);
        if (receipt) info.append(node('p',receipt,'meta'));
        if (job.status === 'unknown') info.append(verifyReceipt(job, request));
        if (job.status === 'queued') info.append(button('开始传送','link', async event => {
          event.currentTarget.disabled = true;
          try { await request('submitStart',{jobId:job.id}); }
          catch (e) { signature = ''; info.append(node('p',e.message)); }
          void refreshJobs();
        }));
        row.append(info);
        section.append(row);
      }
    }
    if (complete) onComplete?.();
  }, e => {
    signature = null;
    section.replaceChildren(node('p','提交记录读取失败。','note'),button('重新读取','link',refreshJobs));
  });
}
