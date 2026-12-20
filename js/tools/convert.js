// 4. 형식 변환 · 용량 조절
import {
  h, decodeFull, freeBitmap, makeCanvas, freeCanvas, limitSize, encodeCanvas, resolveFormat, baseName, makeResult, runBatch, uniqueName, drawImageHQ, fmtBytes,
} from '../core.js';
import { PhotoList, OutputOptions, ResultsPanel, busy, numInput, numVal, toast } from '../ui.js';

export default async function create(root, app) {
  const list = new PhotoList(root, {
    hint: 'HEIC · RAW · JPG · PNG · WebP · AVIF · GIF · BMP …',
    extra: h('p', { class: 'note' },
      'HEIC: 아이폰 사진을 JPG/PNG로 변환합니다. RAW(CR2·NEF·ARW·DNG 등): 브라우저에서 RAW 현상은 불가능하므로 파일 안에 들어있는 고화질 JPEG 미리보기를 꺼내 변환합니다(원본 RAW 센서 데이터가 아님).'),
  });
  const out = new OutputOptions(root, { title: '2. 변환 형식 · 목표 용량', defaultFormat: 'jpeg', allowKeep: true, sizeDefaultOn: false });
  const useLong = h('input', { type: 'checkbox' });
  const longPx = numInput(2048, { min: 16, max: 16000, width: '90px' });
  out.el.insertBefore(h('div', { class: 'row' }, h('label', {}, useLong, '긴 변 최대 크기 제한 '), longPx, 'px'), out.el.querySelector('p.note'));
  const go = h('div', { class: 'card' }, h('button', { class: 'btn primary', type: 'button', onclick: () => run() }, '✔ 변환하기'));
  root.append(go);
  const results = new ResultsPanel(root, app, { zipName: 'converted' });
  results.toolId = 'convert';

  async function run() {
    if (!list.photos.length) return toast('먼저 사진을 불러오세요');
    const ov = out.value;
    const ctrl = busy('변환하는 중…');
    const used = new Set();
    const { out: res, errors } = await runBatch(list.photos, async (p) => {
      const bmp = await decodeFull(p);
      let W = bmp.width, H = bmp.height;
      if (useLong.checked) { const k = Math.min(1, numVal(longPx, 2048) / Math.max(W, H)); W = Math.round(W * k); H = Math.round(H * k); }
      const lim = limitSize(W, H);
      const cv = makeCanvas(lim.w, lim.h);
      const ctx = cv.getContext('2d');
      const fmt = resolveFormat(p, ov.format);
      if (fmt !== 'png') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); }
      drawImageHQ(ctx, bmp, 0, 0, bmp.width, bmp.height, 0, 0, cv.width, cv.height);
      freeBitmap(bmp);
      const enc = await encodeCanvas(cv, { ...ov, format: fmt });
      freeCanvas(cv);
      const note = [`원본 ${fmtBytes(p.srcSize)} → ${fmtBytes(enc.blob.size)}`, ...enc.notes].join(' / ');
      return makeResult(enc.blob, uniqueName(`${baseName(p.name)}.${enc.ext}`, used), enc.w, enc.h, { note });
    }, ctrl);
    ctrl.end();
    results.set(res, errors.map((e) => '⚠ ' + e));
    if (res.length) results.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return {
    title: '형식 변환 · 용량', acceptsFiles: true,
    addFiles: (f) => list.addFiles(f),
    clear() { list.clear(); results.clear(); },
  };
}
