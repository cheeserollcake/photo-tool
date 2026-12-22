// 5. 워터마크 (텍스트 / 이미지 / 둘 다, 투명도·기울기·위치·반복)
import {
  h, decodeFull, freeBitmap, makeCanvas, freeCanvas, limitSize, encodeCanvas, resolveFormat, baseName, makeResult, runBatch, uniqueName, drawImageHQ,
  canvasBlob, triggerDownload, clamp,
} from '../core.js';
import { PhotoList, OutputOptions, ResultsPanel, busy, numInput, numVal, select, radioGroup, toast } from '../ui.js';

const FONTS = {
  sans: '"Pretendard Variable",Pretendard,"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR","Segoe UI",Roboto,Arial,sans-serif',
  serif: '"Batang","AppleMyungjo","Noto Serif KR","Times New Roman",serif',
  mono: 'Consolas,"D2Coding","SF Mono",Menlo,monospace',
  round: '"Jua","Comic Sans MS","Arial Rounded MT Bold",cursive',
};

export default async function create(root, app) {
  let logo = null, logoUrl = null;
  const wm = {
    useText: true, text: '© 홍길동', font: 'sans', bold: true, italic: false, color: '#ffffff', stroke: true, strokeColor: '#000000', shadow: false, textPct: 6,
    useImg: false, imgPct: 20, layout: 'v',
    opacity: 55, angle: 0,
    posMode: 'anchor', ax: 1, ay: 1, margin: 3, cx: 0.5, cy: 0.5,
    tile: false, tileGap: 60,
  };

  /* ---------- 마크 만들기 ---------- */
  function buildMark(W) {
    const parts = [];
    let fontPx = 0;
    if (wm.useText && wm.text.trim()) {
      fontPx = Math.max(6, (wm.textPct / 100) * W);
      const lines = wm.text.split('\n');
      const font = `${wm.italic ? 'italic ' : ''}${wm.bold ? '700' : '400'} ${fontPx}px ${FONTS[wm.font]}`;
      const m = makeCanvas(8, 8).getContext('2d'); m.font = font;
      const lw = Math.max(...lines.map((l) => m.measureText(l).width));
      const pad = Math.ceil(fontPx * 0.2), lh = fontPx * 1.2;
      const c = makeCanvas(Math.ceil(lw + pad * 2), Math.ceil(lh * lines.length + pad * 2));
      const ctx = c.getContext('2d');
      ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      lines.forEach((l, i) => {
        const x = c.width / 2, y = pad + lh * i + lh / 2;
        if (wm.shadow) { ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = fontPx * 0.12; ctx.shadowOffsetX = ctx.shadowOffsetY = fontPx * 0.05; }
        if (wm.stroke) { ctx.lineWidth = fontPx * 0.14; ctx.strokeStyle = wm.strokeColor; ctx.strokeText(l, x, y); }
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = wm.color; ctx.fillText(l, x, y);
      });
      parts.push(c);
    }
    if (wm.useImg && logo) {
      const w = Math.max(4, (wm.imgPct / 100) * W), hh = w * (logo.naturalHeight / logo.naturalWidth);
      const c = makeCanvas(w, hh);
      drawImageHQ(c.getContext('2d'), logo, 0, 0, logo.naturalWidth, logo.naturalHeight, 0, 0, c.width, c.height);
      parts.unshift(c);
    }
    if (!parts.length) return null;
    if (parts.length === 1) return parts[0];
    const gap = Math.round((fontPx || 20) * 0.3);
    const [a, b] = parts;
    const vertical = wm.layout === 'v';
    const c = vertical ? makeCanvas(Math.max(a.width, b.width), a.height + b.height + gap) : makeCanvas(a.width + b.width + gap, Math.max(a.height, b.height));
    const ctx = c.getContext('2d');
    if (vertical) { ctx.drawImage(a, (c.width - a.width) / 2, 0); ctx.drawImage(b, (c.width - b.width) / 2, a.height + gap); }
    else { ctx.drawImage(a, 0, (c.height - a.height) / 2); ctx.drawImage(b, a.width + gap, (c.height - b.height) / 2); }
    freeCanvas(a); freeCanvas(b);
    return c;
  }
  function markCenter(W, H, mw, mh) {
    const a = (wm.angle * Math.PI) / 180;
    const bw = Math.abs(mw * Math.cos(a)) + Math.abs(mh * Math.sin(a)), bh = Math.abs(mw * Math.sin(a)) + Math.abs(mh * Math.cos(a));
    const m = (wm.margin / 100) * W;
    const cx = wm.posMode === 'free' ? wm.cx * W : wm.ax === 0 ? m + bw / 2 : wm.ax === 1 ? W - m - bw / 2 : W / 2;
    const cy = wm.posMode === 'free' ? wm.cy * H : wm.ay === 0 ? m + bh / 2 : wm.ay === 1 ? H - m - bh / 2 : H / 2;
    return { cx, cy };
  }
  function drawWatermark(ctx, W, H) {
    const mark = buildMark(W);
    if (!mark) return;
    const mw = mark.width, mh = mark.height, ang = (wm.angle * Math.PI) / 180;
    ctx.save();
    ctx.globalAlpha = clamp(wm.opacity / 100, 0, 1);
    if (wm.tile) {
      let gx = mw * (1 + wm.tileGap / 100), gy = mh * (1 + wm.tileGap / 100);
      const diag = Math.hypot(W, H);
      let nx = Math.ceil(diag / 2 / gx) + 1, ny = Math.ceil(diag / 2 / gy) + 1;
      if ((2 * nx + 1) * (2 * ny + 1) > 3000) { gx *= 1.5; gy *= 1.5; nx = Math.ceil(diag / 2 / gx) + 1; ny = Math.ceil(diag / 2 / gy) + 1; }
      ctx.translate(W / 2, H / 2); ctx.rotate(ang);
      for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) {
        ctx.drawImage(mark, i * gx + (Math.abs(j) % 2 ? gx / 2 : 0) - mw / 2, j * gy - mh / 2);
      }
    } else {
      const { cx, cy } = markCenter(W, H, mw, mh);
      ctx.translate(cx, cy); ctx.rotate(ang);
      ctx.drawImage(mark, -mw / 2, -mh / 2);
    }
    ctx.restore();
    freeCanvas(mark);
  }

  /* ---------- 설정 UI ---------- */
  const bind = (inp, key, conv = (v) => v, evt = 'input') => { inp.addEventListener(evt, () => { wm[key] = conv(inp.type === 'checkbox' ? inp.checked : inp.value); redraw(); }); return inp; };
  const range = (min, max, key, unit = '') => {
    const r = h('input', { type: 'range', min, max, value: wm[key] });
    const v = h('span', { class: 'note' }, wm[key] + unit);
    r.addEventListener('input', () => { wm[key] = parseFloat(r.value); v.textContent = r.value + unit; redraw(); });
    r.sync = () => { r.value = wm[key]; v.textContent = wm[key] + unit; };
    return [r, v];
  };
  const textArea = h('textarea', { placeholder: '워터마크 문구 (줄바꿈 가능)' }); textArea.value = wm.text;
  bind(textArea, 'text');
  const useText = bind(h('input', { type: 'checkbox', checked: true }), 'useText');
  const useImg = bind(h('input', { type: 'checkbox' }), 'useImg');
  const fontSel = bind(select([['sans', '고딕(기본)'], ['serif', '명조'], ['mono', '고정폭'], ['round', '둥근/손글씨']], 'sans'), 'font', (v) => v, 'change');
  const bold = bind(h('input', { type: 'checkbox', checked: true }), 'bold');
  const italic = bind(h('input', { type: 'checkbox' }), 'italic');
  const color = bind(h('input', { type: 'color', value: wm.color }), 'color');
  const stroke = bind(h('input', { type: 'checkbox', checked: true }), 'stroke');
  const strokeColor = bind(h('input', { type: 'color', value: wm.strokeColor }), 'strokeColor');
  const shadow = bind(h('input', { type: 'checkbox' }), 'shadow');
  const [textPct, textPctV] = range(1, 40, 'textPct', '%');
  const [imgPct, imgPctV] = range(2, 100, 'imgPct', '%');
  const [opacity, opacityV] = range(5, 100, 'opacity', '%');
  const [angle, angleV] = range(-180, 180, 'angle', '°');
  const [margin, marginV] = range(0, 20, 'margin', '%');
  const [tileGap, tileGapV] = range(0, 300, 'tileGap', '%');
  const layout = radioGroup('wm-layout', [['v', '이미지 위 · 글자 아래'], ['h', '이미지 왼쪽 · 글자 오른쪽']], 'v', (v) => { wm.layout = v; redraw(); });
  const tile = bind(h('input', { type: 'checkbox' }), 'tile');
  const imgFile = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const imgName = h('span', { class: 'note' }, '선택된 이미지 없음');
  imgFile.addEventListener('change', async () => {
    const f = imgFile.files[0]; imgFile.value = '';
    if (!f) return;
    try {
      const url = URL.createObjectURL(f);
      const im = new Image(); im.src = url; await im.decode();
      if (logoUrl) URL.revokeObjectURL(logoUrl);
      logo = im; logoUrl = url; imgName.textContent = f.name;
      useImg.checked = true; wm.useImg = true; redraw();
    } catch { toast('이미지를 읽을 수 없습니다'); }
  });
  const anchors = h('div', { class: 'anchors' });
  const anchorBtns = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const b = h('button', { type: 'button', title: '위치', onclick: () => { wm.posMode = 'anchor'; wm.ax = c / 2; wm.ay = r / 2; markAnchor(); redraw(); } });
    b.dataset.k = `${c / 2},${r / 2}`; anchorBtns.push(b); anchors.append(b);
  }
  function markAnchor() { anchorBtns.forEach((b) => b.classList.toggle('on', wm.posMode === 'anchor' && b.dataset.k === `${wm.ax},${wm.ay}`)); }

  const sampleSel = select([['', '(예시 사진: 불러온 사진이 없을 때 기본 샘플)']], '', () => redraw());
  const cv = h('canvas', {});
  cv.style.cursor = 'move';
  const hint = h('div', { class: 'note' }, '미리보기 위의 워터마크를 끌어서 위치를 옮길 수 있습니다.');

  const controls = h('div', {},
    h('fieldset', {}, h('legend', {}, '글자'),
      h('div', { class: 'row' }, h('label', {}, useText, '글자 사용')), textArea,
      h('div', { class: 'row' }, h('label', {}, '글꼴 ', fontSel), h('label', {}, bold, '굵게'), h('label', {}, italic, '기울임'), h('label', {}, '색 ', color)),
      h('div', { class: 'row' }, h('label', {}, stroke, '테두리 ', strokeColor), h('label', {}, shadow, '그림자')),
      h('div', { class: 'row' }, h('label', {}, '글자 크기 ', textPct, textPctV), h('span', { class: 'note' }, '(사진 가로 길이 대비)'))),
    h('fieldset', {}, h('legend', {}, '이미지 (로고 · 이미 만든 워터마크 PNG)'),
      h('div', { class: 'row' }, h('label', {}, useImg, '이미지 사용'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => imgFile.click() }, '이미지 올리기'), imgFile, imgName),
      h('div', { class: 'row' }, h('label', {}, '이미지 크기 ', imgPct, imgPctV)),
      h('div', { class: 'row' }, h('span', { class: 'note' }, '글자와 이미지를 함께 쓸 때:'), layout)),
    h('fieldset', {}, h('legend', {}, '모양 · 위치'),
      h('div', { class: 'row' }, h('label', {}, '투명도(불투명도) ', opacity, opacityV)),
      h('div', { class: 'row' }, h('label', {}, '기울기 ', angle, angleV)),
      h('div', { class: 'row' }, h('span', { class: 'note' }, '위치:'), anchors, h('label', {}, '여백 ', margin, marginV)),
      h('div', { class: 'row' }, h('label', {}, tile, '사진 전체에 반복(타일)'), h('label', {}, '간격 ', tileGap, tileGapV))),
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', type: 'button', onclick: exportMark }, '이 워터마크를 PNG로 저장(재사용용)')));

  const settings = h('div', { class: 'card' }, h('h2', {}, '1. 워터마크 만들기'),
    h('div', { class: 'grid2' }, controls,
      h('div', {}, h('div', { class: 'row' }, h('label', {}, '미리보기 사진 ', sampleSel)), h('div', { class: 'stage' }, cv), hint)));
  root.append(settings);

  const list = new PhotoList(root, { title: '2. 워터마크를 넣을 사진 불러오기', onChange: () => { syncSample(); } });
  const out = new OutputOptions(root, { title: '3. 저장 형식', defaultFormat: 'keep' });
  root.append(h('div', { class: 'card' }, h('button', { class: 'btn primary', type: 'button', onclick: () => run() }, '모든 사진에 워터마크 넣기')));
  const results = new ResultsPanel(root, app, { zipName: 'watermarked' });
  results.toolId = 'watermark';

  function syncSample() {
    const prev = sampleSel.value;
    const opts = list.photos.length ? list.photos.map((p) => h('option', { value: p.id }, p.name)) : [h('option', { value: '' }, '(샘플 이미지)')];
    sampleSel.replaceChildren(...opts);
    if (list.photos.some((p) => p.id === prev)) sampleSel.value = prev;
    redraw();
  }
  let placeholder = null;
  function samplePic() {
    const p = list.photos.find((x) => x.id === sampleSel.value) || list.photos[0];
    if (p) return p.preview;
    if (!placeholder) {
      placeholder = makeCanvas(720, 480);
      const c = placeholder.getContext('2d');
      const g = c.createLinearGradient(0, 0, 720, 480); g.addColorStop(0, '#6a8caf'); g.addColorStop(1, '#c9d6c0');
      c.fillStyle = g; c.fillRect(0, 0, 720, 480);
      c.fillStyle = 'rgba(255,255,255,.25)'; c.beginPath(); c.arc(520, 150, 70, 0, 7); c.fill();
      c.fillStyle = 'rgba(0,0,0,.18)'; c.beginPath(); c.moveTo(0, 480); c.lineTo(230, 230); c.lineTo(400, 480); c.fill();
    }
    return placeholder;
  }
  function redraw() {
    const src = samplePic();
    const k = Math.min(1, 640 / Math.max(src.width, src.height));
    cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
    const ctx = cv.getContext('2d');
    ctx.drawImage(src, 0, 0, cv.width, cv.height);
    drawWatermark(ctx, cv.width, cv.height);
    markAnchor();
  }
  // 드래그로 위치 이동
  let dragging = false;
  const setFromEvent = (e) => {
    const b = cv.getBoundingClientRect();
    wm.posMode = 'free'; wm.cx = clamp((e.clientX - b.left) / b.width, 0, 1); wm.cy = clamp((e.clientY - b.top) / b.height, 0, 1);
    redraw();
  };
  cv.addEventListener('pointerdown', (e) => { if (wm.tile) return; dragging = true; cv.setPointerCapture(e.pointerId); setFromEvent(e); e.preventDefault(); });
  cv.addEventListener('pointermove', (e) => { if (dragging) setFromEvent(e); });
  cv.addEventListener('pointerup', () => (dragging = false));
  cv.addEventListener('pointercancel', () => (dragging = false));

  async function exportMark() {
    const m = buildMark(1200);
    if (!m) return toast('글자나 이미지를 먼저 설정하세요');
    const t = makeCanvas(m.width, m.height); const c = t.getContext('2d');
    c.globalAlpha = clamp(wm.opacity / 100, 0, 1);
    c.translate(t.width / 2, t.height / 2); c.rotate((wm.angle * Math.PI) / 180); c.translate(-t.width / 2, -t.height / 2);
    c.drawImage(m, 0, 0);
    triggerDownload(await canvasBlob(t, 'image/png'), 'watermark.png'); freeCanvas(t); freeCanvas(m);
  }

  async function run() {
    if (!list.photos.length) return toast('워터마크를 넣을 사진을 불러오세요');
    if (!buildMarkPreview()) return toast('글자나 이미지를 먼저 설정하세요');
    const ov = out.value;
    const ctrl = busy('워터마크를 넣는 중…');
    const used = new Set();
    const { out: res, errors } = await runBatch(list.photos, async (p) => {
      const bmp = await decodeFull(p);
      const lim = limitSize(bmp.width, bmp.height);
      const cvs = makeCanvas(lim.w, lim.h);
      const ctx = cvs.getContext('2d');
      const fmt = resolveFormat(p, ov.format);
      if (fmt !== 'png') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cvs.width, cvs.height); }
      drawImageHQ(ctx, bmp, 0, 0, bmp.width, bmp.height, 0, 0, cvs.width, cvs.height);
      freeBitmap(bmp);
      drawWatermark(ctx, cvs.width, cvs.height);
      const enc = await encodeCanvas(cvs, { ...ov, format: fmt });
      freeCanvas(cvs);
      return makeResult(enc.blob, uniqueName(`${baseName(p.name)}_wm.${enc.ext}`, used), enc.w, enc.h, { note: enc.notes.join(' / ') });
    }, ctrl);
    ctrl.end();
    results.set(res, errors.map((e) => '⚠ ' + e));
    if (res.length) results.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function buildMarkPreview() { const m = buildMark(400); if (m) freeCanvas(m); return !!m; }

  syncSample();
  return {
    title: '워터마크', acceptsFiles: true,
    addFiles: (f) => list.addFiles(f),
    onShow: redraw,
    clear() { list.clear(); results.clear(); if (logoUrl) URL.revokeObjectURL(logoUrl); logo = null; logoUrl = null; imgName.textContent = '선택된 이미지 없음'; wm.useImg = false; useImg.checked = false; syncSample(); },
  };
}
