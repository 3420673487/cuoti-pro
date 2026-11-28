/* 图像层：全部在本机 canvas 完成，不上传 */
window.CT = window.CT || {};
(function (CT) {
  'use strict';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
  }

  /** 文件 → 压缩后的 dataURL（长边 2400px，JPEG 0.9） */
  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const MAX = 2400;
        let w = img.naturalWidth, h = img.naturalHeight;
        const s = Math.min(1, MAX / Math.max(w, h));
        w = Math.max(1, Math.round(w * s));
        h = Math.max(1, Math.round(h * s));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const cx = c.getContext('2d');
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h);
        cx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.9));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('无法读取图片')); };
      img.src = url;
    });
  }

  function canvasToDataURL(c, q) { return c.toDataURL('image/jpeg', q || 0.9); }

  /** 旋转 → 裁剪 → 增强（原图/清晰/黑白/去手写） */
  function process(it, maxW, applyCrop) {
    const img = it._img;
    if (!img || !img.naturalWidth) return null;
    const rot = ((it.rot || 0) % 360 + 360) % 360;
    const swap = rot === 90 || rot === 270;

    const t = document.createElement('canvas');
    t.width = swap ? img.naturalHeight : img.naturalWidth;
    t.height = swap ? img.naturalWidth : img.naturalHeight;
    const tc = t.getContext('2d');
    tc.save();
    if (rot === 90) { tc.translate(t.width, 0); tc.rotate(Math.PI / 2); }
    else if (rot === 180) { tc.translate(t.width, t.height); tc.rotate(Math.PI); }
    else if (rot === 270) { tc.translate(0, t.height); tc.rotate(-Math.PI / 2); }
    tc.drawImage(img, 0, 0);
    tc.restore();

    const cr = applyCrop ? (it.crop || { x: 0, y: 0, w: 1, h: 1 }) : { x: 0, y: 0, w: 1, h: 1 };
    const sx = cr.x * t.width, sy = cr.y * t.height;
    const sw = Math.max(2, cr.w * t.width), sh = Math.max(2, cr.h * t.height);
    const k = Math.min(1, (maxW || 1400) / sw);
    const out = document.createElement('canvas');
    out.width = Math.max(2, Math.round(sw * k));
    out.height = Math.max(2, Math.round(sh * k));
    const oc = out.getContext('2d');
    oc.drawImage(t, sx, sy, sw, sh, 0, 0, out.width, out.height);

    const mode = it.mode || 'original';
    if (mode !== 'original') {
      const d = oc.getImageData(0, 0, out.width, out.height), a = d.data;
      const b = it.bright == null ? 1 : it.bright;
      const ct = it.contrast == null ? 1 : it.contrast;
      const th = it.threshold == null ? 175 : it.threshold;
      for (let i = 0; i < a.length; i += 4) {
        let r = a[i] * b, g = a[i + 1] * b, bl = a[i + 2] * b;
        // 去手写：彩色笔迹（蓝/红/绿墨）抹白，黑色印刷字保留
        if (mode === 'erase') {
          const blue = bl > r + 18 && bl > g + 8;
          const red = r > g + 22 && r > bl + 22;
          const green = g > r + 14 && g > bl + 10;
          if (blue || red || green) { a[i] = a[i + 1] = a[i + 2] = 255; continue; }
        }
        r = (r - 128) * ct + 128; g = (g - 128) * ct + 128; bl = (bl - 128) * ct + 128;
        const lum = 0.299 * r + 0.587 * g + 0.114 * bl;
        if (mode === 'bw') { const v = lum > th ? 255 : 28; r = g = bl = v; }
        else if (mode === 'erase') { r = g = bl = lum; }
        a[i] = clamp(r, 0, 255); a[i + 1] = clamp(g, 0, 255); a[i + 2] = clamp(bl, 0, 255);
      }
      oc.putImageData(d, 0, 0);
    }
    return out;
  }

  /** 水平投影：逐行暗像素占比 */
  function rowProjection(canvas, width) {
    // 尽量不缩放：细的图形边框一旦被插值抹淡，就会被误判成题目之间的空白
    const W = Math.min(width || canvas.width, 1600);
    const k = Math.min(1, W / canvas.width);
    const w = Math.max(1, Math.round(canvas.width * k));
    const h = Math.max(1, Math.round(canvas.height * k));
    const t = document.createElement('canvas');
    t.width = w; t.height = h;
    const tc = t.getContext('2d');
    tc.drawImage(canvas, 0, 0, w, h);
    const d = tc.getImageData(0, 0, w, h).data;
    const rows = new Float32Array(h);
    for (let y = 0; y < h; y++) {
      let dark = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        // 195：把浅灰的图形/表格边框也算作内容（纯黑字 25、浅灰线 187、纸面 240+）
        if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 195) dark++;
      }
      rows[y] = dark / w;
    }
    return { rows, w, h };
  }

  /** 找连续空白带，返回比例坐标 [{a,b,c}]；排除被整行横线夹住的图形/表格内部空白 */
  function blankBands(canvas, opt) {
    const o = opt || {};
    const { rows, h } = rowProjection(canvas, o.projWidth || canvas.width);
    const thr = o.thr == null ? 0.008 : o.thr;
    const minRun = o.minRun == null ? Math.max(6, Math.round(h * 0.008)) : o.minRun;
    const lineThr = o.lineThr == null ? 0.5 : o.lineThr;
    const win = o.lineWin == null ? Math.max(8, Math.round(h * 0.02)) : o.lineWin;
    const hasLine = (a, b) => {
      for (let y = Math.max(0, a); y < Math.min(h, b); y++) if (rows[y] > lineThr) return true;
      return false;
    };
    const bands = [];
    let s = -1;
    for (let y = 0; y <= h; y++) {
      const blank = y < h ? rows[y] < thr : false;
      if (blank && s < 0) s = y;
      if (!blank && s >= 0) {
        if (y - s >= minRun) {
          // 上下紧邻都有整行横线 ⇒ 是矩形框 / 表格内部空白，不是题目间隙
          const framed = hasLine(s - win, s) && hasLine(y, y + win);
          if (!framed) bands.push({ a: s / h, b: y / h, c: (s + y) / (2 * h) });
        }
        s = -1;
      }
    }
    return bands;
  }

  /** 自动切题：在空白带处把长图切成多张独立题图 */
  function splitByBands(canvas, opt) {
    const o = opt || {};
    const bands = blankBands(canvas, o);
    const minSeg = o.minSeg == null ? 0.09 : o.minSeg;
    const cuts = [0];
    for (const bd of bands) {
      // 取空白带末端（紧邻下一题内容之前），而不是中点，避免把上一题的图形框切两半
      const c = bd.b - 0.001;
      if (c > minSeg && c < 1 - minSeg && c - cuts[cuts.length - 1] >= minSeg) cuts.push(c);
    }
    cuts.push(1);
    const out = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const y0 = Math.floor(cuts[i] * canvas.height);
      const y1 = Math.ceil(cuts[i + 1] * canvas.height);
      const h = y1 - y0;
      if (h < 24) continue;
      const c = document.createElement('canvas');
      c.width = canvas.width; c.height = h;
      c.getContext('2d').drawImage(canvas, 0, y0, canvas.width, h, 0, 0, canvas.width, h);
      out.push(canvasToDataURL(c, 0.92));
    }
    return { cuts, images: out };
  }

  /** 自动白边：按暗像素包围盒收缩裁剪框 */
  function autoCrop(it) {
    const c = process(it, 420, false);
    if (!c) return null;
    const w = c.width, h = c.height;
    const d = c.getContext('2d').getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, found = false;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 165) {
        found = true;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (!found) return null;
    const pad = 0.02;
    return {
      x: clamp(x0 / w - pad, 0, .9),
      y: clamp(y0 / h - pad, 0, .9),
      w: clamp((x1 - x0) / w + pad * 2, .12, 1),
      h: clamp((y1 - y0) / h + pad * 2, .12, 1)
    };
  }

  /**
   * 跨页拼接：把跨两页的同一道题上下合并成一张图。
   * 自动等宽、重叠区羽化混合、可调间隙；不拉伸变形。
   */
  function stitch(canvases, opt) {
    const o = opt || {};
    const overlap = clamp(o.overlap == null ? 16 : o.overlap, 0, 120);
    const gap = clamp(o.gap == null ? 0 : o.gap, 0, 60);
    const feather = o.feather !== false;
    if (!canvases || !canvases.length) throw new Error('请先选择要拼接的图片');
    const W = canvases[0].width;
    const scaled = canvases.map(c => {
      const k = W / c.width;
      const hh = Math.max(1, Math.round(c.height * k));
      const t = document.createElement('canvas');
      t.width = W; t.height = hh;
      t.getContext('2d').drawImage(c, 0, 0, W, hh);
      return t;
    });
    let H = 0;
    scaled.forEach((c, i) => { H += c.height - (i ? overlap : 0) + (i ? gap : 0); });
    H = Math.max(1, Math.round(H));
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const cx = out.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H);

    let y = 0;
    for (let i = 0; i < scaled.length; i++) {
      const c = scaled[i];
      if (i === 0) { cx.drawImage(c, 0, 0); y = c.height + gap; continue; }
      const start = y - overlap;
      if (start < 0) { cx.drawImage(c, 0, 0); y = c.height; continue; }
      if (!feather || overlap === 0) {
        cx.drawImage(c, 0, start);
      } else {
        // 重叠区：下半张用 alpha 渐入，避免硬接缝
        cx.drawImage(c, 0, start);
        const tmp = document.createElement('canvas');
        tmp.width = W; tmp.height = overlap;
        const tc = tmp.getContext('2d');
        tc.drawImage(c, 0, 0, W, overlap, 0, 0, W, overlap);
        const im = tc.getImageData(0, 0, W, overlap);
        const dd = im.data;
        for (let yy = 0; yy < overlap; yy++) {
          const alpha = yy / overlap;
          for (let xx = 0; xx < W; xx++) {
            const idx = (yy * W + xx) * 4;
            dd[idx + 3] = Math.round(255 * alpha);
          }
        }
        tc.putImageData(im, 0, 0);
        cx.drawImage(tmp, 0, start);
      }
      y = start + c.height + gap;
    }
    return out;
  }

  /** 为一张图准备 _img 缓存 */
  async function attach(it) {
    if (!it._img || it._img.src !== it.src) {
      it._img = await loadImage(it.src).catch(() => null);
    }
    return it._img;
  }

  CT.image = {
    loadImage, fileToDataURL, canvasToDataURL, process, rowProjection,
    blankBands, splitByBands, autoCrop, stitch, attach, clamp
  };
})(window.CT);
