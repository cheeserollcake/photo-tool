// core.js — 사진 디코딩/그리기/인코딩/저장 공통 기능 (전부 브라우저 안에서만 동작)

/* ---------- 작은 도우미 ---------- */
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = !!v;
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}
export const uid = () => Math.random().toString(36).slice(2, 10);
export const tick = () => new Promise((r) => setTimeout(r, 0));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}
export const baseName = (n) => n.replace(/\.[^.]+$/, '');
export const extOf = (n) => (n.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
export function uniqueName(name, used) {
  if (!used.has(name)) { used.add(name); return name; }
  const b = baseName(name), e = extOf(name);
  for (let i = 2; ; i++) {
    const n = `${b}_${i}${e ? '.' + e : ''}`;
    if (!used.has(n)) { used.add(n); return n; }
  }
}

/* ---------- 라이브러리 지연 로드(모두 이 사이트 안의 vendor/ 폴더) ---------- */
const scriptCache = {};
function loadScript(src) {
  return (scriptCache[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => rej(new Error('라이브러리를 불러오지 못했습니다: ' + src));
    document.head.append(s);
  }));
}
export const libs = {
  async heif() {
    await loadScript('vendor/libheif-bundle.js');
    let m = window.libheif();
    if (m && typeof m.then === 'function' && !m.HeifDecoder) m = await m;
    return m;
  },
  async jszip() { await loadScript('vendor/jszip.min.js'); return window.JSZip; },
  async pdflib() { await loadScript('vendor/pdf-lib.min.js'); return window.PDFLib; },
  async pptx() { await loadScript('vendor/pptxgen.bundle.js'); return window.PptxGenJS; },
  async pdfjs() {
    const m = await import('../vendor/pdf.min.mjs');
    m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  },
};

/* ---------- 캔버스 ---------- */
export const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const MAX_SIDE = 16384;
export const MAX_AREA = IS_IOS ? 16777216 : 200000000;
export function limitSize(w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (w <= MAX_SIDE && h <= MAX_SIDE && w * h <= MAX_AREA) return { w, h, clamped: false };
  const s = Math.min(MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.floor(w * s)), h: Math.max(1, Math.floor(h * s)), clamped: true };
}
export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
export function freeCanvas(c) { if (c && c.width !== undefined) { c.width = 0; c.height = 0; } }
export function freeBitmap(b) { try { b && b.close && b.close(); } catch { /* 무시 */ } }

// 큰 축소는 절반씩 줄여가며 그려서 품질 유지
export function drawImageHQ(ctx, img, sx, sy, sw, sh, dx, dy, dw, dh) {
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  let src = img, cx = sx, cy = sy, cw = sw, ch = sh;
  const temps = [];
  while (cw / dw > 2 || ch / dh > 2) {
    const nw = cw / dw > 2 ? Math.ceil(cw / 2) : Math.ceil(cw);
    const nh = ch / dh > 2 ? Math.ceil(ch / 2) : Math.ceil(ch);
    const t = makeCanvas(nw, nh);
    const tc = t.getContext('2d');
    tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high';
    tc.drawImage(src, cx, cy, cw, ch, 0, 0, nw, nh);
    temps.push(t);
    src = t; cx = 0; cy = 0; cw = nw; ch = nh;
  }
  ctx.drawImage(src, cx, cy, cw, ch, dx, dy, dw, dh);
  temps.forEach(freeCanvas);
}

// 목적지 사각형이 캔버스 밖으로 나가는 경우 보이는 부분만 그림
export function drawRectClipped(ctx, img, iw, ih, x, y, w, h, outW, outH) {
  const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(outW, x + w), y1 = Math.min(outH, y + h);
  if (x1 <= x0 || y1 <= y0 || w <= 0 || h <= 0) return;
  const sx = ((x0 - x) / w) * iw, sy = ((y0 - y) / h) * ih;
  const sw = ((x1 - x0) / w) * iw, sh = ((y1 - y0) / h) * ih;
  drawImageHQ(ctx, img, sx, sy, sw, sh, x0, y0, x1 - x0, y1 - y0);
}

// EXIF 방향값(1~8)에 따라 회전/뒤집기
export function orientCanvas(src, ori) {
  const w = src.width, h = src.height;
  const swap = ori >= 5;
  const c = makeCanvas(swap ? h : w, swap ? w : h);
  const ctx = c.getContext('2d');
  const M = { 1: [1, 0, 0, 1, 0, 0], 2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h],
    5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, h, 0], 7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w] }[ori] || [1, 0, 0, 1, 0, 0];
  ctx.setTransform(...M);
  ctx.drawImage(src, 0, 0);
  return c;
}

/* ---------- 파일 → 사진 ---------- */
export const RAW_EXT = ['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'orf', 'rw2', 'raf', 'pef', 'srw', 'x3f', 'erf', 'mrw', '3fr', 'raw'];
export const HEIC_EXT = ['heic', 'heif', 'hif'];
export const ACCEPT = 'image/*,' + [...HEIC_EXT, ...RAW_EXT].map((e) => '.' + e).join(',');

export async function blobToBitmap(blob, opts = {}) {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image', ...opts }); }
  catch (e1) { try { return await createImageBitmap(blob); } catch (e2) { throw e1; } }
}

function tiffOrientation(dv, start) {
  try {
    const le = dv.getUint16(start) === 0x4949;
    if (dv.getUint16(start + 2, le) !== 42) return null;
    let p = start + dv.getUint32(start + 4, le);
    const n = dv.getUint16(p, le); p += 2;
    for (let i = 0; i < n; i++, p += 12) {
      if (dv.getUint16(p, le) === 0x0112) return dv.getUint16(p + 8, le);
    }
  } catch { /* 무시 */ }
  return null;
}
function jpegOrientation(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    const m = bytes[i + 1], len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (m === 0xe1 && bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78) return tiffOrientation(dv, i + 10);
    if (m === 0xda) break;
    i += 2 + len;
  }
  return null;
}
// JPEG의 끝 위치를 구조대로 계산(내부 썸네일에 속지 않도록)
function jpegEnd(b, start) {
  const n = b.length;
  let i = start + 2;
  while (i + 1 < n) {
    if (b[i] !== 0xff) return -1;
    const m = b[i + 1];
    if (m === 0xd9) return i + 2;
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    i += 2 + len;
    if (m === 0xda) {
      while (i + 1 < n) {
        if (b[i] === 0xff) { const c = b[i + 1]; if (c === 0 || (c >= 0xd0 && c <= 0xd7)) { i += 2; continue; } break; }
        i++;
      }
    }
  }
  return -1;
}
// RAW 안에 들어있는 가장 큰 JPEG 미리보기를 찾아 반환
export async function extractRawJpeg(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const cands = [];
  for (let i = 0; i < buf.length - 3;) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) {
      const e = jpegEnd(buf, i);
      if (e > i + 2048) { cands.push({ s: i, e }); i = e; continue; }
    }
    i++;
  }
  cands.sort((a, b) => (b.e - b.s) - (a.e - a.s));
  let tiffOri = null;
  if (buf.length > 16 && ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a) || (buf[0] === 0x4d && buf[1] === 0x4d && buf[3] === 0x2a))) {
    tiffOri = tiffOrientation(new DataView(buf.buffer, buf.byteOffset, buf.byteLength), 0);
  }
  for (const c of cands.slice(0, 6)) {
    const part = buf.slice(c.s, c.e);
    const blob = new Blob([part], { type: 'image/jpeg' });
    try {
      const bmp = await createImageBitmap(blob);
      const w = bmp.width, hh = bmp.height;
      const jo = jpegOrientation(part);
      if (!jo && tiffOri && tiffOri > 1) {
        const cv = orientCanvas(bmp, tiffOri); freeBitmap(bmp);
        const out = await canvasBlob(cv, 'image/jpeg', 0.95); freeCanvas(cv);
        return out;
      }
      freeBitmap(bmp);
      if (w * hh > 0) return blob;
    } catch { /* 다음 후보 */ }
  }
  throw new Error('이 RAW 파일에서 미리보기 이미지를 찾지 못했습니다');
}

// 브라우저가 HEIC를 직접 못 읽을 때: libheif(WebAssembly)로 디코딩 → 고화질 JPEG
async function decodeHeic(file) {
  const mod = await libs.heif();
  const dec = new mod.HeifDecoder();
  const imgs = dec.decode(new Uint8Array(await file.arrayBuffer()));
  if (!imgs || !imgs.length) throw new Error('HEIC 파일을 해석하지 못했습니다');
  const img = imgs[0];
  const w = img.get_width(), hh = img.get_height();
  const buf = { data: new Uint8ClampedArray(w * hh * 4), width: w, height: hh };
  const data = await new Promise((res, rej) => img.display(buf, (d) => (d ? res(d) : rej(new Error('HEIC 변환 실패')))));
  const c = makeCanvas(w, hh);
  c.getContext('2d').putImageData(new ImageData(data.data, w, hh), 0, 0);
  const blob = await canvasBlob(c, 'image/jpeg', 0.95);
  freeCanvas(c);
  try { imgs.forEach((i) => i.free && i.free()); } catch { /* 무시 */ }
  return blob;
}

// 어떤 형식이든 브라우저가 읽을 수 있는 Blob으로 정규화
export async function normalizeInput(file) {
  const ext = extOf(file.name);
  const type = (file.type || '').toLowerCase();
  if (HEIC_EXT.includes(ext) || /heic|heif/.test(type)) {
    try { const b = await blobToBitmap(file); freeBitmap(b); return { blob: file, kind: 'heic-native' }; } catch { /* libheif로 */ }
    return { blob: await decodeHeic(file), kind: 'heic' };
  }
  if (RAW_EXT.includes(ext)) return { blob: await extractRawJpeg(file), kind: 'raw' };
  return { blob: file, kind: 'normal' };
}

export async function loadPhoto(file) {
  const { blob, kind } = await normalizeInput(file);
  const bmp = await blobToBitmap(blob);
  const w = bmp.width, hh = bmp.height;
  const pv = makeCanvas(1, 1);
  const s = Math.min(1, 640 / Math.max(w, hh));
  pv.width = Math.max(1, Math.round(w * s)); pv.height = Math.max(1, Math.round(hh * s));
  drawImageHQ(pv.getContext('2d'), bmp, 0, 0, w, hh, 0, 0, pv.width, pv.height);
  freeBitmap(bmp);
  const tw = Math.min(1, 160 / Math.max(pv.width, pv.height));
  const tc = makeCanvas(pv.width * tw, pv.height * tw);
  tc.getContext('2d').drawImage(pv, 0, 0, tc.width, tc.height);
  const tb = await canvasBlob(tc, 'image/jpeg', 0.7); freeCanvas(tc);
  let type = (blob.type || '').toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) type = 'image/jpeg';
  return {
    id: uid(), name: file.name, ext: extOf(file.name).toUpperCase(), blob, srcSize: file.size, kind, type, w, h: hh,
    preview: pv, thumbUrl: URL.createObjectURL(tb),
  };
}
export function disposePhoto(p) {
  if (!p) return;
  if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
  freeCanvas(p.preview); p.preview = null; p.blob = null; p.thumbUrl = null;
}
export const decodeFull = (photo) => blobToBitmap(photo.blob);

/* ---------- 인코딩 ---------- */
export function canvasBlob(c, type, q) {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('이미지 인코딩 실패'))), type, q));
}
const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };
export function flatten(c, color = '#ffffff') {
  const o = makeCanvas(c.width, c.height);
  const x = o.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0);
  return o;
}
export function resolveFormat(photo, fmt) {
  if (fmt !== 'keep') return fmt;
  const t = photo?.type || 'image/jpeg';
  return t === 'image/png' ? 'png' : t === 'image/webp' ? 'webp' : 'jpeg';
}
// 캔버스를 지정한 형식으로 인코딩. 목표 용량이 있으면 품질 → 형식 → 크기 순으로 줄임.
export async function encodeCanvas(canvas, o = {}) {
  const { format = 'jpeg', quality = 0.9, maxBytes = 0, autoFormat = true, allowDownscale = true } = o;
  let fmt = format;
  let notes = [];
  const tmp = [];
  const prep = (c, f) => { if (f === 'png') return c; const fl = flatten(c); tmp.push(fl); return fl; };
  const enc = async (c, f, q) => {
    let b = await canvasBlob(c, MIME[f], q);
    if (b.type && b.type !== MIME[f] && f === 'webp') { fmt = 'jpeg'; notes.push('이 브라우저는 WebP 저장을 지원하지 않아 JPG로 저장'); const j = prep(c, 'jpeg'); b = await canvasBlob(j, MIME.jpeg, q); return { b, f: 'jpeg' }; }
    return { b, f };
  };
  let work = canvas, w = canvas.width, hgt = canvas.height, f = fmt;
  try {
    work = prep(canvas, f);
    if (!maxBytes) {
      const r = await enc(work, f, quality);
      return { blob: r.b, fmt: r.f, ext: EXT[r.f], w, h: hgt, notes };
    }
    // 목표 용량 맞추기
    if (f === 'png') {
      const r = await enc(work, 'png');
      if (r.b.size <= maxBytes) return { blob: r.b, fmt: 'png', ext: 'png', w, h: hgt, notes };
      if (autoFormat) { f = 'jpeg'; notes.push('PNG는 용량을 줄일 수 없어 JPG로 변환'); work = prep(canvas, f); }
    }
    const search = async (c, f0) => {
      let r = await enc(c, f0, quality);
      if (r.b.size <= maxBytes) return r;
      let lo = 0.15, hi = quality, best = null;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        const t = await enc(c, f0, mid);
        if (t.b.size <= maxBytes) { best = t; lo = mid; } else hi = mid;
      }
      return best;
    };
    if (f !== 'png') {
      let r = await search(work, f);
      if (r) return { blob: r.b, fmt: r.f, ext: EXT[r.f], w, h: hgt, notes };
    }
    if (!allowDownscale) {
      const r = await enc(work, f === 'png' ? 'png' : f, 0.15);
      notes.push('목표 용량에 도달하지 못했습니다');
      return { blob: r.b, fmt: r.f, ext: EXT[r.f], w, h: hgt, notes };
    }
    // 크기를 줄여가며 재시도
    let scale = 0.85, last = null;
    for (let i = 0; i < 14; i++) {
      const nw = Math.max(16, Math.round(canvas.width * scale)), nh = Math.max(16, Math.round(canvas.height * scale));
      const sc = makeCanvas(nw, nh);
      const sctx = sc.getContext('2d');
      if (f !== 'png') { sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, nw, nh); }
      drawImageHQ(sctx, canvas, 0, 0, canvas.width, canvas.height, 0, 0, nw, nh);
      const r = f === 'png' ? await enc(sc, 'png') : await search(sc, f);
      freeCanvas(sc);
      if (r) last = { r, nw, nh };
      if (r && r.b.size <= maxBytes) {
        notes.push(`용량을 맞추기 위해 ${canvas.width}×${canvas.height} → ${nw}×${nh}로 축소`);
        return { blob: r.b, fmt: r.f, ext: EXT[r.f], w: nw, h: nh, notes };
      }
      scale *= 0.85;
      if (nw <= 16 || nh <= 16) break;
    }
    if (last) { notes.push('목표 용량에 도달하지 못했습니다'); return { blob: last.r.b, fmt: last.r.f, ext: EXT[last.r.f], w: last.nw, h: last.nh, notes }; }
    throw new Error('목표 용량으로 줄이지 못했습니다');
  } finally {
    tmp.forEach(freeCanvas);
  }
}

export function makeResult(blob, name, w, h, extra = {}) {
  return { id: uid(), name, blob, w, h, size: blob.size, url: URL.createObjectURL(blob), ...extra };
}
export function disposeResults(list) {
  (list || []).forEach((r) => { if (r.url) URL.revokeObjectURL(r.url); r.url = null; r.blob = null; });
}

/* ---------- 배치 실행 ---------- */
export async function runBatch(items, worker, ctrl) {
  const out = [], errors = [];
  for (let i = 0; i < items.length; i++) {
    if (ctrl.cancelled) break;
    ctrl.set(i, items.length, items[i].name || '');
    try { const r = await worker(items[i], i); if (r) out.push(r); }
    catch (e) { console.error(e); errors.push(`${items[i].name || i + 1}: ${e.message || e}`); }
    await tick();
  }
  ctrl.set(items.length, items.length, '');
  return { out, errors };
}

/* ---------- 저장/복사/공유 ---------- */
export function triggerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}
export async function makeZip(results, store = true) {
  const JSZip = await libs.jszip();
  const z = new JSZip();
  for (const r of results) z.file(r.name, r.blob, { compression: store ? 'STORE' : 'DEFLATE' });
  return z.generateAsync({ type: 'blob', compression: 'STORE' });
}
export const canPickFolder = () => typeof window.showDirectoryPicker === 'function';
export async function saveToFolder(results) {
  const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
  for (const r of results) {
    const fh = await dir.getFileHandle(r.name, { create: true });
    const w = await fh.createWritable();
    await w.write(r.blob); await w.close();
  }
  return dir.name;
}
export function canShareFiles(results) {
  try {
    if (!navigator.canShare || !navigator.share) return false;
    const files = results.slice(0, 3).map((r) => new File([r.blob], r.name, { type: r.blob.type }));
    return navigator.canShare({ files });
  } catch { return false; }
}
export async function shareFiles(results) {
  const files = results.map((r) => new File([r.blob], r.name, { type: r.blob.type }));
  await navigator.share({ files });
}
// 클립보드는 PNG만 안정적으로 지원 → PNG로 변환해서 복사(사용자 클릭 안에서 호출해야 함)
export function copyImage(blob) {
  if (!navigator.clipboard || !window.ClipboardItem) return Promise.reject(new Error('이 브라우저는 이미지 복사를 지원하지 않습니다'));
  const pngPromise = (async () => {
    if (blob.type === 'image/png') return blob;
    const bmp = await blobToBitmap(blob);
    const c = makeCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    freeBitmap(bmp);
    const out = await canvasBlob(c, 'image/png'); freeCanvas(c);
    return out;
  })();
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngPromise })]);
}

/* ---------- 단위 ---------- */
export const cmToPx = (cm, dpi) => (cm / 2.54) * dpi;
export function blobToDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
