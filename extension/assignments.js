/* Runs in the portal's main world so file uploads use its own attachment component. */
(() => {
  'use strict';
  if (location.origin !== 'https://student.banxuebang.com' || window !== window.top) return;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function findForm() {
    for (const editor of document.querySelectorAll('.tinymce-container')) {
      for (let node = editor.parentElement; node; node = node.parentElement) {
        const vm = node.__vue__;
        if (vm?.$options.name === 'StudentSubmit' && vm.value && vm.$refs.uploadCommonRef) {
          return { vm, editor };
        }
      }
    }
    return null;
  }

  function identity(vm) {
    const form = vm.form;
    if (!form?.activityId || !form.childrenId || String(form.childrenId) !== String(vm.$store.state.userInfo?.id)) return '';
    return [form.childrenId, form.activityId, form.id, form.isCorrectWork].join('/');
  }

  async function readDetail(vm, signal) {
    const form = vm.form;
    const cached = vm.$parent?.homeworkDetail;
    if (cached && String(cached.id) === String(form.activityId)) return cached;
    const access = vm.$store.state.tokens?.access_token;
    if (!access) throw Error('登录已过期');
    const path = '/gateway/bxb/student/' + encodeURIComponent(form.childrenId) +
      '/activity/' + encodeURIComponent(form.activityId) + '/detail';
    const response = await fetch(path, {
      headers: { Authorization: 'Bearer ' + access, VERSION: 'CLOUDRISE', deviceType: 'web' },
      cache: 'no-store', redirect: 'error', signal
    });
    if (!response.ok) throw Error('作业要求读取失败');
    const result = await response.json();
    if (result.code !== 0 || String(result.data?.id) !== String(form.activityId)) throw Error('作业详情不可用');
    return result.data;
  }

  function appendContent(target, content) {
    // The portal's activityContent is plain text. Keep links usable without parsing HTML.
    const text = String(content || '');
    const link = /https?:\/\/[^\s<>"'，。；、）】]+/gu;
    let start = 0;
    for (const match of text.matchAll(link)) {
      target.append(text.slice(start, match.index));
      const anchor = element('a', '', match[0]);
      anchor.href = match[0];
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      target.append(anchor);
      start = match.index + match[0].length;
    }
    target.append(text.slice(start));
  }

  function mount({ vm, editor }, key) {
    const uploader = vm.$refs.uploadCommonRef;
    const root = vm.$el;
    const requirements = element('section', 'bxbh-requirements');
    requirements.setAttribute('aria-label', '作业要求');
    const detail = element('div', 'bxbh-instructions', '正在读取…');
    requirements.append(detail);
    editor.before(requirements);

    const area = element('section', 'bxbh-upload');
    const zone = element('button', 'bxbh-drop', '拖入附件，或点击选择文件');
    zone.type = 'button';
    const picker = element('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.hidden = true;
    const status = element('p', 'bxbh-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    area.append(zone, picker, status);
    editor.before(area);

    // The native StudentSubmit form accepts either text or files. Preserve its
    // editor, attachments and picker handlers when the optional controls fold.
    const nativeInput = uploader.$el.querySelector('input[type="file"]:not([accept])');
    const nativeBar = nativeInput?.parentElement?.parentElement;
    const canPick = uploader.hasDisable && !uploader.dynamictype &&
      typeof uploader.inputChange === 'function' && typeof uploader.getSelfFiles === 'function' &&
      nativeBar?.matches('div.flex') && nativeBar.querySelector('input[accept="video/*"]');
    const other = element('button', 'bxbh-other', '文字和其他方式');
    let unwatch;
    function expand() {
      editor.classList.remove('bxbh-folded');
      nativeBar?.classList.remove('bxbh-folded');
      other.remove();
      unwatch?.();
    }
    if (canPick && !vm.form.remark && !editor.querySelector('textarea')?.value && !editor.contains(document.activeElement)) {
      editor.before(other);
      other.type = 'button';
      editor.classList.add('bxbh-folded');
      nativeBar.classList.add('bxbh-folded');
      other.addEventListener('click', () => {
        expand();
        const instance = window.tinymce?.get(editor.__vue__?.tinymceId);
        if (instance) instance.focus();
        else editor.querySelector('textarea')?.focus();
      });
      unwatch = vm.$watch('form.remark', value => { if (value) expand(); });
    }
    if (!canPick) area.hidden = true;

    const body = editor.parentElement;
    const footer = root.lastElementChild;
    const nativeSubmit = footer?.querySelector('div.cursor-pointer');
    const compact = body.parentElement === root && footer !== body && nativeSubmit?.textContent.trim() === '提交作业';
    if (compact) {
      body.classList.add('bxbh-form-body');
      footer.classList.add('bxbh-actions');
    }
    const fitLayout = () => {
      const visibleWidth = window.innerWidth - Math.max(0, body.getBoundingClientRect().left);
      body.classList.toggle('bxbh-wide-form', Math.min(body.clientWidth, visibleWidth) >= 770);
    };
    const resize = new ResizeObserver(fitLayout);
    resize.observe(body);
    window.addEventListener('resize', fitLayout);
    fitLayout();

    let preview = null;
    let busy = false;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && root.isConnected && vm.value && identity(vm) === key;
    const stopUploadSubmit = event => {
      if (!current() || !nativeSubmit?.contains(event.target)) return;
      const uploading = busy || uploader.uploadLoading;
      if (!uploading && (!canPick || vm.form.remark || uploader.getSelfFiles().length)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      status.textContent = uploading ? '正在上传，请稍候。' : '请添加附件或填写文字。';
    };
    root.addEventListener('click', stopUploadSubmit, true);

    async function showDetail() {
      detail.textContent = '正在读取…';
      try {
        const data = await readDetail(vm, controller.signal);
        if (!current()) return;
        const title = element('strong', 'bxbh-title', data.activityName || '本次作业');
        const body = element('p', 'bxbh-copy');
        const hasFiles = Array.isArray(data.fileList) && data.fileList.length > 0;
        appendContent(body, data.activityContent);
        detail.replaceChildren(title);
        if (data.endTime) detail.append(element('p', 'bxbh-due', '截止时间 ' + data.endTime));
        if (body.textContent.trim()) detail.append(body);
        if (hasFiles) {
          detail.append(element('p', 'bxbh-label', '教师附件'));
          // Reuse the official read-only preview so images, video and documents retain their original controls.
          const files = data.fileList.map(file => ({ ...file }));
          try {
            preview = new uploader.constructor({ parent: vm, propsData: { fileList: files, showinfo: false } });
            preview.$mount();
            detail.append(preview.$el);
          } catch {
            for (const file of files) detail.append(element('p', '', file.fileName || file.name || '附件'));
          }
        }
      } catch {
        if (!current()) return;
        const retry = element('button', 'bxbh-retry', '重新读取');
        retry.type = 'button';
        retry.addEventListener('click', showDetail, { once: true });
        detail.replaceChildren('暂时无法读取本次作业要求。 ', retry);
      }
    }

    async function acceptFiles(list) {
      if (!current() || !list.length) return;
      if (busy || uploader.uploadLoading) {
        status.textContent = '请等当前上传结束，再添加其他文件。';
        return;
      }
      if (typeof uploader.inputChange !== 'function' || typeof uploader.getSelfFiles !== 'function') {
        expand();
        status.textContent = '官网上传控件已更新，请使用下方原有的文件选择按钮。';
        return;
      }
      busy = true;
      zone.disabled = true;
      const failed = [];
      let added = 0;
      try {
        for (const [index, file] of list.entries()) {
          if (!current()) break;
          status.textContent = '正在上传 ' + (index + 1) + ' / ' + list.length + '　' + file.name;
          const previous = new Set(uploader.getSelfFiles().map(item => String(item.fileId)));
          try {
            // The portal reads target.files[0], clears target.value, and returns after its upload has settled.
            await uploader.inputChange({ target: { files: [file], value: '' } });
            if (!current()) break;
            const received = uploader.getSelfFiles().some(item =>
              item.fileId && !previous.has(String(item.fileId)) && (item.fileName || item.name) === file.name);
            if (received) added++;
            else failed.push(file.name);
          } catch {
            failed.push(file.name);
          }
        }
      } finally {
        busy = false;
        zone.disabled = false;
        if (current()) status.textContent = failed.length
          ? '请核对附件列表，缺失的文件可重新拖入：' + failed.join('、')
          : '已添加 ' + added + ' 个附件';
      }
    }

    zone.addEventListener('click', () => picker.click());
    picker.addEventListener('change', () => {
      const files = Array.from(picker.files);
      picker.value = '';
      void acceptFiles(files);
    });
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      area.addEventListener(type, event => {
        if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        zone.classList.toggle('bxbh-over', type === 'dragenter' || type === 'dragover');
        if (type === 'dragover') event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
        if (type === 'drop') void acceptFiles(Array.from(event.dataTransfer.files));
      });
    }
    void showDetail();
    return { root, key, vm, dispose() {
      controller.abort();
      resize.disconnect();
      window.removeEventListener('resize', fitLayout);
      expand();
      body.classList.remove('bxbh-wide-form', 'bxbh-form-body');
      footer?.classList.remove('bxbh-actions');
      preview?.$destroy();
      root.removeEventListener('click', stopUploadSubmit, true);
      requirements.remove();
      area.remove();
    } };
  }

  let active;
  let pending = false;
  function update() {
    pending = false;
    if (active?.root.isConnected && active.vm.value && identity(active.vm) === active.key) return;
    active?.dispose();
    active = null;
    const found = findForm();
    if (found) {
      const key = identity(found.vm);
      if (key) active = mount(found, key);
    }
  }
  new MutationObserver(() => {
    if (!pending) {
      pending = true;
      requestAnimationFrame(update);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  update();
})();
