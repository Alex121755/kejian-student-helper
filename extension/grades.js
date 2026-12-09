(() => {
  'use strict';
  const read = key => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  };
  const id = encodeURIComponent;
  const finite = x => x != null && x !== '' && Number.isFinite(Number(x));
  const sum = (rows, value) => rows.reduce((n, row) => n + value(row), 0);
  const percent = x => Number(x.toFixed(2)).toString();
  const rangeText = (a, b, format = percent) => format(a) === format(b) ? format(a) : format(a) + ' 至 ' + format(b);

  async function request(path, body) {
    const token = read('tokens')?.access_token;
    if (!token) throw new Error('请先在伴学邦学生端登录，再打开试算。');
    const response = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: {
        VERSION: 'CLOUDRISE', deviceType: 'web', Authorization: 'Bearer ' + token,
        ...(body ? {'Content-Type': 'application/json'} : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(18000), redirect: 'error'
    });
    if (!response.ok) throw new Error('读取成绩失败，请检查登录状态后重试。');
    const json = await response.json();
    if (Number(json.code) !== 0) throw new Error('伴学邦未返回课程成绩，请稍后重试。');
    return json.data;
  }

  async function readActivityRows(classId, courseId, userId, termId) {
    const rows = new Map();
    let total;
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({page, size: 100, classId, leamTermIds: termId});
      const result = await request('/gateway/bxb/student/' + id(userId) + '/course/' + id(courseId) + '/page-query-homework?' + query);
      const previousSize = rows.size;
      if (!Array.isArray(result?.aaData) || !finite(result.iTotalRecords)) throw new Error('作业成绩列表格式有变，请稍后重试。');
      result.aaData.forEach(row => rows.set(String(row.id), row));
      total = Number(result.iTotalRecords);
      if (rows.size >= total) return rows;
      if (rows.size === previousSize) throw new Error('成绩记录未完整返回，请刷新后重试。');
    }
  }

  function levelRange(level, levels) {
    const i = levels.findIndex(x => x.levelName === level);
    return i < 0 ? null : [Number(levels[i].percent), Number(levels[i + 1]?.percent ?? 100)];
  }

  function levelOf(score, levels) {
    return levels.filter(x => Number(x.percent) <= score + 1e-9).at(-1)?.levelName;
  }

  async function loadCourse(course) {
    const classId = course.classId, courseId = course.id, termId = localStorage.getItem('currTermId');
    const userId = read('userInfo')?.id, campusId = read('curClass')?.campusId;
    if (!userId || !termId) throw new Error('请先在官网选择班级和学期。');
    const [gpa, groups, homework] = await Promise.all([
      request('/gateway/bxb/student/queryGPA', {classId, courseId, termId, userId}),
      request('/gateway/bxb/scoretype/class/' + id(classId) + '/course/' + id(courseId) + '/group?termId=' + id(termId)),
      readActivityRows(classId, courseId, userId, termId)
    ]);
    const segments = gpa?.transferClassGpaList || [];
    const segment = segments.find(x => x.currClass && String(x.classId) === String(classId)) || (segments.length === 1 ? segments[0] : null);
    if (!segment || String(segment.classId) !== String(classId)) {
      throw new Error(segments.length ? '当前班级缺少可对应的成绩记录。' : '这门课本学期还没有成绩记录。');
    }
    const [charts, scale] = await Promise.all([
      request('/gateway/bxb/scorerecord/queryGpaChartData', {
        classId: segment.classId, currClass: segment.currClass, srcCourseId: segment.srcCourseId,
        srcInTime: segment.srcInTime, srcOutTime: segment.srcOutTime, termId, userId
      }),
      request('/gateway/bxb/scorelevel/class/' + id(segment.classId) + '/course/' + id(segment.srcCourseId) +
        (campusId ? '?campusId=' + id(campusId) : ''))
    ]);
    const levels = scale.filter(x => x.status && finite(x.percent) && +x.percent >= 0 && +x.percent <= 100).sort((a,b) => a.percent - b.percent);
    const categories = new Map();
    for (const [teacher, group] of groups.entries()) {
      const teacherWeight = String(group.teacherId) === '0' && groups.length === 1 ? 100 : group.weight;
      for (const type of group.scoreTypeList || []) {
        if (categories.has(String(type.id))) throw new Error('存在重复的成绩类别编号，无法分配权重。');
        categories.set(String(type.id), {teacher, teacherWeight, name: type.typeName, weight: type.weight});
      }
    }
    const seen = new Set(), rows = [];
    for (const point of charts) {
      const key = String(point.activityId), row = homework.get(key);
      if (seen.has(key)) throw new Error('同一项目出现多条成绩记录，请在官网核对。');
      seen.add(key);
      if (Number(row?.na) === 1) continue;
      const category = categories.get(String(point.scoreTypeId));
      if (!category || !finite(category.weight) || !finite(category.teacherWeight) || category.weight < 0 || category.teacherWeight < 0) {
        throw new Error('部分项目缺少计分类别或权重，暂时无法合计。');
      }
      const visibleScore = row && [1,2].includes(Number(row.showType)) && finite(row.score) &&
        finite(row.academicScore) && Number(row.academicScore) > 0;
      const letter = String(point.level || '').trim();
      const interval = levelRange(letter, levels);
      const score = visibleScore ? 100 * row.score / row.academicScore : null;
      rows.push({
        name: String(point.activityName || row?.activityName || '未命名项目'), category, letter,
        max: finite(row?.academicScore) && row.academicScore > 0 ? Number(row.academicScore) : null,
        lo: score ?? interval?.[0] ?? 0, hi: score ?? interval?.[1] ?? 100, exact: visibleScore,
        unknown: !visibleScore && !interval, upperOpen: !visibleScore && interval && levelOf(interval[1], levels) !== letter
      });
    }
    if (!rows.length) throw new Error('这门课本学期还没有可试算的已评项目。');
    return {rows, levels, official: segment.level || gpa.level || '暂无', transfers: segments.length > 1, transferWeight: segment.srcGpaWeight};
  }

  // Each component is normalized within its own active level of the grading hierarchy.
  function weightedRows(rows, mode) {
    const teachers = new Map();
    for (const row of rows) {
      const c = row.category;
      if (!teachers.has(c.teacher)) teachers.set(c.teacher, {weight: Number(c.teacherWeight), categories: new Map()});
      const cats = teachers.get(c.teacher).categories;
      if (!cats.has(c)) cats.set(c, []);
      cats.get(c).push(row);
    }
    const active = [...teachers.values()].filter(t => [...t.categories.keys()].some(c => c.weight > 0) && t.weight > 0);
    const totalTeacherWeight = sum(active, t => t.weight);
    if (!totalTeacherWeight) throw new Error('所有已评成绩类别的权重均为零。');
    const coefs = new Map();
    for (const t of active) {
      const totalCatWeight = sum([...t.categories.keys()], c => Number(c.weight));
      for (const [c, items] of t.categories) {
        const unit = r => mode === 'points' ? r.max : 1;
        const denom = sum(items, unit);
        for (const r of items) coefs.set(r, (t.weight / totalTeacherWeight) * (c.weight / totalCatWeight) * (unit(r) / denom));
      }
    }
    return rows.map(row => ({row, coef: coefs.get(row) ?? 0}));
  }

  function estimate(weighted, selected, oldRange, next) {
    const chosen = weighted.find(x => x.row === selected);
    const rest = weighted.filter(x => x !== chosen);
    const lo = sum(rest, x => x.row.lo * x.coef), hi = sum(rest, x => x.row.hi * x.coef);
    const c = chosen.coef;
    const [newLo,newHi] = Array.isArray(next) ? next : [next,next];
    return {
      before: [lo + oldRange[0] * c, hi + oldRange[1] * c],
      after: [lo + newLo * c, hi + newHi * c],
      delta: [(newLo - oldRange[1]) * c, (newHi - oldRange[0]) * c],
      coef: c
    };
  }

  function el(tag, value, cls) {
    const n = document.createElement(tag);
    if (value != null) n.textContent = value;
    if (cls) n.className = cls;
    return n;
  }
  function option(select, value, label) { const n = el('option', label); n.value = value; select.append(n); return n; }
  function field(parent, label, input) { const wrap = el('label'); input.setAttribute('aria-label',label); wrap.append(el('span',label),input); parent.append(wrap); }
  function numeric() { const n = el('input'); n.type = 'number'; n.min = '0'; n.step = 'any'; n.inputMode = 'decimal'; return n; }

  function drawSimulator(parent, data) {
    const {rows, levels} = data;
    const officialLabel = data.transfers ? '官网当前班级等级' : '官网当前课程等级';
    parent.append(el('p', officialLabel + '　' + data.official, 'official'));
    const select = el('select');
    rows.forEach((r,i) => option(select, i, r.name));
    field(parent, '选择一次作业或考核', select);
    const info = el('p', '', 'meta'); parent.append(info);
    const fields = el('div', '', 'pair'), old = numeric(), next = el('input');
    next.type = 'text'; next.setAttribute('list','bxb-estimate-levels'); next.autocomplete = 'off';
    const choices = el('datalist'); choices.id = 'bxb-estimate-levels';
    [...levels].reverse().forEach(l=>option(choices,l.levelName,l.levelName));
    field(fields, '原得分（百分制）', old); field(fields, '假设得分或等级', next);
    parent.append(fields,choices);
    const result = el('section', '', 'result'); result.setAttribute('aria-live','polite'); parent.append(result);
    const details = el('details'), summary = el('summary', '计分规则与数据范围');
    const mode = el('select');
    option(mode,'equal','类别内每项等权'); const pt = option(mode,'points','类别内按项目满分加权');
    pt.disabled = rows.some(r => !r.max);
    details.append(summary); field(details, '类别内的计算方式', mode);
    details.append(el('p','读取本学期官网成绩图中的已评项目，排除 N/A。假设只有已有成绩的教师和类别参与，按其配置权重重新分配；将本课程等级表的百分比用作各档下限。字母成绩以分数区间计入，上界按保守值列出。'));
    if (levels.length) details.append(el('p','本课程等级线　' + [...levels].reverse().map(l => l.levelName + ' ≥ ' + l.percent).join(' · ')));
    if (rows.some(r=>r.unknown)) details.append(el('p','部分项目缺少可对应的等级，按 0–100 分计入区间。'));
    if (data.transfers) details.append(el('p','此课程存在转班记录。基准和预计值展示当前班级部分。'));
    parent.append(details);

    function update() {
      const r = rows[Number(select.value)], peers = rows.filter(other => other.category === r.category);
      const range = r.unknown ? '分数未知' : r.exact ? percent(r.lo) + ' 分' : (r.letter || '') + '（' + rangeText(r.lo, r.hi) + ' 分）';
      info.textContent = [r.category.name, '类别权重 ' + r.category.weight + '%', '组内 ' + peers.length + ' 项', '原成绩 ' + range].join(' · ');
      const oldKnown = old.value.trim() !== '';
      const numericOld = r.exact ? r.lo : Number(old.value);
      const input = next.value.trim().toUpperCase(), asGrade = levelRange(input,levels);
      const value = Number(input);
      result.replaceChildren();
      if (!asGrade && (!/^\d+(?:\.\d*)?$/.test(input) || !Number.isFinite(value) || value > Math.max(100,r.exact ? r.lo : 0))) {
        result.append(el('p','输入假设百分制得分，或选择本课程使用的等级，即可查看总评变化。')); return;
      }
      if (oldKnown && (!Number.isFinite(numericOld) || numericOld < r.lo - 1e-9 || numericOld > r.hi + 1e-9 || (r.upperOpen && numericOld >= r.hi))) {
        result.append(el('p','原得分应落在所示等级区间内。也可以留空，按整个区间试算。')); return;
      }
      try {
        const est = estimate(weightedRows(rows,mode.value), r, oldKnown ? [numericOld,numericOld] : [r.lo,r.hi], asGrade || value);
        const signed = n => n > 0.000001 ? '+' + percent(n) : percent(n);
        const source = data.transfers ? '当前班级总评变化' : '课程总评变化';
        result.append(el('div',source, 'kicker'), el('strong',rangeText(...est.delta,signed) + ' 个百分点'));
        result.append(el('p', (mode.value === 'points' ? '类别内按满分加权' : '类别内每项等权') + '，按已有成绩类别估算。'));
        result.append(el('p','估算总评　' + rangeText(...est.before) + '% → ' + rangeText(...est.after) + '%'));
        const loGrade = levelOf(est.after[0],levels), hiGrade = levelOf(est.after[1],levels);
        if (loGrade && hiGrade) result.append(el('p','可能等级　' + (loGrade === hiGrade ? loGrade : loGrade + ' 至 ' + hiGrade)));
        const official = levelRange(data.official,levels);
        if (official && (est.before[0] > official[1] || est.before[1] < official[0])) result.append(el('p','本规则算出的原总评与官网等级不符，请向老师核对类别内算法。','warning'));
        if (data.transfers && finite(data.transferWeight)) result.append(el('p','按当前班级占课程 '+data.transferWeight+'% 折算，整门课程约变化 '+rangeText(...est.delta.map(n=>n * data.transferWeight / 100),signed)+' 个百分点。'));
      } catch(e) { result.append(el('p',e.message)); }
    }
    function selectRow() {
      const r = rows[Number(select.value)];
      old.value = r.exact ? percent(r.lo) : ''; old.readOnly = !!r.exact;
      old.placeholder = r.unknown ? '可选' : rangeText(r.lo,r.hi) + '（可留空）';
      next.value = ''; next.placeholder = levels.length ? '例如 95 或 ' + levels.at(-1).levelName : '例如 95'; update();
    }
    select.addEventListener('change',selectRow); old.addEventListener('input',update);
    next.addEventListener('input',update); mode.addEventListener('change',update);
    selectRow();
  }
  const stylesheet = `
    :host { color-scheme: light; }
    dialog { margin:auto; padding:0; width:min(490px,94vw); max-height:90vh; border:1px solid #cedbd7; border-radius:17px; background:#fff; color:#193830; box-shadow:0 24px 80px #123e3733; font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif; }
    dialog::backdrop { background:rgba(15,35,32,.38); }
    .screen { padding:22px 26px 24px; }
    header { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:18px; }
    h2 { margin:0; font-weight:700; line-height:1.2; font-size:23px; }
    button, select, input { font:inherit; color:inherit; border-radius:8px; }
    button { cursor:pointer; background:#f1f5f3; padding:5px 10px; border:1px solid #d8e3de; }
    button:hover { background:#e6f0eb; }
    button:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible { outline:3px solid #68af97; outline-offset:2px; }
    label { display:grid; gap:5px; min-width:0; margin-bottom:12px; font-size:13px; font-weight:600; }
    input,select { box-sizing:border-box; width:100%; min-width:0; height:38px; border:1px solid #b7cbc4; padding:5px 9px; background:#fff; font-weight:400; }
    input[readonly] { background:#f6f8f6; }
    .pair { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
    p { margin:6px 0; }
    .official { color:#285e51; font-weight:650; margin:3px 0 16px; }
    .meta { margin:-6px 0 13px; font-size:12px; color:#586e64; }
    .result { border:1px solid #cbe2d6; padding:14px 16px; color:#154f3d; background:#edf6f0; border-radius:10px; }
    .result p { font-size:13px; }
    strong { display:block; font-size:25px; font-weight:720; }
    .kicker { font-size:12px; }
    details { margin-top:16px; color:#52665d; font-size:12px; }
    details p { margin-top:9px; }
    summary { font-size:13px; font-weight:600; cursor:pointer; margin-bottom:9px; }
    .warning { color:#844c0b; }
    @media(max-width:400px){ .screen{padding:17px;} }
  `;

  let active = null, requestId = 0;
  function open() {
    if (active) return;
    const host = el('div'); host.id = 'bxb-grade-simulator';
    const shadow = host.attachShadow({mode:'open'}), style = el('style',stylesheet);
    const dialog = el('dialog'); dialog.setAttribute('aria-label','课程成绩试算');
    const screen = el('div','','screen'), header = el('header'), close = el('button','关闭');
    close.type = 'button'; close.addEventListener('click',() => dialog.close());
    header.append(el('h2','课程成绩试算'),close); screen.append(header);
    const courseSelect = el('select');
    const storedCourses = read('subjectList'), current = read('curSubject');
    const courses = Array.isArray(storedCourses) && storedCourses.length ? storedCourses : current?.id ? [current] : [];
    courses.forEach((c,i) => option(courseSelect,i,c.cnName || c.enName || '课程 ' + (i+1)));
    const index = courses.findIndex(c=>c.id === current?.id && c.classId === current?.classId);
    courseSelect.selectedIndex = Math.max(0,index);
    field(screen,'课程',courseSelect);
    const content = el('div'); screen.append(content);
    dialog.append(screen); shadow.append(style,dialog); document.body.append(host);
    active = dialog; dialog.showModal();
    dialog.addEventListener('close',()=>{requestId++;active = null; host.remove();});
    dialog.addEventListener('click',e=>{if(e.target===dialog) {const r=dialog.getBoundingClientRect(); if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) dialog.close();}});
    async function refresh() {
      const req = ++requestId;
      content.replaceChildren(el('p','正在读取课程成绩…','meta'));
      try {
        if (!courses.length) throw new Error('请先登录官网并选择学期。');
        const data = await loadCourse(courses[courseSelect.selectedIndex]);
        if (req !== requestId) return;
        content.replaceChildren(); drawSimulator(content,data);
      } catch(e) {
        if (req !== requestId) return;
        const retry = el('button','重新读取'); retry.type='button'; retry.addEventListener('click',refresh);
        content.replaceChildren(el('p', e instanceof TypeError || e.name === 'TimeoutError' ? '与官网连接失败，请检查网络后重试。' : e.message),retry);
      }
    }
    courseSelect.addEventListener('change',refresh);
    refresh();
  }

  let queued = false, lastAuto = '';
  function install() {
    queued = false;
    if (location.pathname.replace(/\/$/,'') !== '/achievement_list') {
      lastAuto = '';
      if (active) active.close();
      return;
    }
    const tabs = document.querySelector('.achievement_container .tabs_container');
    if (!tabs) return;
    if (!tabs.parentElement.querySelector('[data-bxb-grade-open]')) {
      const button = el('button','成绩试算');
      button.dataset.bxbGradeOpen=''; button.type='button';
      Object.assign(button.style,{background:'#eaf4ef',color:'#1a654e',border:'1px solid #c6ded2',borderRadius:'7px',padding:'6px 12px',margin:'0 auto 0 12px',cursor:'pointer',fontSize:'13px'});
      button.addEventListener('click',open); tabs.after(button);
    }
    if (new URLSearchParams(location.search).get('bxb-helper') === 'grades' && lastAuto !== location.href) {
      lastAuto = location.href; open();
    }
  }
  function queue() { if (!queued) { queued=true; requestAnimationFrame(install); } }
  function start() {
    install();
    new MutationObserver(queue).observe(document.body,{childList:true,subtree:true});
    window.addEventListener('popstate',queue);
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded',start,{once:true});
})();
