// 3. 일괄 크롭
import {
  h, decodeFull, freeBitmap, makeCanvas, freeCanvas, limitSize, encodeCanvas, resolveFormat, baseName, makeResult, runBatch, uniqueName, cmToPx, clamp, drawImageHQ,
} from '../core.js';
import { PhotoList, OutputOptions, ResultsPanel, busy, numInput, numVal, select, radioGroup, toast } from '../ui.js';
import { RectEditor } from '../editors.js';

export default async function create(root, app) {
  let mode = 'size';
  let rects = new Map();      // photoId -> {x,y,w,h} (0~1)
  let refRect = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  let refEditor = null;
  let anchor = [0.5, 0.5];

  const list = new PhotoList(root, { onChange: () => { rects.clear(); preview.hidden = true; refreshRef(); } });

  /* ----- 방식 선택 ----- */
  const seg = h('div', { class: 'seg' });
  const modes = [['size', '① 크기 지정(cm/px)'], ['drag', '② 기준 사진에서 드래그'], ['margin', '③ 상하좌우 여백 자르기']];
  const segBtns = modes.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': v === mode, onclick: () => setMode(v) }, t));
  seg.append(...segBtns);

  /* ① 크기 */
  const sUnit = select([['cm', '센티미터(cm)'], ['px', '픽셀(px)']], 'cm');
  const sDpi = numInput(300, { min: 30, max: 1200, width: '80px' });
  const sW = numInput(9, { min: 0.1, step: 'any' });
  const sH = numInput(12, { min: 0.1, step: 'any' });
  const sMode = radioGroup('cr-sm', [
    ['exact', '원본 픽셀에서 지정 크기만큼 잘라내기'],
    ['ratio', '비율만 사용 — 각 사진에서 가능한 가장 큰 영역'],
    ['unify', '비율대로 자른 뒤 지정 크기로 통일(해상도 맞춤)']], 'ratio');
  const anchors = h('div', { class: 'anchors' });
  const anchorBtns = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const b = h('button', { type: 'button', class: r === 1 && c === 1 ? 'on' : '', title: '자를 위치 기준', onclick: () => { anchor = [c / 2, r / 2]; anchorBtns.forEach((x) => x.classList.remove('on')); b.classList.add('on'); } });
    anchorBtns.push(b); anchors.append(b);
  }
  const lockAspect = h('input', { type: 'checkbox', checked: true });
  const pSize = h('div', {},
    h('div', { class: 'row' }, h('label', {}, '단위 ', sUnit), h('label', {}, 'DPI ', sDpi), h('label', {}, '가로 ', sW), '×', h('label', {}, '세로 ', sH)),
    sMode,
    h('div', { class: 'row' }, h('span', { class: 'note' }, '자를 위치(기준점):'), anchors, h('label', {}, lockAspect, '조정할 때 비율 고정')),
    h('p', { class: 'note' }, 'cm → 픽셀 변환은 DPI(인쇄 해상도)를 곱해 계산합니다. 사진 정보에 따라 DPI를 맞춰 주세요.'));

  /* ② 드래그 */
  const refSel = select([['', '(사진을 먼저 불러오세요)']], '', () => refreshRef());
  const refCanvas = h('canvas', {});
  const pDrag = h('div', {},
    h('div', { class: 'row' }, h('label', {}, '기준 사진 ', refSel), h('span', { class: 'note' }, '사진 위를 드래그해서 영역을 그리고, 모서리를 끌어 조정하세요. 같은 비율 영역이 모든 사진에 적용됩니다.')),
    h('div', { class: 'stage' }, refCanvas));

  /* ③ 여백 */
  const mUnit = select([['pct', '% (사진 크기 대비)'], ['px', '픽셀(px)'], ['cm', '센티미터(cm)']], 'pct');
  const mDpi = numInput(300, { min: 30, max: 1200, width: '80px' });
  const mT = numInput(5, { min: 0, step: 'any' }), mB = numInput(5, { min: 0, step: 'any' });
  const mL = numInput(5, { min: 0, step: 'any' }), mR = numInput(5, { min: 0, step: 'any' });
  const pMargin = h('div', {},
    h('div', { class: 'row' }, h('label', {}, '단위 ', mUnit), h('label', {}, 'DPI(cm일 때) ', mDpi)),
    h('div', { class: 'row' }, h('label', {}, '위 ', mT), h('label', {}, '아래 ', mB), h('label', {}, '왼쪽 ', mL), h('label', {}, '오른쪽 ', mR)));

  const panels = { size: pSize, drag: pDrag, margin: pMargin };
  const settings = h('div', { class: 'card' }, h('h2', {}, '2. 크롭 방식'), seg,
    h('div', { style: { marginTop: '10px' } }, pSize, pDrag, pMargin),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => makePreview() }, '미리보기 / 사진별 조정'),
      h('button', { class: 'btn', type: 'button', onclick: () => run(false) }, '미리보기 없이 바로 저장')));
  root.append(settings);
  const out = new OutputOptions(root, { defaultFormat: 'keep' });
  const preview = h('div', { class: 'card', hidden: true });
  root.append(preview);
  const results = new ResultsPanel(root, app, { zipName: 'cropped' });
  results.toolId = 'crop';

  function setMode(m) {
    mode = m;
    segBtns.forEach((b, i) => b.setAttribute('aria-pressed', modes[i][0] === m));
    Object.entries(panels).forEach(([k, el]) => (el.hidden = k !== m));
    preview.hidden = true;
    if (m === 'drag') refreshRef();
  }
  setMode('size');

  function refreshRef() {
    const ps = list.photos;
    const prev = refSel.value;
    refSel.replaceChildren(...(ps.length ? ps.map((p) => h('option', { value: p.id }, p.name)) : [h('option', { value: '' }, '(사진을 먼저 불러오세요)')]));
    if (ps.some((p) => p.id === prev)) refSel.value = prev;
    const p = ps.find((x) => x.id === refSel.value) || ps[0];
    refCanvas.width = refCanvas.height = 1;
    refEditor = null;
    if (!p || mode !== 'drag') return;
    refEditor = new RectEditor(refCanvas, { src: p.preview, iw: p.w, ih: p.h, rect: refRect, allowDraw: true, maxW: 640, onChange: (r) => { refRect = { ...r }; } });
  }

  function sizePx() {
    const d = numVal(sDpi, 300);
    let W = numVal(sW, 1), H = numVal(sH, 1);
    if (sUnit.value === 'cm') { W = cmToPx(W, d); H = cmToPx(H, d); }
    return { W: Math.max(1, W), H: Math.max(1, H) };
  }
  function computeRect(p) {
    if (mode === 'drag') return { ...refRect };
    if (mode === 'margin') {
      const u = mUnit.value, d = numVal(mDpi, 300);
      const conv = (v, total) => (u === 'pct' ? (v / 100) * total : u === 'cm' ? cmToPx(v, d) : v);
      const l = conv(numVal(mL), p.w), r = conv(numVal(mR), p.w), t = conv(numVal(mT), p.h), b = conv(numVal(mB), p.h);
      const x = clamp(l / p.w, 0, 0.95), y = clamp(t / p.h, 0, 0.95);
      return { x, y, w: clamp(1 - x - r / p.w, 0.02, 1 - x), h: clamp(1 - y - b / p.h, 0.02, 1 - y) };
    }
    const { W, H } = sizePx();
    let cw, ch;
    if (sMode.get() === 'exact') {
      const f = Math.min(1, p.w / W, p.h / H);
      cw = W * f; ch = H * f;
    } else if (p.w / p.h > W / H) { ch = p.h; cw = ch * (W / H); } else { cw = p.w; ch = cw / (W / H); }
    const w = cw / p.w, hh = ch / p.h;
    return { x: anchor[0] * (1 - w), y: anchor[1] * (1 - hh), w, h: hh };
  }
  const lockValue = () => (mode === 'size' && lockAspect.checked ? sizePx().W / sizePx().H : null);

  function makePreview() {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    if (mode === 'drag' && !refEditor) refreshRef();
    rects.clear();
    list.photos.forEach((p) => rects.set(p.id, computeRect(p)));
    const cards = list.photos.map((p) => {
      const cv = h('canvas', {});
      const info = h('div', { class: 'meta' });
      const upd = () => { const r = rects.get(p.id); info.textContent = `${p.name} → ${Math.round(r.w * p.w)}×${Math.round(r.h * p.h)}px`; };
      new RectEditor(cv, { src: p.preview, iw: p.w, ih: p.h, rect: rects.get(p.id), lock: lockValue(), maxW: 320, onChange: (r) => { rects.set(p.id, { ...r }); upd(); } });
      upd();
      return h('div', { class: 'pcard' }, cv, info);
    });
    preview.hidden = false;
    preview.replaceChildren(
      h('div', { class: 'sumline' }, h('h2', {}, '3. 미리보기 · 사진별 조정'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => run(true) }, '✔ 이 상태로 최종 저장')),
      h('p', { class: 'note' }, '사각형 안쪽을 끌면 이동, 모서리를 끌면 크기 변경입니다.'),
      h('div', { class: 'cards' }, cards));
    preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function run(useAdj) {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    const ov = out.value;
    const ctrl = busy('크롭하는 중…');
    const used = new Set();
    const { out: res, errors } = await runBatch(list.photos, async (p) => {
      const r = useAdj && rects.has(p.id) ? rects.get(p.id) : computeRect(p);
      const sx = Math.round(r.x * p.w), sy = Math.round(r.y * p.h);
      const sw = clamp(Math.round(r.w * p.w), 1, p.w - sx), sh = clamp(Math.round(r.h * p.h), 1, p.h - sy);
      let ow = sw, oh = sh;
      if (mode === 'size' && sMode.get() === 'unify') { const t = sizePx(); ow = Math.round(t.W); oh = Math.round(t.H); }
      const lim = limitSize(ow, oh);
      const bmp = await decodeFull(p);
      const cv = makeCanvas(lim.w, lim.h);
      const ctx = cv.getContext('2d');
      const fmt = resolveFormat(p, ov.format);
      if (fmt !== 'png') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); }
      drawImageHQ(ctx, bmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      freeBitmap(bmp);
      const enc = await encodeCanvas(cv, { ...ov, format: fmt });
      freeCanvas(cv);
      return makeResult(enc.blob, uniqueName(`${baseName(p.name)}_crop.${enc.ext}`, used), enc.w, enc.h, { note: [lim.clamped ? '기기 한계로 크기가 줄었습니다' : '', ...enc.notes].filter(Boolean).join(' / ') });
    }, ctrl);
    ctrl.end();
    results.set(res, errors.map((e) => '⚠ ' + e));
    if (res.length) results.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return {
    title: '크롭', acceptsFiles: true,
    addFiles: (f) => list.addFiles(f),
    onShow() { if (mode === 'drag') refreshRef(); },
    clear() { list.clear(); rects.clear(); preview.hidden = true; preview.replaceChildren(); results.clear(); refreshRef(); },
  };
}
