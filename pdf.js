/* 排版层：整页 canvas 绘制 → jsPDF 输出 A4，中文不会乱码 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  const FONT = '"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function wrapLines(ctx, text, maxW) {
    const out = [], str = String(text || '');
    let cur = '';
    for (const ch of str) {
      if (ch === '\n') { out.push(cur); cur = ''; continue; }
      if (ctx.measureText(cur + ch).width > maxW && cur) { out.push(cur); cur = ch; }
      else cur += ch;
    }
    if (cur) out.push(cur);
    return out;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /**
   * 把一张图切成若干"页段"。
   * smart=true：只在空白带处切；若一题比一页还高且找不到空白带，整题缩放到一页（拼接在一块）。
   * smart=false：按页剩余空间硬切，跨页连续（旧行为）。
   */
  function segments(canvas, availImgHmm, smart, totalHmm) {
    const H = canvas.height, W = canvas.width;
    const fullHmm = 190 * H / W;
    if (fullHmm <= availImgHmm + 0.5) return [{ y0: 0, y1: 1, scaled: false }];

    if (!smart) {
      const per = availImgHmm / fullHmm;
      const segs = [];
      let y = 0;
      while (y < 1 - 0.0001) {
        const y1 = Math.min(1, y + per);
        segs.push({ y0: y, y1, scaled: false });
        y = y1;
      }
      return segs;
    }

    // 智能：候选切点只取空白带中点，并吸附到接近每页容量的位置
    const bands = CT.image.blankBands(canvas, { thr: 0.008 });
    const per = availImgHmm / fullHmm;
    const segs = [];
    let top = 0;
    let guard = 0;
    while (top < 1 - 0.0001 && guard++ < 60) {
      const ideal = Math.min(1, top + per);
      let cut = ideal;
      let best = -1;
      for (const bd of bands) {
        const pt = bd.b - 0.001;   // 空白带末端：上一题（含图形）完整留在当前页
        if (pt <= top + 0.02 || pt >= 1) continue;
        if (pt <= ideal + per * 0.18) {
          const score = pt - top;
          if (score > best) { best = score; cut = pt; }
        }
      }
      // 没有任何可用空白带 → 这一题放不进一页：整题缩放到一页
      if (best < 0) {
        if (top > 0.001) { segs.push({ y0: top, y1: 1, scaled: false }); return condense(segs); }
        return [{ y0: 0, y1: 1, scaled: true }];
      }
      segs.push({ y0: top, y1: cut, scaled: false });
      top = cut;
    }
    if (top < 1 - 0.0001) segs.push({ y0: top, y1: 1, scaled: false });
    return condense(segs);

    function condense(list) {
      // 合并过短尾段，避免在页末只剩几毫米
      if (list.length < 2) return list;
      const last = list[list.length - 1];
      if ((last.y1 - last.y0) * fullHmm < availImgHmm * 0.12) {
        const prev = list[list.length - 2];
        prev.y1 = 1;
        list.pop();
      }
      return list;
    }
  }

  function drawUnit(ctx, rect, unit, total, opt, S) {
    const F = mm => `${mm * S}px ${FONT}`;
    const X = mm => (rect.x + mm) * S;
    const Y = mm => (rect.y + mm) * S;
    const W = rect.w, H = rect.h, M = 12, CW = W - M * 2;
    const it = unit.it;
    const isCont = unit.part > 1;
    const isLast = unit.part === unit.parts;
    let y = 8;

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#1d4ed8'; ctx.font = `700 ${4.4 * S}px ${FONT}`;
    ctx.fillText('错题本', X(M), Y(y));
    ctx.fillStyle = '#6b7280'; ctx.font = `${3.2 * S}px ${FONT}`;
    ctx.fillText(`${it.subject || '—'} · ${it.date || ''} · ${it.knowledge || ''}`.slice(0, 30), X(M + 24), Y(y));
    ctx.textAlign = 'right';
    ctx.fillText(`第 ${unit.no}/${total} 题${isCont ? '（续 ' + unit.part + '/' + unit.parts + '）' : ''}${unit.seg.scaled ? ' · 整题合页' : ''}`, X(W - M), Y(y));
    ctx.textAlign = 'left';
    y += 2.3;
    ctx.strokeStyle = '#dbe4f0'; ctx.lineWidth = Math.max(1, .35 * S);
    ctx.beginPath(); ctx.moveTo(X(M), Y(y)); ctx.lineTo(X(W - M), Y(y)); ctx.stroke();
    y += 6.6;

    if (!isCont) {
      const tagH = 6.2 * S;
      ctx.fillStyle = '#e8effd'; roundRect(ctx, X(M), Y(y), 58 * S, tagH, 2 * S); ctx.fill();
      ctx.fillStyle = '#1d4ed8'; ctx.font = `600 ${3.3 * S}px ${FONT}`;
      ctx.fillText('错因 · ' + (it.cause || '—'), X(M + 2.2), Y(y + 4.3));
      const lv = it.level || '未掌握';
      const lc = lv === '已掌握' ? '#15803d' : lv === '模糊' ? '#b45309' : '#b91c1c';
      const bg = lv === '已掌握' ? '#e7f6ec' : lv === '模糊' ? '#fef3e2' : '#fdecea';
      ctx.fillStyle = bg; roundRect(ctx, X(M + 61), Y(y), 26 * S, tagH, 2 * S); ctx.fill();
      ctx.fillStyle = lc; ctx.fillText(lv, X(M + 63), Y(y + 4.3));
      ctx.fillStyle = '#94a3b8'; ctx.font = `${3.1 * S}px ${FONT}`;
      ctx.fillText('难度 ' + '★'.repeat(it.difficulty || 0) + '☆'.repeat(5 - (it.difficulty || 0)), X(M + 91), Y(y + 4.3));
      y += 8.6;
    } else { y += 1.2; }

    // 题图：按槽高自适应，保证图不被压成一条、笔记和横线也不越出本槽
    const src = unit.canvas;
    const seg = unit.seg;
    const sy = Math.floor(seg.y0 * src.height);
    const sh = Math.max(2, Math.ceil((seg.y1 - seg.y0) * src.height));
    const bottom = H - 7;
    const reserve = isLast ? Math.min(reserveBottom(it, opt), H * 0.12) : 6;
    const maxH = Math.max(14, bottom - y - reserve);
    let iw = CW, ih = seg.scaled ? iw * src.height / src.width : iw * sh / src.width;
    if (ih > maxH) {
      ih = maxH;
      iw = seg.scaled ? ih * src.width / src.height : ih * src.width / sh;
    }
    const ix = M + (CW - iw) / 2;
    ctx.strokeStyle = '#e6ecf5'; ctx.lineWidth = Math.max(1, .3 * S);
    ctx.strokeRect(X(ix) - 1, Y(y) - 1, iw * S + 2, ih * S + 2);
    ctx.drawImage(src, 0, sy, src.width, sh, X(ix), Y(y), iw * S, ih * S);
    y += ih + 4;

    if (isLast) {
      if (opt.showNote && y < bottom - 6) {
        ctx.fillStyle = '#1d4ed8'; ctx.font = `700 ${3.5 * S}px ${FONT}`;
        ctx.fillText('错因 / 正解', X(M), Y(y)); y += 5;
        ctx.fillStyle = '#111827'; ctx.font = `${3.4 * S}px ${FONT}`;
        const room = Math.max(1, Math.floor((bottom - y) / 5));
        const lines = wrapLines(ctx, it.note || '（复盘笔记待补）', CW * S).slice(0, Math.min(5, room));
        lines.forEach(l => { if (y < bottom) { ctx.fillText(l, X(M), Y(y)); y += 5; } });
        y += 1.5;
      }
      if (opt.redo && y < bottom - 5) {
        ctx.fillStyle = '#94a3b8'; ctx.font = `${3.1 * S}px ${FONT}`;
        ctx.fillText(opt.writeMode ? '重做区（盖住上面独立重做）' : '重做区', X(M), Y(y)); y += 5;
        ctx.strokeStyle = '#dbe4f0'; ctx.lineWidth = Math.max(1, .25 * S);
        const maxLines = opt.writeMode ? 14 : 3;
        for (let k = 0; k < maxLines && y < bottom; k++, y += 6.2) {
          ctx.beginPath(); ctx.moveTo(X(M), Y(y)); ctx.lineTo(X(W - M), Y(y)); ctx.stroke();
        }
      }
    }
    if (opt.showFoot !== false) {
      ctx.fillStyle = '#b6c0cd'; ctx.font = `${2.8 * S}px ${FONT}`;
      ctx.textAlign = 'right'; ctx.fillText('错题本 · 本地生成', X(W - M), Y(H - 3.5)); ctx.textAlign = 'left';
    }
  }

  function reserveBottom(it, opt) {
    let h = 8;
    if (opt.showNote) h += 5 + 5 * 3;
    if (opt.redo) h += 5 + (opt.writeMode ? 14 : 3) * 6.2;
    return h;
  }

  function ensureJsPDF() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
      s.onload = () => (window.jspdf && window.jspdf.jsPDF) ? resolve(window.jspdf.jsPDF) : reject(new Error('PDF 组件加载失败'));
      s.onerror = () => reject(new Error('PDF 组件加载失败，请联网后重试'));
      document.head.appendChild(s);
    });
  }

  /** 生成 PDF：units 展开 → 按每页题数装槽 → 整页 canvas → addImage */
  async function generate(items, opt, onProgress) {
    if (!items.length) throw new Error('没有可导出的错题');
    const jsPDF = await ensureJsPDF();
    const hi = opt.hiRes !== false;
    const S = (hi ? 1654 : 1240) / 210;
    const Wpx = Math.round(210 * S), Hpx = Math.round(297 * S);
    const per = clamp(opt.perPage || 1, 1, 3);
    const slotH = (297 - 20) / per;
    const PAGE_IMG_HMM = 243;   // 一整页留给题图的高度；长图按这个容量切段
    const units = [];

    for (let i = 0; i < items.length; i++) {
      if (onProgress) onProgress(`处理第 ${i + 1}/${items.length} 题…`, (i + 1) / items.length * .6);
      await CT.image.attach(items[i]);
      const c = CT.image.process(items[i], hi ? 1700 : 1200, true);
      if (!c) continue;
      const fullHmm = 190 * c.height / c.width;
      // 一页放得下的题：整题进一个槽，等比缩放，绝不切片
      // 超长图：按整页容量切段，每段独占一页（不与别的题挤一个槽）
      const segs = fullHmm <= PAGE_IMG_HMM + .5
        ? [{ y0: 0, y1: 1, scaled: false }]
        : segments(c, PAGE_IMG_HMM, !!opt.smartPage);
      const fullPage = fullHmm > PAGE_IMG_HMM + .5;
      segs.forEach((sg, k) => units.push({
        it: items[i], canvas: c, seg: sg, part: k + 1, parts: segs.length,
        no: i + 1, fullPage
      }));
      if (i % 3 === 2) await new Promise(r => setTimeout(r, 0));
    }
    if (!units.length) throw new Error('题目图片未能加载');

    const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
    const groups = [];
    let pending = [];
    const flush = () => { if (pending.length) { groups.push(pending); pending = []; } };
    for (const u of units) {
      if (u.fullPage) { flush(); groups.push([u]); }
      else { pending.push(u); if (pending.length === per) flush(); }
    }
    flush();

    for (let g = 0; g < groups.length; g++) {
      if (onProgress) onProgress(`排版第 ${g + 1}/${groups.length} 页…`, .6 + (g + 1) / groups.length * .4);
      await new Promise(r => setTimeout(r, 0));
      const cv = document.createElement('canvas');
      cv.width = Wpx; cv.height = Hpx;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, Wpx, Hpx);
      const drawOpt = Object.assign({}, opt, { showFoot: false });
      const solo = groups[g].length === 1 && groups[g][0].fullPage;
      groups[g].forEach((u, k) => {
        const rect = solo ? { x: 0, y: 10, w: 210, h: 277 }
          : { x: 0, y: 10 + k * slotH, w: 210, h: slotH };
        drawUnit(ctx, rect, u, items.length, drawOpt, S);
      });
      ctx.fillStyle = '#b6c0cd'; ctx.font = `${2.8 * S}px ${FONT}`; ctx.textAlign = 'right';
      ctx.fillText(`错题本 · 本地生成 · 第 ${g + 1}/${groups.length} 页`, 198 * S, (297 - 4) * S);
      ctx.textAlign = 'left';
      if (g > 0) pdf.addPage();
      pdf.addImage(cv.toDataURL('image/jpeg', hi ? .9 : .85), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }

    const d = new Date();
    const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const name = `错题_${stamp}.pdf`;
    if (opt.preview) {
      const u = pdf.output('bloburl');
      const w = window.open(u, '_blank');
      if (!w) throw new Error('预览窗口被拦截，请直接下载');
    } else {
      pdf.save(name);
    }
    return { pages: groups.length, units: units.length, name };
  }

  CT.pdf = { generate, segments };
})(window.CT);
