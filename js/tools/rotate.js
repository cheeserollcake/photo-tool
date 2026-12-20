// 2. 일괄 회전 / 뒤집기
import {
  h, decodeFull, freeBitmap, orientCanvas, freeCanvas, encodeCanvas, resolveFormat, baseName, makeResult, runBatch, uniqueName, limitSize, makeCanvas, drawImageHQ,
} from '../core.js';
import { PhotoList, OutputOptions, ResultsPanel, busy, select, toast } from '../ui.js';

const KEYS = [['cw', '시계방향 90°', 6], ['ccw', '반시계방향 90°', 8], ['v', '상하 뒤집기', 4], ['h', '좌우 반전', 2]];
const none = () => ({ cw: false, ccw: false, v: false, h: false });
const isNone = (o) => !o || !(o.cw || o.ccw || o.v || o.h);

// 설정을 순서대로(회전 → 뒤집기) 적용. src는 건드리지 않고 새 캔버스를 반환
function applyOps(src, o) {
  let cur = src, owned = false;
  for (const [k, , ori] of KEYS) {
    if (!o[k]) continue;
    const next = orientCanvas(cur, ori);
    if (owned) freeCanvas(cur);
    cur = next; owned = true;
  }
  if (!owned) { cur = orientCanvas(src, 1); }
  return cur;
}
const swaps = (o) => (o.cw ? 1 : 0) + (o.ccw ? 1 : 0) & 1;

export default async function create(root, app) {
  const ops = new Map();     // photoId -> 사진별 적용된 설정
  const picked = new Set();  // "선택한 사진" 대상
  const list = new PhotoList(root, { onChange: () => { ops.clear(); picked.clear(); renderGrid(); } });

  const boxes = {};
  const chips = KEYS.map(([k, t]) => {
    const i = h('input', { type: 'checkbox' }); boxes[k] = i;
    return h('label', { class: 'chk' }, i, t);
  });
  const current = () => ({ cw: boxes.cw.checked, ccw: boxes.ccw.checked, v: boxes.v.checked, h: boxes.h.checked });
  const target = select([['all', '전체 사진'], ['land', '가로 사진만'], ['port', '세로 사진만'], ['sel', '선택한 사진만']], 'all');

  const grid = h('div', { class: 'cards' });
  const settings = h('div', { class: 'card' },
    h('h2', {}, '2. 회전 · 뒤집기'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: resetAll }, '↺ 원본보기'), ...chips),
    h('div', { class: 'row' }, h('label', {}, '적용 대상 ', target),
      h('button', { class: 'btn primary', type: 'button', onclick: applyBatch }, '일괄 적용')));
  root.append(settings);
  const out = new OutputOptions(root, { defaultFormat: 'keep' });
  const prev = h('div', { class: 'card' }, h('div', { class: 'sumline' }, h('h2', {}, '3. 미리보기'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => run() }, '✔ 저장')), grid);
  root.append(prev);
  const results = new ResultsPanel(root, app, { zipName: 'rotated' });
  results.toolId = 'rotate';

  function resetAll() {
    Object.values(boxes).forEach((b) => (b.checked = false));
    ops.clear(); renderGrid();
  }
  function applyBatch() {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    const t = target.value, cur = current();
    let n = 0;
    for (const p of list.photos) {
      const ok = t === 'all' || (t === 'land' && p.w > p.h) || (t === 'port' && p.h > p.w) || (t === 'sel' && picked.has(p.id));
      if (ok) { ops.set(p.id, { ...cur }); n++; }
    }
    if (!n) toast('적용할 대상 사진이 없습니다');
    renderGrid();
  }
  function renderGrid() {
    prev.hidden = !list.photos.length;
    grid.replaceChildren(...list.photos.map((p) => {
      const o = ops.get(p.id) || none();
      const cv = h('canvas', {});
      const t = isNone(o) ? null : applyOps(p.preview, o);
      const src = t || p.preview;
      const k = Math.min(1, 220 / Math.max(src.width, src.height));
      cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
      cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
      if (t) freeCanvas(t);
      const cb = h('input', { type: 'checkbox', checked: picked.has(p.id) });
      cb.addEventListener('change', () => { cb.checked ? picked.add(p.id) : picked.delete(p.id); });
      const desc = KEYS.filter(([key]) => o[key]).map(([, name]) => name).join(' + ') || '원본';
      const [w, hh] = swaps(o) ? [p.h, p.w] : [p.w, p.h];
      return h('div', { class: 'pcard' }, cv,
        h('div', { class: 'meta' }, p.name, h('br'), `${desc} · ${w}×${hh}`),
        h('label', { class: 'row' }, cb, '선택'));
    }));
  }
  renderGrid();

  async function run() {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    const ov = out.value;
    const ctrl = busy('저장하는 중…');
    const used = new Set();
    const { out: res, errors } = await runBatch(list.photos, async (p) => {
      const o = ops.get(p.id) || none();
      const bmp = await decodeFull(p);
      const fmt = resolveFormat(p, ov.format);
      const lim = limitSize(bmp.width, bmp.height);
      const base = makeCanvas(lim.w, lim.h);
      drawImageHQ(base.getContext('2d'), bmp, 0, 0, bmp.width, bmp.height, 0, 0, lim.w, lim.h);
      freeBitmap(bmp);
      const cv = applyOps(base, o);
      freeCanvas(base);
      const enc = await encodeCanvas(cv, { ...ov, format: fmt });
      freeCanvas(cv);
      const suffix = isNone(o) ? '' : '_rot';
      return makeResult(enc.blob, uniqueName(`${baseName(p.name)}${suffix}.${enc.ext}`, used), enc.w, enc.h, { note: enc.notes.join(' / ') });
    }, ctrl);
    ctrl.end();
    results.set(res, errors.map((e) => '⚠ ' + e));
    if (res.length) results.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return {
    title: '회전 · 뒤집기', acceptsFiles: true,
    addFiles: (f) => list.addFiles(f),
    clear() { list.clear(); ops.clear(); picked.clear(); Object.values(boxes).forEach((b) => (b.checked = false)); results.clear(); renderGrid(); },
  };
}
