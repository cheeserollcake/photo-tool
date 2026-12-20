// 2. 일괄 회전 / 뒤집기
import {
  h, decodeFull, freeBitmap, orientCanvas, freeCanvas, encodeCanvas, resolveFormat, baseName, makeResult, runBatch, uniqueName, limitSize, makeCanvas, drawImageHQ,
} from '../core.js';
import { PhotoList, OutputOptions, ResultsPanel, busy, radioGroup, toast } from '../ui.js';

const OPS = [
  ['cw', '시계방향 90° 회전', 6],
  ['ccw', '반시계방향 90° 회전', 8],
  ['r180', '180° 회전', 3],
  ['flipv', '상하 뒤집기', 4],
  ['fliph', '좌우 반전', 2],
  ['toport', '모두 세로로 맞추기 (가로 사진만 90° 회전)', 0],
  ['toland', '모두 가로로 맞추기 (세로 사진만 90° 회전)', 0],
];

export default async function create(root, app) {
  const skip = new Set();
  const list = new PhotoList(root, { onChange: () => { skip.clear(); renderGrid(); } });
  const op = radioGroup('rot-op', OPS.map(([v, t]) => [v, t]), 'cw', () => { skip.clear(); renderGrid(); });
  const dir = radioGroup('rot-dir', [['cw', '시계방향'], ['ccw', '반시계방향']], 'cw', () => renderGrid());
  const filter = radioGroup('rot-f', [['all', '전체'], ['land', '가로 사진만'], ['port', '세로 사진만']], 'all', () => renderGrid());
  const dirRow = h('div', { class: 'row' }, h('span', { class: 'note' }, '맞추기 회전 방향:'), dir);
  const grid = h('div', { class: 'cards' });
  const settings = h('div', { class: 'card' },
    h('h2', {}, '2. 회전 · 뒤집기 선택'), op, dirRow,
    h('div', { class: 'row' }, h('span', { class: 'note' }, '적용 대상:'), filter),
    h('p', { class: 'note' }, '아래 미리보기에서 체크를 해제한 사진은 건너뜁니다.'));
  root.append(settings);
  const out = new OutputOptions(root, { defaultFormat: 'keep' });
  const prev = h('div', { class: 'card' }, h('div', { class: 'sumline' }, h('h2', {}, '3. 미리보기'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => run() }, '✔ 적용하고 저장')), grid);
  root.append(prev);
  const results = new ResultsPanel(root, app, { zipName: 'rotated' });
  results.toolId = 'rotate';

  // 사진 1장에 적용할 EXIF 방향값(1이면 변경 없음)
  function oriFor(p) {
    const f = filter.get();
    const land = p.w > p.h, port = p.h > p.w; // 정사각형은 어느 쪽도 아님
    if (f === 'land' && !land) return 1;
    if (f === 'port' && !port) return 1;
    const o = op.get();
    if (o === 'toport') return land ? (dir.get() === 'cw' ? 6 : 8) : 1;
    if (o === 'toland') return port ? (dir.get() === 'cw' ? 6 : 8) : 1;
    return OPS.find((x) => x[0] === o)[2];
  }
  function renderGrid() {
    dirRow.style.display = ['toport', 'toland'].includes(op.get()) ? '' : 'none';
    prev.hidden = !list.photos.length;
    grid.replaceChildren(...list.photos.map((p) => {
      const o = oriFor(p);
      const cv = h('canvas', {});
      const t = o === 1 ? null : orientCanvas(p.preview, o);
      const src = t || p.preview;
      const k = Math.min(1, 220 / Math.max(src.width, src.height));
      cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
      cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
      if (t) freeCanvas(t);
      const cb = h('input', { type: 'checkbox', checked: !skip.has(p.id) });
      const card = h('div', { class: 'pcard' + (skip.has(p.id) || o === 1 ? ' skip' : '') }, cv,
        h('div', { class: 'meta' }, `${p.name}`, h('br'), o === 1 ? '변경 없음' : `→ ${o >= 5 ? p.h + '×' + p.w : p.w + '×' + p.h}`),
        h('label', { class: 'row' }, cb, '이 사진에 적용'));
      cb.addEventListener('change', () => { cb.checked ? skip.delete(p.id) : skip.add(p.id); card.classList.toggle('skip', !cb.checked); });
      return card;
    }));
  }
  renderGrid();

  async function run() {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    const ov = out.value;
    const ctrl = busy('회전하는 중…');
    const used = new Set();
    const { out: res, errors } = await runBatch(list.photos, async (p) => {
      const o = skip.has(p.id) ? 1 : oriFor(p);
      const bmp = await decodeFull(p);
      let cv;
      const fmt = resolveFormat(p, ov.format);
      const lim = limitSize(bmp.width, bmp.height);
      if (lim.clamped) { cv = makeCanvas(lim.w, lim.h); drawImageHQ(cv.getContext('2d'), bmp, 0, 0, bmp.width, bmp.height, 0, 0, lim.w, lim.h); if (o > 1) { const t = orientCanvas(cv, o); freeCanvas(cv); cv = t; } }
      else cv = orientCanvas(bmp, o);
      freeBitmap(bmp);
      const enc = await encodeCanvas(cv, { ...ov, format: fmt });
      freeCanvas(cv);
      const suffix = o === 1 ? '' : '_rot';
      return makeResult(enc.blob, uniqueName(`${baseName(p.name)}${suffix}.${enc.ext}`, used), enc.w, enc.h, { note: enc.notes.join(' / ') });
    }, ctrl);
    ctrl.end();
    results.set(res, errors.map((e) => '⚠ ' + e));
    if (res.length) results.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return {
    title: '회전 · 뒤집기', acceptsFiles: true,
    addFiles: (f) => list.addFiles(f),
    clear() { list.clear(); skip.clear(); results.clear(); renderGrid(); },
  };
}
