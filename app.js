/* 应用主逻辑：状态 / 界面 / 交互，全部数据留在本机 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const CAUSES = ['概念不清', '计算失误', '审题偏差', '思路卡壳', '记忆模糊', '粗心笔误', '时间不够', '其他'];
  const LEVELS = ['未掌握', '模糊', '已掌握'];
  const STEPS = [1, 2, 4, 7, 15, 30];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => new Date().toLocaleDateString('sv-SE');
  function addDays(dateStr, n) {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return d.toLocaleDateString('sv-SE');
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  let items = [];
  let settings = {};
  let selection = new Set();
  let editing = null;
  let crop = { x: 0, y: 0, w: 1, h: 1 };
  let stitchList = [];
  let reviewQueue = [], reviewPos = 0;
  let filter = { mode: 'all', subject: '', cause: '', text: '' };

  const DEFAULTS = {
    subject: '数学', perPage: 1, hiRes: true, writeMode: true,
    showNote: true, redo: true, smartPage: true, exportAll: false
  };

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2400);
  }
  function progress(msg) {
    const p = $('progress');
    if (!msg) { p.style.display = 'none'; return; }
    p.style.display = 'block'; p.textContent = msg;
  }
  function strip(it) {
    const o = {};
    for (const k in it) if (k.charAt(0) !== '_') o[k] = it[k];
    return o;
  }
  function nextOrder() { return items.reduce((m, x) => Math.max(m, x.order || 0), 0) + 1; }
  function due(it) { return (it.reviewAt || '') <= today(); }
  function makeItem(src, name, base) {
    const t = today();
    return Object.assign({
      id: uid(), src, name: name || '', order: nextOrder(),
      subject: settings.subject || '数学', knowledge: '', date: t,
      cause: CAUSES[0], level: '未掌握', difficulty: 3, note: '',
      reviewStage: 0, wrongCount: 0, reviewAt: t,
      rot: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, mode: 'original',
      bright: 1.05, contrast: 1.35, threshold: 175, createdAt: Date.now()
    }, base || {});
  }
  async function saveItem(it) {
    try { await CT.db.put(strip(it)); }
    catch (e) { console.warn(e); toast('本机保存失败，请导出存档备份'); }
  }
  async function saveSettings() {
    try { await CT.db.setConf('settings', settings); } catch (e) { console.warn(e); }
  }
  function thumbKey(it) {
    return [it.src.slice(-40), it.rot, it.crop.x, it.crop.y, it.crop.w, it.crop.h,
      it.mode, it.bright, it.contrast, it.threshold].join('|');
  }

  /* ================= 初始化 ================= */
  async function init() {
    await CT.db.open();
    settings = Object.assign({}, DEFAULTS, (await CT.db.getConf('settings')) || {});
    const rows = await CT.db.getAll();
    items = rows.sort((a, b) => (a.order || 0) - (b.order || 0));

    if (CT.db.isMemory()) {
      $('dbTip').textContent = '⚠️ 当前环境不能写本地数据库（常见于直接双击打开或隐私模式），本次为临时模式，刷新会丢。部署到 HTTPS 后恢复正常。';
    }
    syncSettingsUI();
    renderAll();
    fillSelects();
  }

  /* ================= 设置 ================= */
  function syncSettingsUI() {
    $('setSubject').value = settings.subject;
    $('setPerPage').value = String(settings.perPage);
    $('setDpi').value = settings.hiRes ? '200' : '150';
    $('setWrite').value = settings.writeMode ? '1' : '0';
    $('setNote').checked = settings.showNote;
    $('setRedo').checked = settings.redo;
    $('setSmart').checked = settings.smartPage;
    $('setAll').checked = settings.exportAll;
    $('sumSub').textContent = `${settings.perPage} 题/页 · ${settings.smartPage ? '题目不跨页' : '连续跨页'} · ${settings.showNote ? '带答案' : '不带答案'}`;
  }
  function bindSettings() {
    const on = (id, key, conv) => $(id).addEventListener('change', e => {
      settings[key] = conv ? conv(e.target.value) : e.target.checked;
      syncSettingsUI(); saveSettings();
    });
    $('setSubject').addEventListener('input', e => { settings.subject = e.target.value; saveSettings(); });
    on('setPerPage', 'perPage', Number);
    on('setDpi', 'hiRes', v => v === '200');
    on('setWrite', 'writeMode', v => v === '1');
    on('setNote', 'showNote');
    on('setRedo', 'redo');
    on('setSmart', 'smartPage');
    on('setAll', 'exportAll');
    $('btnApplySubject').addEventListener('click', async () => {
      for (const it of items) { it.subject = settings.subject; await saveItem(it); }
      renderAll(); toast('科目已应用到全部');
    });
  }

  /* ================= 筛选 ================= */
  function filtered() {
    return items.filter(it => {
      if (filter.mode === 'due' && !due(it)) return false;
      if (filter.mode === 'weak' && it.level === '已掌握') return false;
      if (filter.mode === 'done' && it.level !== '已掌握') return false;
      if (filter.subject && it.subject !== filter.subject) return false;
      if (filter.cause && it.cause !== filter.cause) return false;
      if (filter.text) {
        const s = ((it.knowledge || '') + ' ' + (it.note || '') + ' ' + (it.subject || '')).toLowerCase();
        if (!s.includes(filter.text.toLowerCase())) return false;
      }
      return true;
    });
  }
  function fillSelects() {
    const subs = [...new Set(items.map(i => i.subject).filter(Boolean))].sort();
    const cs = [...new Set(items.map(i => i.cause).filter(Boolean))].sort();
    const fs = $('filterSubject'), fc = $('filterCause');
    fs.innerHTML = '<option value="">全部科目</option>' + subs.map(s => `<option${s === filter.subject ? ' selected' : ''}>${esc(s)}</option>`).join('');
    fc.innerHTML = '<option value="">全部错因</option>' + cs.map(s => `<option${s === filter.cause ? ' selected' : ''}>${esc(s)}</option>`).join('');
  }
  function bindFilters() {
    $('filterSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-f]'); if (!b) return;
      filter.mode = b.dataset.f;
      [...$('filterSeg').children].forEach(x => x.classList.toggle('on', x === b));
      renderAll();
    });
    $('filterSubject').addEventListener('change', e => { filter.subject = e.target.value; renderAll(); });
    $('filterCause').addEventListener('change', e => { filter.cause = e.target.value; renderAll(); });
    $('filterText').addEventListener('input', e => { filter.text = e.target.value.trim(); renderAll(); });
  }

  /* ================= 列表 ================= */
  function renderAll() {
    fillSelects();
    renderGrid();
    const f = filtered();
    $('count').textContent = items.length + ' 张';
    $('filteredCount').textContent = `筛选出 ${f.length} 题`;
    $('emptyBox').style.display = items.length ? 'none' : 'block';
    $('btnPdf').disabled = !f.length && !settings.exportAll;
    $('selCount').textContent = selection.size ? `(${selection.size})` : '';
    $('btnStitch').disabled = selection.size < 2;
    $('btnPdf').textContent = `生成 PDF${f.length ? ' · ' + (settings.exportAll ? items.length : f.length) + '题' : ''}`;
  }

  async function renderGrid() {
    const grid = $('grid');
    const list = filtered();
    grid.innerHTML = '';
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const card = document.createElement('div');
      card.className = 'card' + (selection.has(it.id) ? ' sel' : '');
      const lvColor = it.level === '已掌握' ? '#16a34a' : it.level === '模糊' ? '#f59e0b' : '#ef4444';
      card.innerHTML =
        `<img alt="">` +
        `<span class="num">${i + 1}</span>` +
        `<span class="cause">${esc(it.cause || '')}</span>` +
        `<span class="lv" style="background:${lvColor}"></span>` +
        `<button class="del" aria-label="删除">×</button>` +
        `<div class="pick">${selection.has(it.id) ? '✓' : '+'}</div>`;
      card.querySelector('.del').addEventListener('click', async e => {
        e.stopPropagation();
        items = items.filter(x => x.id !== it.id);
        selection.delete(it.id);
        await CT.db.del(it.id);
        renderAll();
      });
      card.querySelector('.pick').addEventListener('click', e => {
        e.stopPropagation();
        if (selection.has(it.id)) selection.delete(it.id); else selection.add(it.id);
        renderAll();
      });
      card.addEventListener('click', () => openEditor(it.id));
      grid.appendChild(card);
      const img = card.querySelector('img');
      img.src = it._thumb || it.src;
      // 生成增强后的缩略图，保证网格与 PDF 观感一致
      const key = thumbKey(it);
      if (it._thumbKey !== key) {
        CT.image.attach(it).then(() => {
          const c = CT.image.process(it, 260, true);
          if (c) { it._thumb = c.toDataURL('image/jpeg', 0.72); it._thumbKey = key; }
          if (img.isConnected) img.src = it._thumb || it.src;
        }).catch(() => {});
      }
    }
  }

  /* ================= 导入 ================= */
  async function addFiles(files) {
    const fs = Array.from(files || []).filter(f => f.type && f.type.startsWith('image/'));
    if (!fs.length) return;
    const btn = $('btnAdd'), old = btn.textContent;
    btn.textContent = '处理中…';
    for (const f of fs) {
      try {
        const src = await CT.image.fileToDataURL(f);
        const it = makeItem(src, f.name);
        await saveItem(it);
        items.push(it);
      } catch (e) { console.warn(e); }
    }
    btn.textContent = old;
    renderAll();
    toast(`已加入 ${fs.length} 张`);
  }
  function bindAdd() {
    $('btnAdd').addEventListener('click', () => $('fileInput').click());
    $('btnCam').addEventListener('click', () => $('camInput').click());
    const ch = e => { const fs = Array.from(e.target.files || []); e.target.value = ''; addFiles(fs); };
    $('fileInput').addEventListener('change', ch);
    $('camInput').addEventListener('change', ch);
    let depth = 0;
    const show = on => { $('dropHint').style.display = on ? 'block' : 'none'; };
    const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    document.addEventListener('dragenter', e => { if (hasFiles(e)) { e.preventDefault(); depth++; show(true); } });
    document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
    document.addEventListener('dragleave', e => { e.preventDefault(); if (--depth <= 0) { depth = 0; show(false); } });
    document.addEventListener('drop', e => {
      if (!hasFiles(e) || !e.dataTransfer.files.length) return;
      e.preventDefault(); depth = 0; show(false); addFiles(Array.from(e.dataTransfer.files));
    });
    document.addEventListener('paste', e => {
      const fs = Array.from((e.clipboardData && e.clipboardData.files) || []);
      if (fs.length) { e.preventDefault(); addFiles(fs); }
    });
  }

  /* ================= 编辑器 ================= */
  function syncCrop() {
    const b = $('cropBox');
    b.style.left = (crop.x * 100) + '%'; b.style.top = (crop.y * 100) + '%';
    b.style.width = (crop.w * 100) + '%'; b.style.height = (crop.h * 100) + '%';
  }
  async function drawEditor() {
    if (!editing) return;
    await CT.image.attach(editing);
    const c = CT.image.process(editing, 900, false);
    if (!c) return;
    const cv = $('editCanvas');
    cv.width = c.width; cv.height = c.height;
    cv.getContext('2d').drawImage(c, 0, 0);
    const wrap = $('stageWrap');
    const aw = Math.max(60, wrap.clientWidth - 20), ah = Math.max(60, wrap.clientHeight - 20);
    const s = Math.min(aw / c.width, ah / c.height);
    const st = $('stage');
    st.style.width = Math.round(c.width * s) + 'px';
    st.style.height = Math.round(c.height * s) + 'px';
    syncCrop();
  }
  function fillMeta() {
    document.querySelectorAll('#metaPanel [data-m]').forEach(el => {
      const k = el.dataset.m;
      if (el.tagName === 'SELECT') {
        const opts = k === 'cause' ? CAUSES : k === 'level' ? LEVELS : [1, 2, 3, 4, 5];
        el.innerHTML = opts.map(o => `<option value="${esc(o)}">${k === 'difficulty' ? '★'.repeat(o) + '☆'.repeat(5 - o) : esc(o)}</option>`).join('');
        el.value = String(editing[k] == null ? (k === 'difficulty' ? 3 : opts[0]) : editing[k]);
      } else el.value = editing[k] == null ? '' : editing[k];
    });
    $('edBright').value = editing.bright; $('vBright').textContent = Number(editing.bright).toFixed(2);
    $('edContrast').value = editing.contrast; $('vContrast').textContent = Number(editing.contrast).toFixed(2);
    $('edModes').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === editing.mode));
    $('edReviewAt').textContent = `下次复习 ${editing.reviewAt || '—'} · 错 ${editing.wrongCount || 0} 次`;
  }
  async function openEditor(id) {
    const it = items.find(x => x.id === id);
    if (!it) return;
    editing = it;
    crop = Object.assign({}, it.crop || { x: 0, y: 0, w: 1, h: 1 });
    $('editor').classList.add('show');
    document.body.style.overflow = 'hidden';
    fillMeta();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await drawEditor();
  }
  function closeEditor() {
    $('editor').classList.remove('show');
    document.body.style.overflow = '';
    editing = null;
  }
  function bindEditor() {
    // 四角 + 整体拖动
    const bind = (el, mode) => el.addEventListener('pointerdown', e => {
      if (!editing) return;
      e.preventDefault(); e.stopPropagation();
      const rect = $('stage').getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, c0 = Object.assign({}, crop), MIN = .06;
      function move(ev) {
        ev.preventDefault();
        const dx = (ev.clientX - sx) / rect.width, dy = (ev.clientY - sy) / rect.height;
        if (mode === 'move') {
          crop.x = clamp(c0.x + dx, 0, 1 - c0.w);
          crop.y = clamp(c0.y + dy, 0, 1 - c0.h);
        } else {
          let l = c0.x, t = c0.y, r = c0.x + c0.w, b = c0.y + c0.h;
          if (mode.indexOf('n') >= 0) t = clamp(c0.y + dy, 0, b - MIN);
          if (mode.indexOf('s') >= 0) b = clamp(c0.y + c0.h + dy, t + MIN, 1);
          if (mode.indexOf('w') >= 0) l = clamp(c0.x + dx, 0, r - MIN);
          if (mode.indexOf('e') >= 0) r = clamp(c0.x + c0.w + dx, l + MIN, 1);
          crop.x = l; crop.y = t; crop.w = r - l; crop.h = b - t;
        }
        syncCrop();
      }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
      }
      document.addEventListener('pointermove', move, { passive: false });
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
    bind($('cropBox'), 'move');
    document.querySelectorAll('.h').forEach(h => bind(h, h.dataset.h));

    $('edModes').addEventListener('click', async e => {
      const b = e.target.closest('button[data-m]'); if (!b || !editing) return;
      editing.mode = b.dataset.m;
      if (editing.mode === 'clear') { editing.bright = 1.05; editing.contrast = 1.35; }
      if (editing.mode === 'bw') { editing.bright = 1; editing.contrast = 1.6; editing.threshold = 175; }
      if (editing.mode === 'erase') { editing.bright = 1.02; editing.contrast = 1.45; }
      if (editing.mode === 'original') { editing.bright = 1; editing.contrast = 1; }
      $('edBright').value = editing.bright; $('vBright').textContent = Number(editing.bright).toFixed(2);
      $('edContrast').value = editing.contrast; $('vContrast').textContent = Number(editing.contrast).toFixed(2);
      $('edModes').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      await drawEditor();
    });
    const slider = (id, key, lab) => $(id).addEventListener('input', async e => {
      if (!editing) return;
      editing[key] = Number(e.target.value);
      $(lab).textContent = Number(editing[key]).toFixed(2);
      if (key === 'contrast' && editing.mode === 'bw') editing.threshold = clamp(210 - (editing.contrast - 1) * 90, 110, 230);
      await drawEditor();
    });
    slider('edBright', 'bright', 'vBright');
    slider('edContrast', 'contrast', 'vContrast');

    $('edRotate').addEventListener('click', async () => {
      if (!editing) return;
      editing.rot = ((editing.rot || 0) + 90) % 360;
      crop = { x: 0, y: 0, w: 1, h: 1 };
      await drawEditor();
    });
    $('edReset').addEventListener('click', () => { crop = { x: 0, y: 0, w: 1, h: 1 }; syncCrop(); });
    $('edAuto').addEventListener('click', () => {
      if (!editing) return;
      const c = CT.image.autoCrop(editing);
      if (!c) return toast('没找到明显字迹边界');
      crop = c; syncCrop(); toast('已框住字迹，可再拖动微调');
    });
    $('edLeft').addEventListener('click', async () => {
      if (!editing) return;
      const i = items.indexOf(editing);
      if (i <= 0) return toast('已经在最前面');
      const a = items[i - 1], b = items[i], t = a.order;
      a.order = b.order; b.order = t;
      await saveItem(a); await saveItem(b);
      items.sort((x, y) => x.order - y.order);
      renderAll(); toast('已前移');
    });
    $('edDelete').addEventListener('click', async () => {
      if (!editing) return;
      const id = editing.id;
      items = items.filter(x => x.id !== id);
      selection.delete(id);
      await CT.db.del(id);
      closeEditor(); renderAll();
    });
    $('edSplit').addEventListener('click', async () => {
      if (!editing) return;
      await CT.image.attach(editing);
      const c = CT.image.process(editing, 1400, true);
      if (!c) return;
      const r = CT.image.splitByBands(c, { minSeg: 0.035 });
      if (r.images.length < 2) return toast('没找到题目之间的空白带，可用四角手动裁剪');
      if (!confirm(`检测到 ${r.images.length} 道题，把这张长图拆成独立题目？`)) return;
      const base = {
        subject: editing.subject, knowledge: editing.knowledge, date: editing.date,
        cause: editing.cause, level: editing.level, difficulty: editing.difficulty,
        note: editing.note, reviewStage: editing.reviewStage, wrongCount: editing.wrongCount,
        reviewAt: editing.reviewAt
      };
      const oldId = editing.id;
      items = items.filter(x => x.id !== oldId);
      await CT.db.del(oldId);
      for (const src of r.images) {
        const it = makeItem(src, '切题', base);
        await saveItem(it); items.push(it);
      }
      closeEditor(); renderAll(); toast(`已拆成 ${r.images.length} 道独立题目`);
    });
    $('edReviewBtn').addEventListener('click', () => { if (editing) openReview([editing]); });
    $('edCancel').addEventListener('click', closeEditor);
    $('edApply').addEventListener('click', async () => {
      if (!editing) return;
      editing.crop = Object.assign({}, crop);
      await saveItem(editing);
      editing._thumbKey = null;
      closeEditor(); renderAll(); toast('已保存');
    });
    document.querySelectorAll('#metaPanel [data-m]').forEach(el => {
      el.addEventListener('input', () => {
        if (!editing) return;
        let v = el.value;
        if (el.dataset.m === 'difficulty') v = Number(v);
        editing[el.dataset.m] = v;
        if (el.dataset.m === 'level' || el.dataset.m === 'cause') renderAll();
      });
    });
    window.addEventListener('resize', () => { if (editing) drawEditor(); });
  }

  /* ================= 跨页拼接 ================= */
  async function stitchPreview() {
    if (stitchList.length < 2) return null;
    const cs = [];
    for (const it of stitchList) {
      await CT.image.attach(it);
      const c = CT.image.process(it, 1400, true);
      if (c) cs.push(c);
    }
    if (cs.length < 2) return null;
    return CT.image.stitch(cs, {
      overlap: Number($('stOverlap').value),
      gap: Number($('stGap').value),
      feather: $('stFeather').checked
    });
  }
  async function drawStitchPreview() {
    const c = await stitchPreview();
    if (!c) return;
    const cv = $('stitchCanvas');
    cv.width = c.width; cv.height = c.height;
    cv.getContext('2d').drawImage(c, 0, 0);
    $('vOverlap').textContent = $('stOverlap').value + ' px';
    $('vGap').textContent = $('stGap').value + ' px';
  }
  async function openStitch() {
    stitchList = items.filter(i => selection.has(i.id)).sort((a, b) => a.order - b.order);
    if (stitchList.length < 2) return toast('先点卡片右下角「+」选中至少 2 张');
    $('stitchModal').classList.add('show');
    document.body.style.overflow = 'hidden';
    await drawStitchPreview();
  }
  function closeStitch() {
    $('stitchModal').classList.remove('show');
    document.body.style.overflow = '';
  }
  function bindStitch() {
    $('btnStitch').addEventListener('click', openStitch);
    $('stCancel').addEventListener('click', closeStitch);
    ['stOverlap', 'stGap', 'stFeather'].forEach(id => $(id).addEventListener('input', drawStitchPreview));
    $('stSwap').addEventListener('click', async () => { stitchList.reverse(); await drawStitchPreview(); });
    $('stApply').addEventListener('click', async () => {
      const c = await stitchPreview();
      if (!c) return toast('拼接失败，请重新选择');
      const src = CT.image.canvasToDataURL(c, 0.92);
      const first = stitchList[0];
      const it = makeItem(src, '跨页拼接', {
        subject: first.subject, knowledge: first.knowledge, date: first.date,
        cause: first.cause, level: first.level, difficulty: first.difficulty,
        note: first.note, reviewAt: first.reviewAt, reviewStage: first.reviewStage,
        wrongCount: first.wrongCount
      });
      await saveItem(it);
      if (!$('stKeep').checked) {
        for (const old of stitchList) { items = items.filter(x => x.id !== old.id); await CT.db.del(old.id); }
      }
      items.push(it);
      items.sort((a, b) => a.order - b.order);
      selection.clear();
      closeStitch(); renderAll();
      toast($('stKeep').checked ? '已追加合并题' : '已合并为一题');
    });
  }

  /* ================= 复习 ================= */
  function openReview(queue) {
    let q = (queue && queue.length) ? queue.slice() : items.filter(due).sort((a, b) => (a.reviewAt || '').localeCompare(b.reviewAt || ''));
    if (!q.length) q = items.filter(i => i.level !== '已掌握');
    reviewQueue = q;
    if (!reviewQueue.length) return toast('没有需要复习的题 🎉');
    reviewPos = 0;
    $('reviewModal').classList.add('show');
    document.body.style.overflow = 'hidden';
    showReview();
  }
  function showReview() {
    const it = reviewQueue[reviewPos];
    if (!it) { closeReview(); return toast('这一轮复习完成'); }
    $('rvIdx').textContent = `${reviewPos + 1} / ${reviewQueue.length} · ${esc(it.subject || '')}`;
    $('rvImg').src = it._thumb || it.src;
    $('rvNote').hidden = true;
    $('rvNote').textContent = `【错因】${it.cause || '—'}\n【正解 / 复盘】${it.note || '（暂无）'}`;
    $('rvShow').hidden = false;
    $('rvBtns').hidden = true;
  }
  function closeReview() {
    $('reviewModal').classList.remove('show');
    document.body.style.overflow = '';
  }
  async function applyReview(result) {
    const it = reviewQueue[reviewPos];
    if (!it) return;
    let st = it.reviewStage || 0;
    if (result === 'good') {
      st = Math.min(STEPS.length - 1, st + 1);
      it.level = st >= STEPS.length - 1 ? '已掌握' : '模糊';
    } else if (result === 'vague') {
      it.level = '模糊';
    } else {
      st = 0; it.wrongCount = (it.wrongCount || 0) + 1; it.level = '未掌握';
    }
    it.reviewStage = st;
    it.reviewAt = addDays(today(), STEPS[st]);
    await saveItem(it);
    reviewPos++;
    showReview();
  }
  function bindReview() {
    $('btnReview').addEventListener('click', () => openReview());
    $('rvClose').addEventListener('click', closeReview);
    $('rvShow').addEventListener('click', () => { $('rvNote').hidden = false; $('rvBtns').hidden = false; $('rvShow').hidden = true; });
    $('rvBtns').addEventListener('click', e => {
      const b = e.target.closest('button[data-r]');
      if (b) applyReview(b.dataset.r);
    });
  }

  /* ================= 学情统计 ================= */
  function barRow(k, v, max) {
    return `<div class="bar-row"><span class="k">${esc(k)}</span><span class="track"><span class="fill" style="width:${max ? Math.round(v / max * 100) : 0}%"></span></span><span class="v">${v}</span></div>`;
  }
  function groupCount(key) {
    const m = new Map();
    items.forEach(i => { const k = i[key] || '未填'; m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }
  function openStats() {
    const total = items.length, done = items.filter(i => i.level === '已掌握').length;
    const dueList = items.filter(due);
    const causes = groupCount('cause'), subs = groupCount('subject');
    const maxC = Math.max(1, ...causes.map(x => x[1])), maxS = Math.max(1, ...subs.map(x => x[1]));
    const weak = items.filter(i => i.level !== '已掌握').sort((a, b) => (b.wrongCount || 0) - (a.wrongCount || 0)).slice(0, 5);
    const html =
      `<div class="stat-cards">
        <div class="stat-card"><b>${total}</b><span>累计错题</span></div>
        <div class="stat-card"><b>${dueList.length}</b><span>今日待复习</span></div>
        <div class="stat-card"><b>${done}</b><span>已掌握</span></div>
        <div class="stat-card"><b>${total ? Math.round(done / total * 100) : 0}%</b><span>掌握率</span></div>
      </div>
      <div class="stat-sec"><h3>按错因分布</h3>${causes.map(([k, v]) => barRow(k, v, maxC)).join('') || '<p class="tip">暂无数据</p>'}</div>
      <div class="stat-sec"><h3>按科目分布</h3>${subs.map(([k, v]) => barRow(k, v, maxS)).join('') || '<p class="tip">暂无数据</p>'}</div>
      <div class="stat-sec"><h3>顽固错题 Top 5（按错误次数）</h3>${weak.map(i => `<div class="bar-row"><span class="k">${esc(i.knowledge || i.subject || '—')}</span><span class="track"><span class="fill" style="width:${Math.min(100, (i.wrongCount || 0) * 20)}%"></span></span><span class="v">${i.wrongCount || 0}</span></div>`).join('') || '<p class="tip">暂无数据</p>'}</div>
      <div class="stat-sec"><h3>今日待复习（点开可复习）</h3>${dueList.slice(0, 12).map(i => `<div class="due-item" data-id="${esc(i.id)}"><img src="${esc(i._thumb || i.src)}" alt=""><div><b>${esc(i.subject || '')} · ${esc(i.knowledge || i.cause || '')}</b><br><span class="mini">下次 ${esc(i.reviewAt || '')} · 错 ${i.wrongCount || 0} 次</span></div></div>`).join('') || '<p class="tip">今天没有到期的题</p>'}</div>`;
    $('statsBody').innerHTML = html;
    $('statsBody').querySelectorAll('.due-item').forEach(el => el.addEventListener('click', () => {
      const it = items.find(x => x.id === el.dataset.id);
      if (it) { $('statsModal').classList.remove('show'); openReview([it]); }
    }));
    $('statsModal').classList.add('show');
    document.body.style.overflow = 'hidden';
  }
  function bindStats() {
    $('btnStats').addEventListener('click', openStats);
    $('saClose').addEventListener('click', () => { $('statsModal').classList.remove('show'); document.body.style.overflow = ''; });
  }

  /* ================= 存档 ================= */
  function bindArchive() {
    $('btnExport').addEventListener('click', async () => {
      if (!items.length) return toast('还没有内容');
      const text = await CT.db.exportAll();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = `错题本存档_${today()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });
    $('btnImport').addEventListener('click', () => $('archiveInput').click());
    $('archiveInput').addEventListener('change', e => {
      const f = e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = async () => {
        try {
          const o = await CT.db.importAll(r.result);
          settings = Object.assign({}, DEFAULTS, o.settings || settings);
          const rows = await CT.db.getAll();
          items = rows.sort((a, b) => (a.order || 0) - (b.order || 0));
          syncSettingsUI(); renderAll();
          toast(`已载入 ${o.count} 道题`);
        } catch (err) { toast('存档读取失败：' + err.message); }
      };
      r.readAsText(f); e.target.value = '';
    });
    $('btnClear').addEventListener('click', async () => {
      if (!confirm('清空本机全部错题？建议先导出存档。')) return;
      await CT.db.clear();
      items = []; selection.clear(); renderAll(); toast('已清空');
    });
  }

  /* ================= 生成 PDF ================= */
  async function genPdf(preview) {
    const list = settings.exportAll ? items : filtered();
    if (!list.length) return toast('当前筛选没有题目');
    const opt = {
      perPage: settings.perPage, hiRes: settings.hiRes,
      showNote: settings.showNote, redo: settings.redo,
      writeMode: settings.writeMode, smartPage: settings.smartPage,
      preview
    };
    const btn = $('btnPdf'); btn.disabled = true;
    progress('准备中…');
    try {
      const r = await CT.pdf.generate(list, opt, (msg) => progress(msg));
      progress('');
      toast(`${preview ? '预览' : '已生成'} ${r.pages} 页 PDF`);
    } catch (err) {
      progress('');
      toast('生成失败：' + err.message);
      console.error(err);
    } finally {
      btn.disabled = false;
      renderAll();
    }
  }
  function bindPdf() {
    $('btnPdf').addEventListener('click', () => genPdf(false));
    $('btnPreview').addEventListener('click', () => genPdf(true));
  }

  /* ================= 启动 ================= */
  const ua = navigator.userAgent.toLowerCase();
  if (/micromessenger|qq\/|weibo|dingtalk|alipay|yuanbao|qqbrowser|ucbrowser|baiduboxapp|wework/.test(ua)) {
    $('envTip').style.display = 'block';
  }
  bindSettings(); bindFilters(); bindAdd(); bindEditor(); bindStitch();
  bindReview(); bindStats(); bindArchive(); bindPdf();
  init();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(e => console.warn('SW 注册失败', e)));
  }
})();
