// 1. 크기 조절
import {
  h, decodeFull, freeBitmap, makeCanvas, freeCanvas, limitSize, encodeCanvas, resolveFormat, baseName,
  makeResult, runBatch, uniqueName, cmToPx, clamp,
} from '../core.js';
import { PhotoList, OutputOptions, ResultsPanel, busy, numInput, numVal, select, radioGroup, toast } from '../ui.js';
import { PlaceEditor, renderPlaced } from '../editors.js';
import { drawRectClipped } from '../core.js';

export default async function create(root, app) {
  let adjusts = new Map(); // photoId -> {s, ox, oy}
  const list = new PhotoList(root, { onChange: () => { adjusts.clear(); preview.hidden = true; updateInfo(); } });

  // ---- 설정 ----
  const unit = select([['px', '픽셀(px)'], ['cm', '센티미터(cm)']], 'px', () => { updateInfo(); });
  const dpi = numInput(300, { min: 30, max: 1200, width: '80px', onInput: () => updateInfo() });
  const wIn = numInput(1200, { min: 1, step: 'any', onInput: () => updateInfo() });
  const hIn = numInput(800, { min: 1, step: 'any', onInput: () => updateInfo() });
  const mode = radioGroup('rs-mode', [['ratio', '기존 비율 유지(동비율)'], ['free', '목표 크기에 딱 맞추기(비율 무시, 늘이기)']], 'ratio', () => updateInfo());
  const fit = select([
    ['cover', '꽉 채우기 — 지정 크기를 가득 채움(넘치는 부분은 잘림)'],
    ['pad', '전체 보이기 — 지정 크기 안에 모두 넣고 남는 곳은 여백색'],
    ['width', '가로 기준 — 가로를 맞추고 세로는 비율대로'],
    ['height', '세로 기준 — 세로를 맞추고 가로는 비율대로'],
    ['inside', '안쪽에 맞춤 — 지정 크기를 넘지 않게(결과 크기는 사진마다 다름)'],
  ], 'cover');
  const bg = h('input', { type: 'color', value: '#ffffff' });
  fit.addEventListener('change', () => updateInfo());
  const infoEl = h('div', { class: 'note' });
  const settings = h('div', { class: 'card' },
    h('h2', {}, '2. 크기 설정'),
    h('div', { class: 'row' }, h('label', {}, '단위 ', unit), h('label', { id: 'dpi-wrap' }, '해상도(DPI) ', dpi), h('span', { class: 'note' }, '※ cm는 DPI로 픽셀 변환')),
    h('div', { class: 'row' }, h('label', {}, '가로 ', wIn), '×', h('label', {}, '세로 ', hIn)),
    mode,
    h('div', { class: 'row', id: 'fit-row' }, h('label', {}, '맞춤 방식 ', fit), h('label', {}, '여백색 ', bg)),
    infoEl,
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => makePreview() }, '미리보기 / 사진별 조정'),
      h('button', { class: 'btn', type: 'button', onclick: () => run(false) }, '미리보기 없이 바로 저장')));
  root.append(settings);
  const out = new OutputOptions(root, { defaultFormat: 'keep' });
  const preview = h('div', { class: 'card', hidden: true });
  root.append(preview);
  const results = new ResultsPanel(root, app, { zipName: 'resized' });
  results.toolId = 'resize';

  function target() {
    const u = unit.value, d = numVal(dpi, 300);
    let W = numVal(wIn, 1), H = numVal(hIn, 1);
    if (u === 'cm') { W = cmToPx(W, d); H = cmToPx(H, d); }
    return { W: Math.max(1, Math.round(W)), H: Math.max(1, Math.round(H)) };
  }
  function updateInfo() {
    settings.querySelector('#dpi-wrap').style.display = unit.value === 'cm' ? '' : 'none';
    settings.querySelector('#fit-row').style.display = mode.get() === 'ratio' ? '' : 'none';
    const t = target();
    adjusts.clear(); preview.hidden = true;
    infoEl.textContent = `→ 목표 ${t.W} × ${t.H} px` + (list.photos.length ? ` (사진 ${list.photos.length}장)` : '');
  }
  updateInfo();

  // 사진 1장에 대한 출력 크기와 기본 배치(출력 비율 좌표)
  function plan(p) {
    const { W, H } = target();
    const m = mode.get(), f = fit.value;
    if (m === 'free') return { outW: W, outH: H, base: { x: 0, y: 0, w: 1, h: 1 } };
    if (f === 'width') return { outW: W, outH: Math.max(1, Math.round((p.h * W) / p.w)), base: { x: 0, y: 0, w: 1, h: 1 } };
    if (f === 'height') return { outW: Math.max(1, Math.round((p.w * H) / p.h)), outH: H, base: { x: 0, y: 0, w: 1, h: 1 } };
    if (f === 'inside') {
      const s = Math.min(W / p.w, H / p.h);
      return { outW: Math.max(1, Math.round(p.w * s)), outH: Math.max(1, Math.round(p.h * s)), base: { x: 0, y: 0, w: 1, h: 1 } };
    }
    const s = f === 'cover' ? Math.max(W / p.w, H / p.h) : Math.min(W / p.w, H / p.h);
    const bw = (p.w * s) / W, bh = (p.h * s) / H;
    return { outW: W, outH: H, base: { x: (1 - bw) / 2, y: (1 - bh) / 2, w: bw, h: bh } };
  }
  const needsBg = () => mode.get() === 'ratio' && fit.value === 'pad';
  const adjOf = (p) => { if (!adjusts.has(p.id)) adjusts.set(p.id, { s: 1, ox: 0, oy: 0 }); return adjusts.get(p.id); };

  function makePreview() {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    preview.hidden = false;
    const cards = list.photos.map((p) => {
      const pl = plan(p), adj = adjOf(p);
      const cv = h('canvas', {});
      const zoom = h('input', { type: 'range', min: 20, max: 400, value: Math.round(adj.s * 100) });
      const info = h('div', { class: 'meta' }, `${p.name} → ${pl.outW}×${pl.outH}px`);
      const ed = new PlaceEditor(cv, { src: p.preview, iw: p.preview.width, ih: p.preview.height, outW: pl.outW, outH: pl.outH, base: pl.base, bg: needsBg() ? bg.value : null, adj,
        onChange: () => { zoom.value = Math.round(adj.s * 100); } });
      zoom.addEventListener('input', () => { adj.s = zoom.value / 100; ed.draw(); });
      const reset = h('button', { class: 'btn sm', type: 'button', onclick: () => { adj.s = 1; adj.ox = 0; adj.oy = 0; zoom.value = 100; ed.draw(); } }, '위치·크기 초기화');
      return h('div', { class: 'pcard' }, cv, info, h('div', { class: 'row' }, h('span', { class: 'note' }, '크기'), zoom), reset);
    });
    preview.replaceChildren(
      h('div', { class: 'sumline' }, h('h2', {}, '3. 미리보기 · 사진별 조정'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => run(true) }, '✔ 이 상태로 최종 저장')),
      h('p', { class: 'note' }, '사진을 끌어서 위치를, 슬라이더나 마우스 휠로 크기를 조정하세요. 투명한 영역은 저장 시 형식에 따라 흰색(JPG)이 됩니다.'),
      h('div', { class: 'cards' }, cards));
    preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function run(useAdj) {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    const ov = out.value;
    const ctrl = busy('크기를 조절하는 중…');
    const used = new Set();
    let clampedAny = false;
    const { out: res, errors } = await runBatch(list.photos, async (p) => {
      const pl = plan(p), adj = useAdj ? adjOf(p) : { s: 1, ox: 0, oy: 0 };
      const lim = limitSize(pl.outW, pl.outH);
      if (lim.clamped) clampedAny = true;
      const bmp = await decodeFull(p);
      const cv = makeCanvas(lim.w, lim.h);
      const ctx = cv.getContext('2d');
      const fmt = resolveFormat(p, ov.format);
      if (needsBg()) { ctx.fillStyle = bg.value; ctx.fillRect(0, 0, cv.width, cv.height); }
      else if (fmt !== 'png') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); }
      const base = pl.base;
      const cx = (base.x + base.w / 2 + adj.ox) * cv.width, cy = (base.y + base.h / 2 + adj.oy) * cv.height;
      const w = base.w * cv.width * adj.s, hh = base.h * cv.height * adj.s;
      drawRectClipped(ctx, bmp, bmp.width, bmp.height, cx - w / 2, cy - hh / 2, w, hh, cv.width, cv.height);
      freeBitmap(bmp);
      const enc = await encodeCanvas(cv, { ...ov, format: fmt });
      freeCanvas(cv);
      const name = uniqueName(`${baseName(p.name)}_${enc.w}x${enc.h}.${enc.ext}`, used);
      return makeResult(enc.blob, name, enc.w, enc.h, { note: [lim.clamped ? '기기 한계로 크기가 줄었습니다' : '', ...enc.notes].filter(Boolean).join(' / ') });
    }, ctrl);
    ctrl.end();
    results.set(res, errors.map((e) => '⚠ ' + e).concat(clampedAny ? ['⚠ 일부 사진은 이 기기의 캔버스 한계(특히 iPhone)로 목표 크기보다 작게 저장되었습니다.'] : []));
    if (res.length) results.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return {
    title: '크기 조절', acceptsFiles: true,
    addFiles: (f) => list.addFiles(f),
    clear() { list.clear(); adjusts.clear(); preview.hidden = true; preview.replaceChildren(); results.clear(); updateInfo(); },
  };
}
