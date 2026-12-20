// tpl-io.js — 템플릿(PDF/PPTX) 읽기, 사진 배치 계산, PDF/PPTX 내보내기
import { libs, makeCanvas, freeCanvas, freeBitmap, decodeFull, drawImageHQ, canvasBlob, blobToDataURL } from './core.js';

const EMU = 12700; // 1pt = 12700 EMU
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A = (el, n) => el.getAttribute(n);

/* ================= 읽기 ================= */
export async function loadTemplate(file) {
  const name = file.name;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return loadPdf(name, bytes);
  if (lower.endsWith('.pptx')) return loadPptx(name, bytes);
  throw new Error('PDF 또는 PPTX 파일만 사용할 수 있습니다');
}

async function loadPdf(name, bytes) {
  const pdfjs = await libs.pdfjs();
  const base = new URL('../vendor/pdfjs/', import.meta.url).href;
  const doc = await pdfjs.getDocument({
    data: bytes.slice(), cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/',
    isEvalSupported: false,
  }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    pages.push({ wPt: vp.width, hPt: vp.height, view: p.view, rotate: ((p.rotate % 360) + 360) % 360 });
  }
  return {
    kind: 'pdf', name, bytes, pages,
    async render(i, widthPx) {
      const p = await doc.getPage(i + 1);
      const vp0 = p.getViewport({ scale: 1 });
      const vp = p.getViewport({ scale: widthPx / vp0.width });
      const c = makeCanvas(vp.width, vp.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await p.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
      return c;
    },
    dispose() { try { doc.destroy(); } catch { /* 무시 */ } },
  };
}

async function loadPptx(name, bytes) {
  const JSZip = await libs.jszip();
  const zip = await JSZip.loadAsync(bytes);
  const read = async (p) => { const f = zip.file(p); return f ? f.async('string') : null; };
  const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const pres = await read('ppt/presentation.xml');
  if (!pres) throw new Error('올바른 PPTX 파일이 아닙니다');
  const pdoc = parse(pres);
  const sz = pdoc.getElementsByTagNameNS('*', 'sldSz')[0];
  const cx = +A(sz, 'cx'), cy = +A(sz, 'cy');
  const rels = parse(await read('ppt/_rels/presentation.xml.rels'));
  const relMap = {};
  for (const r of rels.getElementsByTagName('Relationship')) relMap[A(r, 'Id')] = A(r, 'Target');
  const ids = [...pdoc.getElementsByTagNameNS('*', 'sldId')].map((e) => e.getAttributeNS(NS_R, 'id'));
  const slidePaths = ids.map((rid) => 'ppt/' + relMap[rid].replace(/^\/?(ppt\/)?/, ''));
  const pages = [];
  for (const sp of slidePaths) {
    const doc = parse(await read(sp));
    const shapes = [];
    const tree = doc.getElementsByTagNameNS('*', 'spTree')[0];
    if (tree) for (const el of tree.children) {
      const ln = el.localName;
      if (!['sp', 'pic', 'graphicFrame', 'cxnSp'].includes(ln)) continue;
      const xf = el.getElementsByTagNameNS('*', 'xfrm')[0];
      if (!xf) continue;
      const off = xf.getElementsByTagNameNS('*', 'off')[0], ext = xf.getElementsByTagNameNS('*', 'ext')[0];
      if (!off || !ext) continue;
      const text = [...el.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join(' ').trim();
      shapes.push({ kind: ln, x: +A(off, 'x') / cx, y: +A(off, 'y') / cy, w: +A(ext, 'cx') / cx, h: +A(ext, 'cy') / cy, text });
    }
    pages.push({ wPt: cx / EMU, hPt: cy / EMU, view: [0, 0, cx / EMU, cy / EMU], rotate: 0, shapes });
  }
  let thumb = null;
  const tf = zip.file('docProps/thumbnail.jpeg') || zip.file('docProps/thumbnail.jpg') || zip.file('docProps/thumbnail.png');
  if (tf) { try { thumb = await createImageBitmap(new Blob([await tf.async('uint8array')])); } catch { /* 무시 */ } }
  return {
    kind: 'pptx', name, bytes, pages, slidePaths, zip, thumb, cx, cy,
    async render(i, widthPx, { guides = true } = {}) {
      const pg = pages[i];
      const c = makeCanvas(widthPx, widthPx * (pg.hPt / pg.wPt));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      if (i === 0 && thumb) ctx.drawImage(thumb, 0, 0, c.width, c.height);
      const fs = Math.max(8, c.width / 70);
      for (const s of pg.shapes) {
        const x = s.x * c.width, y = s.y * c.height, w = s.w * c.width, hh = s.h * c.height;
        if (guides) { ctx.strokeStyle = 'rgba(120,130,150,.7)'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1; ctx.strokeRect(x, y, w, hh); ctx.setLineDash([]); }
        if (s.kind === 'pic' && !(i === 0 && thumb)) { ctx.fillStyle = 'rgba(150,160,180,.25)'; ctx.fillRect(x, y, w, hh); }
        if (s.text && !(i === 0 && thumb)) {
          ctx.fillStyle = '#333'; ctx.font = `${fs}px sans-serif`; ctx.textBaseline = 'top';
          let line = '', yy = y + 2;
          for (const word of s.text.split(/\s+/)) {
            const t = line ? line + ' ' + word : word;
            if (ctx.measureText(t).width > w - 4 && line) { ctx.fillText(line, x + 2, yy); yy += fs * 1.25; line = word; if (yy > y + hh) break; } else line = t;
          }
          if (line && yy <= y + hh) ctx.fillText(line, x + 2, yy);
        }
      }
      return c;
    },
    dispose() { freeBitmap(thumb); },
  };
}

/* ================= 배치 계산 ================= */
// slot: {x,y,w,h(페이지 비율), fit}, photo: {w,h}, 페이지 크기(pt)
export function placement(slot, photo, pageW, pageH) {
  const sw = slot.w * pageW, sh = slot.h * pageH;
  const full = { sx: 0, sy: 0, sw: photo.w, sh: photo.h };
  if (slot.fit === 'stretch') return { dest: { x: slot.x, y: slot.y, w: slot.w, h: slot.h }, src: full };
  if (slot.fit === 'contain') {
    const s = Math.min(sw / photo.w, sh / photo.h);
    const dw = (photo.w * s) / pageW, dh = (photo.h * s) / pageH;
    return { dest: { x: slot.x + (slot.w - dw) / 2, y: slot.y + (slot.h - dh) / 2, w: dw, h: dh }, src: full };
  }
  const sa = sw / sh, pa = photo.w / photo.h;
  let cw = photo.w, ch = photo.h;
  if (pa > sa) cw = photo.h * sa; else ch = photo.w / sa;
  return { dest: { x: slot.x, y: slot.y, w: slot.w, h: slot.h }, src: { sx: (photo.w - cw) / 2, sy: (photo.h - ch) / 2, sw: cw, sh: ch } };
}

// 사진을 배치 크기에 맞춰 축소(해상도 = dpi)한 JPEG 바이트로 만든다
async function prepareJpeg(photo, place, pageW, pageH, dpi, quality, cache) {
  const d = place.dest, s = place.src;
  let wpx = Math.ceil((d.w * pageW / 72) * dpi);
  wpx = Math.max(8, Math.min(wpx, Math.round(s.sw)));
  const hpx = Math.max(8, Math.round((wpx * d.h * pageH) / (d.w * pageW)));
  const key = [photo.id, wpx, hpx, Math.round(s.sx), Math.round(s.sy), Math.round(s.sw), Math.round(s.sh)].join('|');
  if (cache.has(key)) return cache.get(key);
  const bmp = await decodeFull(photo);
  const c = makeCanvas(wpx, hpx);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, wpx, hpx);
  drawImageHQ(ctx, bmp, s.sx, s.sy, s.sw, s.sh, 0, 0, wpx, hpx);
  freeBitmap(bmp);
  const blob = await canvasBlob(c, 'image/jpeg', quality);
  freeCanvas(c);
  const rec = { bytes: new Uint8Array(await blob.arrayBuffer()), blob, w: wpx, h: hpx, key };
  cache.set(key, rec);
  return rec;
}

/* outPages: [{page, cycle, items:[{slot, photo}]}] */

/* ================= PDF 내보내기 ================= */
export async function exportPdf(tpl, outPages, { dpi, quality }, ctrl) {
  const { PDFDocument, degrees } = await libs.pdflib();
  const out = await PDFDocument.create();
  const src = tpl.kind === 'pdf' ? await PDFDocument.load(tpl.bytes, { ignoreEncryption: true }) : null;
  const embeddedPages = new Map(), bgImages = new Map(), imgCache = new Map(), embImgs = new Map();
  for (let n = 0; n < outPages.length; n++) {
    ctrl.set(n, outPages.length, `${n + 1}번째 페이지`);
    const op = outPages[n], pg = tpl.pages[op.page];
    const [x0, y0, x1, y1] = pg.view;
    const W = x1 - x0, H = y1 - y0, rot = pg.rotate;
    const page = out.addPage([W, H]);
    if (rot) page.setRotation(degrees(rot));
    if (src) {
      if (!embeddedPages.has(op.page)) embeddedPages.set(op.page, await out.embedPage(src.getPage(op.page), { left: x0, bottom: y0, right: x1, top: y1 }));
      page.drawPage(embeddedPages.get(op.page), { x: 0, y: 0 });
    } else {
      if (!bgImages.has(op.page)) {
        const c = await tpl.render(op.page, 1600, { guides: false });
        const b = await canvasBlob(c, 'image/jpeg', 0.9); freeCanvas(c);
        bgImages.set(op.page, await out.embedJpg(new Uint8Array(await b.arrayBuffer())));
      }
      page.drawImage(bgImages.get(op.page), { x: 0, y: 0, width: W, height: H });
    }
    const vw = rot === 90 || rot === 270 ? H : W, vh = rot === 90 || rot === 270 ? W : H;
    for (const it of op.items) {
      const pl = placement(it.slot, it.photo, vw, vh);
      const rec = await prepareJpeg(it.photo, pl, vw, vh, dpi, quality, imgCache);
      if (!embImgs.has(rec.key)) embImgs.set(rec.key, await out.embedJpg(rec.bytes));
      const img = embImgs.get(rec.key);
      const vx = pl.dest.x * vw, vy = pl.dest.y * vh, ws = pl.dest.w * vw, hs = pl.dest.h * vh;
      let o = { width: ws, height: hs };
      if (rot === 0) o = { ...o, x: vx, y: H - vy - hs };
      else if (rot === 90) o = { ...o, x: vy + hs, y: vx, rotate: degrees(90) };
      else if (rot === 180) o = { ...o, x: W - vx, y: vy + hs, rotate: degrees(180) };
      else o = { ...o, x: W - vy - hs, y: H - vx, rotate: degrees(270) };
      page.drawImage(img, o);
    }
  }
  ctrl.set(outPages.length, outPages.length, '파일 만드는 중…');
  const bytes = await out.save();
  imgCache.clear();
  return new Blob([bytes], { type: 'application/pdf' });
}

/* ================= PPTX 내보내기 ================= */
export async function exportPptx(tpl, outPages, { dpi, quality }, ctrl) {
  return tpl.kind === 'pptx' ? exportPptxFromPptx(tpl, outPages, { dpi, quality }, ctrl) : exportPptxFromPdf(tpl, outPages, { dpi, quality }, ctrl);
}

async function exportPptxFromPdf(tpl, outPages, { dpi, quality }, ctrl) {
  const PptxGenJS = await libs.pptx();
  const pptx = new PptxGenJS();
  const p0 = tpl.pages[outPages[0].page];
  const W = p0.wPt, H = p0.hPt;
  pptx.defineLayout({ name: 'TPL', width: W / 72, height: H / 72 });
  pptx.layout = 'TPL';
  const bg = new Map(), imgCache = new Map();
  for (let n = 0; n < outPages.length; n++) {
    ctrl.set(n, outPages.length, `${n + 1}번째 슬라이드`);
    const op = outPages[n], pg = tpl.pages[op.page];
    const slide = pptx.addSlide();
    if (!bg.has(op.page)) {
      const c = await tpl.render(op.page, Math.min(2000, Math.round((pg.wPt / 72) * 150)));
      const b = await canvasBlob(c, 'image/jpeg', 0.88); freeCanvas(c);
      bg.set(op.page, (await blobToDataURL(b)).replace(/^data:/, ''));
    }
    slide.addImage({ data: bg.get(op.page), x: 0, y: 0, w: pg.wPt / 72, h: pg.hPt / 72 });
    for (const it of op.items) {
      const pl = placement(it.slot, it.photo, pg.wPt, pg.hPt);
      const rec = await prepareJpeg(it.photo, pl, pg.wPt, pg.hPt, dpi, quality, imgCache);
      if (!rec.data) rec.data = (await blobToDataURL(rec.blob)).replace(/^data:/, '');
      slide.addImage({ data: rec.data, x: (pl.dest.x * pg.wPt) / 72, y: (pl.dest.y * pg.hPt) / 72, w: (pl.dest.w * pg.wPt) / 72, h: (pl.dest.h * pg.hPt) / 72 });
    }
  }
  ctrl.set(outPages.length, outPages.length, '파일 만드는 중…');
  const out = await pptx.write({ outputType: 'blob' });
  imgCache.clear();
  return out;
}

async function exportPptxFromPptx(tpl, outPages, { dpi, quality }, ctrl) {
  const JSZip = await libs.jszip();
  const zip = await JSZip.loadAsync(tpl.bytes);
  const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const ser = (d) => new XMLSerializer().serializeToString(d);
  const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
  const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const getTxt = (p) => zip.file(p).async('string');

  const presPath = 'ppt/presentation.xml', presRelPath = 'ppt/_rels/presentation.xml.rels';
  const presDoc = parse(await getTxt(presPath));
  const presRels = parse(await getTxt(presRelPath));
  const ctDoc = parse(await getTxt('[Content_Types].xml'));
  const ctRoot = ctDoc.documentElement;
  const hasDefault = (ext) => [...ctRoot.getElementsByTagName('Default')].some((d) => d.getAttribute('Extension').toLowerCase() === ext);
  if (!hasDefault('jpg')) { const d = ctDoc.createElementNS(ctRoot.namespaceURI, 'Default'); d.setAttribute('Extension', 'jpg'); d.setAttribute('ContentType', 'image/jpeg'); ctRoot.insertBefore(d, ctRoot.firstChild); }

  const sldIdLst = presDoc.getElementsByTagNameNS('*', 'sldIdLst')[0];
  const sldIds = [...sldIdLst.getElementsByTagNameNS('*', 'sldId')];
  let maxId = Math.max(255, ...sldIds.map((e) => +e.getAttribute('id')));
  let maxSlideNo = 0;
  zip.forEach((p) => { const m = p.match(/^ppt\/slides\/slide(\d+)\.xml$/); if (m) maxSlideNo = Math.max(maxSlideNo, +m[1]); });
  let relN = 1000, mediaN = 1;
  const relNs = (d) => d.documentElement.namespaceURI || PKG_REL;
  const origCount = tpl.slidePaths.length;
  const used = new Map(); // 원본 슬라이드 사용 여부
  const newOrder = []; // sldId 요소 순서
  const imgCache = new Map(), mediaPaths = new Map();

  for (let n = 0; n < outPages.length; n++) {
    ctrl.set(n, outPages.length, `${n + 1}번째 슬라이드`);
    const op = outPages[n], pg = tpl.pages[op.page];
    let slidePath, sldIdEl;
    if (op.cycle === 0) { slidePath = tpl.slidePaths[op.page]; sldIdEl = sldIds[op.page]; used.set(op.page, true); }
    else {
      // 원본 슬라이드를 복제
      maxSlideNo++; maxId++;
      slidePath = `ppt/slides/slide${maxSlideNo}.xml`;
      const origPath = tpl.slidePaths[op.page];
      zip.file(slidePath, await tpl.zip.file(origPath).async('string'));
      const relPathOrig = origPath.replace(/slides\/([^/]+)$/, 'slides/_rels/$1.rels');
      const relFile = tpl.zip.file(relPathOrig);
      const rdoc = relFile ? parse(await relFile.async('string')) : parse(`<Relationships xmlns="${PKG_REL}"/>`);
      for (const r of [...rdoc.getElementsByTagName('Relationship')]) if (/notesSlide$/.test(r.getAttribute('Type'))) r.parentNode.removeChild(r);
      zip.file(slidePath.replace(/slides\/([^/]+)$/, 'slides/_rels/$1.rels'), ser(rdoc));
      const ov = ctDoc.createElementNS(ctRoot.namespaceURI, 'Override');
      ov.setAttribute('PartName', '/' + slidePath); ov.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml');
      ctRoot.appendChild(ov);
      const rid = 'rIdCp' + (++relN);
      const rel = presRels.createElementNS(relNs(presRels), 'Relationship');
      rel.setAttribute('Id', rid); rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide'); rel.setAttribute('Target', 'slides/' + slidePath.split('/').pop());
      presRels.documentElement.appendChild(rel);
      sldIdEl = presDoc.createElementNS(sldIds[0].namespaceURI, sldIds[0].prefix ? sldIds[0].prefix + ':sldId' : 'sldId');
      sldIdEl.setAttribute('id', String(maxId));
      sldIdEl.setAttributeNS(NS_R, (sldIds[0].getAttributeNodeNS(NS_R, 'id')?.prefix || 'r') + ':id', rid);
    }
    newOrder.push(sldIdEl);
    if (!op.items.length) continue;
    // 슬라이드 XML과 관계 파일 수정
    const sdoc = parse(await getTxt(slidePath));
    const tree = sdoc.getElementsByTagNameNS('*', 'spTree')[0];
    const relPath = slidePath.replace(/slides\/([^/]+)$/, 'slides/_rels/$1.rels');
    const rf = zip.file(relPath);
    const rdoc = rf ? parse(await rf.async('string')) : parse(`<Relationships xmlns="${PKG_REL}"/>`);
    let maxShape = 1;
    for (const e of sdoc.getElementsByTagNameNS('*', 'cNvPr')) maxShape = Math.max(maxShape, +e.getAttribute('id') || 0);
    for (const it of op.items) {
      const pl = placement(it.slot, it.photo, pg.wPt, pg.hPt);
      const rec = await prepareJpeg(it.photo, pl, pg.wPt, pg.hPt, dpi, quality, imgCache);
      if (!mediaPaths.has(rec.key)) { const mp = `ppt/media/tplimg${mediaN++}.jpg`; zip.file(mp, rec.bytes); mediaPaths.set(rec.key, mp); }
      const mp = mediaPaths.get(rec.key);
      const rid = 'rIdImg' + (++relN);
      const rel = rdoc.createElementNS(relNs(rdoc), 'Relationship');
      rel.setAttribute('Id', rid); rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'); rel.setAttribute('Target', '../media/' + mp.split('/').pop());
      rdoc.documentElement.appendChild(rel);
      const pic = parse(
        `<p:pic xmlns:p="${NS_P}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><p:nvPicPr><p:cNvPr id="${++maxShape}" name="사진 ${maxShape}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="${Math.round(pl.dest.x * tpl.cx)}" y="${Math.round(pl.dest.y * tpl.cy)}"/><a:ext cx="${Math.round(pl.dest.w * tpl.cx)}" cy="${Math.round(pl.dest.h * tpl.cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`).documentElement;
      const node = sdoc.importNode(pic, true);
      const ext = [...tree.children].find((c) => c.localName === 'extLst');
      if (ext) tree.insertBefore(node, ext); else tree.appendChild(node);
    }
    zip.file(slidePath, ser(sdoc));
    zip.file(relPath, ser(rdoc));
  }
  // 슬라이드 목록 재구성(사용하지 않는 원본 슬라이드는 목록에서 제외)
  for (const e of sldIds) sldIdLst.removeChild(e);
  for (const e of newOrder) sldIdLst.appendChild(e);
  void origCount;
  zip.file(presPath, ser(presDoc));
  zip.file(presRelPath, ser(presRels));
  zip.file('[Content_Types].xml', ser(ctDoc));
  ctrl.set(outPages.length, outPages.length, '파일 만드는 중…');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  imgCache.clear();
  return blob;
}
