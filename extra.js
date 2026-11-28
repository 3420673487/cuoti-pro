/* 扩展层：批量管理 / 今日复习卷 / 学习记录 / 数据体检 / 清单导出
   只做增量，不改动 app.js、pdf.js、image.js 的原有逻辑 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const BASE_CAUSES = ['概念不清', '计算失误', '审题偏差', '思路卡壳', '记忆模糊', '粗心笔误', '时间不够', '其他'];
  const today = () => new Date().toLocaleDateString('sv-SE');
  const dstr = ms => new Date(ms).toLocaleDateString('sv-SE');
  const uidate = s => (s || '').slice(0, 10);

  let rows = [];          // 当前数据库快照
  let sel = new Set();    // 批量选择
  let extraCauses = [];   // 用户自建的错因

  function toast(msg) {
    const t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._xt); t._xt = setTimeout(() => t.classList.remove('show'), 2600);
  }

  async function loadRows() {
    try { rows = (await CT.db.getAll()).sort((a, b) => (a.order || 0) - (b.order || 0)); }
    catch (e) { rows = []; }
    extraCauses = [...new Set([
      ...(JSON.parse(localStorage.getItem('xt_extra_causes') || '[]')),
      ...rows.map(r => r.cause).filter(c => c && BASE_CAUSES.indexOf(c) < 0)
    ])];
    return rows;
  }

  async function getSettings() {
    const s = (await CT.db.getConf('settings')) || {};
    return Object.assign({ perPage: 1, hiRes: true, showNote: true, redo: true, writeMode: true, smartPage: true }, s);
  }

  function pdfOpt(s) {
    return {
      perPage: s.perPage, hiRes: s.hiRes, showNote: s.showNote, redo: s.redo,
      writeMode: s.writeMode, smartPage: s.smartPage, preview: false
    };
  }

  async function makePdf(list, tipHost, doneMsg) {
    if (!list.length) { toast('没有可导出的题'); return; }
    const s = await getSettings();
    const host = tipHost || $('progress');
    const show = m => { if (host) host.textContent = m; };
    try {
      show('准备中…');
      const r = await CT.pdf.generate(list, pdfOpt(s), m => show(m));
      toast(`${doneMsg || '已生成'} · 共 ${r.pages} 页，开始下载`);
    } catch (e) {
      toast('生成失败：' + e.message);
      console.warn(e);
    } finally {
      show('');
    }
  }

  /* ================= 入口按钮 & 备份提醒 ================= */
  function injectEntry() {
    const right = document.querySelector('header .head-right');
    if (right && !$('xtToolBtn')) {
      const b = document.createElement('button');
      b.id = 'xtToolBtn'; b.className = 'icon-btn'; b.title = '更多工具'; b.textContent = '🧰';
      right.insertBefore(b, right.firstChild);
      b.addEventListener('click', openSheet);
    }
    const tip = document.createElement('div');
    tip.id = 'xtBackupTip';
    tip.innerHTML = '<span id="xtBackupText"></span><button id="xtBackupNow">立即导出</button>';
    const main = document.querySelector('main');
    if (main && main.parentNode) main.parentNode.insertBefore(tip, main);
    $('xtBackupNow').addEventListener('click', () => {
      const btn = $('btnExport');
      if (btn) btn.click();
    });
    document.addEventListener('click', e => {
      const t = e.target.closest && e.target.closest('#btnExport');
      if (t) {
        localStorage.setItem('xt_last_export', String(Date.now()));
        setTimeout(checkBackup, 800);
      }
    }, true);
    // 题数变化（导入 / 删除）后重新评估备份提醒
    const cnt = $('count');
    if (cnt && cnt.parentNode) {
      let t = null;
      new MutationObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => { loadRows().then(checkBackup); }, 700);
      }).observe(cnt, { childList: true, characterData: true, subtree: true });
    }
    checkBackup();
  }

  function checkBackup() {
    const tip = $('xtBackupTip'); if (!tip) return;
    if (!rows.length) { tip.classList.remove('show'); return; }
    const last = Number(localStorage.getItem('xt_last_export') || 0);
    const days = last ? Math.floor((Date.now() - last) / 86400000) : -1;
    if (days === 0) { tip.classList.remove('show'); return; }
    const txt = days < 0 ? `你已经有 ${rows.length} 道题，但从未导出过存档。`
      : `上次导出存档是 ${days} 天前（共 ${rows.length} 道题）。`;
    $('xtBackupText').textContent = txt + ' 清缓存 / 换设备 / 卸载浏览器都会让数据消失，点右边备份一份。';
    tip.classList.add('show');
  }

  /* ================= 底部抽屉 ================= */
  function openSheet() {
    loadRows().then(renderSheet);
    $('xtSheetMask').classList.add('show');
  }
  function closeSheet() { $('xtSheetMask').classList.remove('show'); }

  function renderSheet() {
    const dueN = rows.filter(r => (r.reviewAt || '') <= today()).length;
    $('xtSheetDue').textContent = dueN;
    // 热力图
    const heat = $('xtHeat');
    const map = new Map();
    rows.forEach(r => {
      const k = r.createdAt ? dstr(r.createdAt) : uidate(r.date);
      if (k) map.set(k, (map.get(k) || 0) + 1);
    });
    const cells = [];
    const now = new Date();
    for (let i = 34; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const k = d.toLocaleDateString('sv-SE');
      const n = map.get(k) || 0;
      const lv = n === 0 ? '' : n <= 1 ? ' l1' : n <= 3 ? ' l2' : n <= 6 ? ' l3' : ' l4';
      cells.push(`<div class="xt-cell${lv}${i === 0 ? ' today' : ''}" title="${k} · ${n} 题">${n || ''}</div>`);
    }
    heat.innerHTML = cells.join('');
    const totalWeek = [...Array(7)].reduce((acc, _, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      return acc + (map.get(d.toLocaleDateString('sv-SE')) || 0);
    }, 0);
    $('xtHeatSum').textContent = `近 7 天新增 ${totalWeek} 题 · 近 35 天 ${rows.filter(r => {
      const k = r.createdAt ? dstr(r.createdAt) : uidate(r.date);
      const d = new Date(k + 'T00:00:00');
      return (now - d) / 86400000 <= 35;
    }).length} 题`;
    // 数据体检
    renderHealth();
  }

  async function renderHealth() {
    const box = $('xtHealth');
    let usage = 0, quota = 0, persisted = false;
    try {
      const e = await navigator.storage.estimate();
      usage = e.usage || 0; quota = e.quota || 0;
      if (navigator.storage.persisted) persisted = await navigator.storage.persisted();
    } catch (err) { /* 忽略 */ }
    const mb = v => (v / 1048576).toFixed(1);
    const pct = quota ? Math.min(100, usage / quota * 100) : 0;
    const last = Number(localStorage.getItem('xt_last_export') || 0);
    box.innerHTML =
      `<div class="xt-kv">题数 <b>${rows.length}</b> 道 · 占用 <b>${mb(usage)} MB</b>${quota ? ` / 上限约 ${mb(quota)} MB` : ''}</div>
       <div class="xt-meter"><i style="width:${Math.max(2, pct)}%"></i></div>
       <div class="xt-kv">长期存储：<b>${persisted ? '已获准（不会被自动清理）' : '未获准（空间紧张时可能被系统清掉）'}</b></div>
       <div class="xt-kv">上次导出存档：<b>${last ? dstr(last) : '从未'}</b></div>`;
  }

  /* ================= 批量管理 ================= */
  function openBatch() {
    closeSheet();
    loadRows().then(() => {
      sel = new Set();
      $('xtBatch').classList.add('show');
      renderBatch();
    });
  }
  function closeBatch() { $('xtBatch').classList.remove('show'); }

  function renderBatch() {
    const list = $('xtBatchList');
    $('xtBatchCount').textContent = `已选 ${sel.size} / ${rows.length}`;
    if (!rows.length) {
      list.innerHTML = '<p class="xt-note">还没有错题。回到列表先添加图片。</p>';
      $('xtBatchEmpty').hidden = false;
      return;
    }
    $('xtBatchEmpty').hidden = true;
    list.innerHTML = rows.map(r => {
      const lv = r.level || '未掌握';
      const lvc = lv === '已掌握' ? '#16a34a' : lv === '模糊' ? '#f59e0b' : '#ef4444';
      return `<label class="xt-row${sel.has(r.id) ? ' on' : ''}" data-id="${r.id}">
        <input type="checkbox" ${sel.has(r.id) ? 'checked' : ''}>
        <img src="${r.src}" alt="" loading="lazy">
        <div class="info">
          <b>${esc(r.knowledge || r.subject || '未命名')}</b>
          <small>${esc(r.subject || '')} · ${esc(r.cause || '')} · ${uidate(r.date)}${r.wrongCount ? ' · 错' + r.wrongCount + '次' : ''}</small>
        </div>
        <span class="tag" style="color:${lvc}">${esc(lv)}</span>
      </label>`;
    }).join('');
    list.querySelectorAll('.xt-row').forEach(el => {
      el.addEventListener('change', () => {
        const id = el.dataset.id;
        if (sel.has(id)) { sel.delete(id); el.classList.remove('on'); }
        else { sel.add(id); el.classList.add('on'); }
        $('xtBatchCount').textContent = `已选 ${sel.size} / ${rows.length}`;
      });
    });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function applyBatch() {
    if (!sel.size) return toast('先勾选要改的题');
    const sub = $('xtSub').value.trim();
    const cause = $('xtCause').value.trim();
    const lv = $('xtLv').value;
    const dt = $('xtDate').value;
    if (!sub && !cause && !lv && !dt) return toast('下面几项都空着，没有可改的');
    let n = 0;
    for (const id of sel) {
      const r = rows.find(x => x.id === id);
      if (!r) continue;
      if (sub) r.subject = sub;
      if (cause) { r.cause = cause; if (BASE_CAUSES.indexOf(cause) < 0) extraCauses.push(cause); }
      if (lv) r.level = lv;
      if (dt) r.date = dt;
      try { await CT.db.put(r); n++; } catch (e) { console.warn(e); }
    }
    localStorage.setItem('xt_extra_causes', JSON.stringify([...new Set(extraCauses)]));
    toast(`已更新 ${n} 道题，正在刷新`);
    setTimeout(() => location.reload(), 700);
  }

  async function delBatch() {
    if (!sel.size) return toast('先勾选要删的题');
    if (!confirm(`删除选中的 ${sel.size} 道题？删除后无法恢复，建议先导出存档。`)) return;
    for (const id of sel) { try { await CT.db.del(id); } catch (e) { console.warn(e); } }
    toast(`已删除 ${sel.size} 道题，正在刷新`);
    setTimeout(() => location.reload(), 700);
  }

  async function pdfBatch() {
    if (!sel.size) return toast('先勾选要出卷的题');
    const list = rows.filter(r => sel.has(r.id));
    await makePdf(list, $('xtBatchStatus'), `已生成 ${list.length} 题`);
  }

  /* ================= 今日复习卷 ================= */
  async function reviewPaper() {
    closeSheet();
    await loadRows();
    let list = rows.filter(r => (r.reviewAt || '') <= today());
    let tag = '今日到期';
    if (!list.length) { list = rows.filter(r => r.level !== '已掌握'); tag = '未掌握'; }
    if (!list.length) { toast('没有需要复习的题 🎉'); return; }
    toast(`按「${tag}」出卷，共 ${list.length} 题`);
    const s = await getSettings();
    try {
      const r = await CT.pdf.generate(list.sort((a, b) => (a.reviewAt || '').localeCompare(b.reviewAt || '')), pdfOpt(s), m => toast(m));
      toast(`复习卷已生成 · ${r.pages} 页，开始下载`);
    } catch (e) { toast('生成失败：' + e.message); }
  }

  /* ================= 清单 CSV（Excel 可直接打开） ================= */
  function exportCsv() {
    if (!rows.length) return toast('还没有错题');
    const head = ['序号', '日期', '科目', '知识点', '错因', '掌握度', '难度', '错误次数', '下次复习', '复盘笔记'];
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [head.map(q).join(',')];
    rows.forEach((r, i) => {
      lines.push([i + 1, uidate(r.date), r.subject, r.knowledge, r.cause, r.level,
        r.difficulty, r.wrongCount || 0, uidate(r.reviewAt), String(r.note || '').replace(/\n/g, ' ')].map(q).join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `错题清单_${today().replace(/-/g, '')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('清单已导出，可用 Excel / WPS 打开');
  }

  async function askPersist() {
    if (!navigator.storage || !navigator.storage.persist) return toast('当前浏览器不支持长期存储申请');
    const ok = await navigator.storage.persist();
    toast(ok ? '已获准长期保存，系统不会自动清理' : '浏览器暂未授予，建议定期导出存档');
    renderHealth();
  }


  /* ================= 本地 OCR（tesseract.js，纯前端、不联网识别） ================= */
  let ocrWorker = null, ocrLib = null;

  function loadOcrLib() {
    if (window.Tesseract) return Promise.resolve();
    if (!ocrLib) ocrLib = new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = './ocr/tesseract.min.js';
      sc.onload = () => res();
      sc.onerror = () => { ocrLib = null; rej(new Error('OCR 组件没加载上，请检查网络后重试')); };
      document.head.appendChild(sc);
    });
    return ocrLib;
  }

  async function getOcrWorker(onStatus) {
    await loadOcrLib();
    if (!ocrWorker) {
      ocrWorker = await Tesseract.createWorker('chi_sim', 1, {
        workerPath: './ocr/worker.min.js',
        corePath: './ocr/core',
        langPath: './ocr/lang',
        workerBlobURL: false,
        logger: m => { if (onStatus && m.status) onStatus(m.status, m.progress); }
      });
    }
    return ocrWorker;
  }

  // 中文被 tesseract 拆成单字空格，这里合回去；英文数字之间的空格保留
  function tidyOcr(t) {
    let s = String(t || '');
    // 只在同一行内合并中文间的空格，换行必须保留
    for (let i = 0; i < 3; i++) s = s.replace(/([\u4e00-\u9fff])[ \t\u00a0]+([\u4e00-\u9fff])/g, '$1$2');
    s = s.replace(/([\u4e00-\u9fff])[ \t\u00a0]+([，。：；、！？）」』】])/g, '$1$2');
    s = s.replace(/([（「『【])[ \t\u00a0]+/g, '$1');
    s = s.replace(/\s+\n/g, '\n').replace(/[ \t]{2,}/g, ' ');
    s = s.split('\n').map(l => l.trim()).filter(Boolean).join('\n');
    return s;
  }

  async function ocrCanvas(cv, onStatus) {
    const w = await getOcrWorker(onStatus);
    const r = await w.recognize(cv.toDataURL('image/png'));
    return tidyOcr((r.data && r.data.text) || '');
  }

  function setField(k, v) {
    const el = document.querySelector(`#metaPanel [data-m="${k}"]`);
    if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function openOcrSheet(text) {
    $('xtOcrText').value = text || '';
    $('xtOcrMask').classList.add('show');
  }
  function closeOcrSheet() { $('xtOcrMask').classList.remove('show'); }

  function injectOcrBtn() {
    const panel = document.querySelector('#metaPanel');
    if (!panel || $('xtOcrBtn')) return;
    const box = document.createElement('div');
    box.id = 'xtOcrBox';
    box.innerHTML = `<button class="btn btn-line btn-sm" id="xtOcrBtn">🔍 识别文字</button>
      <span class="mini" id="xtOcrHint">本机识别 · 图片不上传</span>`;
    panel.insertBefore(box, panel.firstChild);
    $('xtOcrBtn').addEventListener('click', runOcrCurrent);
  }

  async function runOcrCurrent() {
    const cv = $('editCanvas');
    if (!cv || !cv.width) return toast('先打开一道题');
    const b = $('xtOcrBtn'); const old = b.textContent;
    b.disabled = true; b.textContent = '加载模型…';
    try {
      const txt = await ocrCanvas(cv, (st, p) => {
        b.textContent = /recogniz/i.test(st) ? `识别中 ${Math.round((p || 0) * 100)}%` : '加载模型…';
      });
      b.textContent = old;
      if (!txt) return toast('没识别出文字，换清晰/黑白模式再试');
      openOcrSheet(txt);
    } catch (e) {
      b.textContent = old;
      toast('识别失败：' + e.message);
      console.warn(e);
    } finally { b.disabled = false; b.textContent = old; }
  }

  const OCR_FILES = [
    './ocr/tesseract.min.js', './ocr/worker.min.js',
    './ocr/core/tesseract-core-simd-lstm.js', './ocr/core/tesseract-core-simd-lstm.wasm.js',
    './ocr/lang/chi_sim.traineddata.gz'
  ];

  async function preloadOcr() {
    const b = $('xtPreload'); const d = b.querySelector('.d');
    if (b.dataset.busy === '1') return;
    b.dataset.busy = '1';
    let cache = null;
    try {
      const name = (await caches.keys()).find(k => k.indexOf('cuoti-pro-') === 0);
      cache = await caches.open(name || 'cuoti-pro-ocr');
    } catch (e) { cache = null; }
    let ok = 0;
    for (let i = 0; i < OCR_FILES.length; i++) {
      d.textContent = `下载中 ${i + 1}/${OCR_FILES.length}…`;
      try {
        const res = await fetch(OCR_FILES[i], { cache: 'reload' });
        if (res && res.ok) ok++;
        if (cache && res && res.ok) await cache.put(OCR_FILES[i], res.clone());
      } catch (e) { console.warn(e); }
    }
    b.dataset.busy = '';
    d.textContent = ok === OCR_FILES.length
      ? '已下载完，断网也能识别，点开基本秒出'
      : '部分没下载成功，联网时再点一次';
    toast(ok === OCR_FILES.length ? '识别模型已存到本机' : '下载不完整，请重试');
  }

  async function ocrBatch() {
    if (!sel.size) return toast('先勾选要识别的题');
    const list = rows.filter(r => sel.has(r.id));
    const st = $('xtBatchStatus');
    const btn = $('xtOcrBatch'); btn.disabled = true;
    let done = 0;
    try {
      await getOcrWorker();
      for (let i = 0; i < list.length; i++) {
        st.textContent = `识别 ${i + 1}/${list.length}…`;
        await new Promise(r => setTimeout(r, 0));
        try {
          await CT.image.attach(list[i]);
          const c = CT.image.process(list[i], 1200, true);
          if (!c) continue;
          const t = await ocrCanvas(c);
          const first = t.split('\n')[0].replace(/^[0-9０-９]+[.、）)]\s*/, '').slice(0, 40);
          if (first) {
            list[i].knowledge = first;
            // 写库前去掉内存里的 _img / _thumb，IndexedDB 克隆不了图片对象
            const clean = {};
            for (const k in list[i]) if (k.charAt(0) !== '_') clean[k] = list[i][k];
            await CT.db.put(clean);
            done++;
          }
        } catch (e) { console.warn(e); }
      }
      toast(`识别完成，已给 ${done} 道题填上「知识点」，点开可修改，正在刷新`);
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      toast('识别失败：' + e.message);
    } finally {
      btn.disabled = false;
      st.textContent = '';
    }
  }

  /* ================= 自定义错因补进单题编辑器 ================= */
  function watchEditor() {
    const ed = $('editor'); if (!ed) return;
    new MutationObserver(() => {
      if (!ed.classList.contains('show')) return;
      setTimeout(() => {
        const s = document.querySelector('#metaPanel select[data-m="cause"]');
        if (!s || !extraCauses.length) return;
        const have = [...s.options].map(o => o.value);
        extraCauses.forEach(c => {
          if (c && have.indexOf(c) < 0) {
            const o = document.createElement('option'); o.value = c; o.textContent = c;
            s.appendChild(o);
          }
        });
      }, 40);
    }).observe(ed, { attributes: true, attributeFilter: ['class'] });
  }

  /* ================= DOM 构建 ================= */
  function build() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
<div class="xt-sheet-mask" id="xtSheetMask">
  <div class="xt-sheet" id="xtSheet">
    <h3>🧰 更多工具</h3>
    <div class="xt-tools">
      <button class="xt-tool" id="xtOpenBatch"><span class="t">☑️ 批量管理</span><span class="d">一次勾多张，统一改科目 / 错因 / 掌握度，或只给选中的题出卷</span></button>
      <button class="xt-tool" id="xtReviewPaper"><span class="t">🎯 今日复习卷</span><span class="d">把 <b id="xtSheetDue">0</b> 道到期题直接排成一份 PDF</span></button>
      <button class="xt-tool" id="xtCsv"><span class="t">📋 导出清单 CSV</span><span class="d">Excel / WPS 打开，交给老师或家长看</span></button>
      <button class="xt-tool" id="xtPersist"><span class="t">🔒 申请长期存储</span><span class="d">降低系统自动清缓存导致丢数据的概率</span></button>
      <button class="xt-tool" id="xtPreload"><span class="t">⬇️ 预下载识别模型</span><span class="d">约 3 MB。下过一次以后点「识别文字」基本秒出，断网也能用</span></button>
    </div>
    <div class="xt-sec">
      <h4>学习记录</h4>
      <div class="xt-heat" id="xtHeat"></div>
      <div class="xt-legend"><i style="background:#eef2f7"></i><i style="background:#dbeafe"></i><i style="background:#93c5fd"></i><i style="background:#3b82f6"></i><i style="background:#1d4ed8"></i> 越深当天加得越多</div>
      <div class="xt-note" id="xtHeatSum"></div>
    </div>
    <div class="xt-sec">
      <h4>数据体检</h4>
      <div id="xtHealth"></div>
      <div class="xt-note">数据只在这台设备的浏览器里。换设备、清缓存、卸载浏览器都会丢；想留住就定期导出存档或 PDF。</div>
    </div>
    <div class="xt-sec">
      <button class="xt-btn-line" id="xtCloseSheet">收起</button>
    </div>
  </div>
</div>

<div class="xt-sheet-mask" id="xtOcrMask">
  <div class="xt-sheet">
    <h3>🔍 识别结果</h3>
    <textarea id="xtOcrText" rows="6"></textarea>
    <div class="xt-note" style="margin:6px 0 10px">识别是本机模型跑的，不上传图片。印刷体中文一般能用；<b>数学公式、手写、模糊照片基本认不准</b>，认出来的字可以直接改。</div>
    <div class="xt-tools">
      <button class="xt-btn-line" id="xtOcrToKnow">填到知识点</button>
      <button class="xt-btn-line" id="xtOcrToNote">追加到复盘</button>
      <button class="xt-btn-line" id="xtOcrCopy">复制全部</button>
      <button class="xt-btn-line" id="xtOcrCancel">关掉</button>
    </div>
  </div>
</div>

<div class="xt-modal" id="xtBatch">
  <div class="xt-head">
    <button id="xtBatchClose">关闭</button>
    <b>批量管理</b>
    <span class="sp"></span>
    <span style="font-size:12px;color:#64748b" id="xtBatchCount">已选 0</span>
  </div>
  <div class="xt-body">
    <div class="row" style="margin:0 0 10px;gap:8px">
      <button class="xt-btn-line" id="xtSelAll">全选</button>
      <button class="xt-btn-line" id="xtSelNone">清空选择</button>
      <button class="xt-btn-line" id="xtSelWeak">只选未掌握</button>
    </div>
    <div id="xtBatchEmpty" hidden><p class="xt-note">还没有错题。</p></div>
    <div id="xtBatchList"></div>
  </div>
  <div class="xt-bar">
    <div class="xt-note" id="xtBatchStatus" style="min-height:14px;margin:0"></div>
    <div class="g3">
      <input type="text" id="xtSub" placeholder="科目（留空不改）">
      <input type="text" id="xtCause" placeholder="错因（可写新的）">
      <select id="xtLv"><option value="">掌握度不改</option><option>未掌握</option><option>模糊</option><option>已掌握</option></select>
    </div>
    <div class="g2">
      <input type="date" id="xtDate">
      <button class="xt-btn-line" id="xtApply">应用更改</button>
    </div>
    <div class="g2">
      <button class="xt-btn-line" id="xtPdfSel">只给选中的出卷</button>
      <button class="xt-btn-line" id="xtDel" style="color:#b91c1c;border-color:#fecaca">删除选中</button>
    </div>
    <button class="xt-btn-line" id="xtOcrBatch">🔍 识别选中题的文字 → 填知识点</button>
  </div>
</div>`;
    document.body.appendChild(wrap);

    $('xtSheetMask').addEventListener('click', e => { if (e.target.id === 'xtSheetMask') closeSheet(); });
    $('xtCloseSheet').addEventListener('click', closeSheet);
    $('xtOpenBatch').addEventListener('click', openBatch);
    $('xtReviewPaper').addEventListener('click', reviewPaper);
    $('xtCsv').addEventListener('click', exportCsv);
    $('xtPersist').addEventListener('click', askPersist);
    $('xtPreload').addEventListener('click', preloadOcr);

    $('xtBatchClose').addEventListener('click', closeBatch);

    $('xtOcrMask').addEventListener('click', e => { if (e.target.id === 'xtOcrMask') closeOcrSheet(); });
    $('xtOcrCancel').addEventListener('click', closeOcrSheet);
    $('xtOcrToKnow').addEventListener('click', () => {
      const t = $('xtOcrText').value.trim();
      if (!t) return toast('没有文字');
      const first = t.split('\n')[0].slice(0, 40);
      if (!setField('knowledge', first)) return toast('先打开一道题');
      toast('已填到知识点');
    });
    $('xtOcrToNote').addEventListener('click', () => {
      const t = $('xtOcrText').value.trim(); if (!t) return toast('没有文字');
      const cur = (document.querySelector('#metaPanel [data-m="note"]') || {}).value || '';
      if (!setField('note', (cur ? cur + '\n' : '') + t)) return toast('先打开一道题');
      toast('已追加到复盘笔记');
    });
    $('xtOcrCopy').addEventListener('click', async () => {
      const t = $('xtOcrText').value;
      try { await navigator.clipboard.writeText(t); toast('已复制'); }
      catch (e) { $('xtOcrText').select(); toast('已选中，长按复制'); }
    });
    $('xtSelAll').addEventListener('click', () => { rows.forEach(r => sel.add(r.id)); renderBatch(); });
    $('xtSelNone').addEventListener('click', () => { sel.clear(); renderBatch(); });
    $('xtSelWeak').addEventListener('click', () => {
      sel.clear();
      rows.filter(r => r.level !== '已掌握').forEach(r => sel.add(r.id));
      renderBatch();
    });
    $('xtApply').addEventListener('click', applyBatch);
    $('xtDel').addEventListener('click', delBatch);
    $('xtPdfSel').addEventListener('click', pdfBatch);
    $('xtOcrBatch').addEventListener('click', ocrBatch);
  }

  async function boot() {
    build();
    injectEntry();
    injectOcrBtn();
    watchEditor();
    await loadRows();
    checkBackup();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
