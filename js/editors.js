// editors.js — 드래그로 조작하는 편집 부품 (크롭 사각형, 위치/확대 이동)
import { makeCanvas, clamp, drawRectClipped } from './core.js';

function localPoint(canvas, e) {
  const b = canvas.getBoundingClientRect();
  return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height, bw: b.width, bh: b.height };
}

/* 사진 위에 크롭 사각형을 올려놓고 이동/크기 조절 (좌표는 모두 0~1 비율) */
export class RectEditor {
  constructor(canvas, { src, iw, ih, rect, lock = null, allowDraw = false, maxW = 480, onChange = () => {} }) {
    this.cv = canvas; this.src = src; this.iw = iw; this.ih = ih; this.rect = { ...rect };
    this.lock = lock; this.allowDraw = allowDraw; this.onChange = onChange; this.drag = null;
    canvas.width = Math.max(40, Math.round(maxW * (iw >= ih ? 1 : iw / ih)));
    canvas.height = Math.max(40, Math.round(canvas.width * ih / iw));
    canvas.style.cursor = 'crosshair';
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    const up = (e) => { if (this.drag) { this.drag = null; try { canvas.releasePointerCapture(e.pointerId); } catch { /* 무시 */ } } };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    this.draw();
  }
  setRect(r, silent) { this.rect = { ...r }; this.draw(); if (!silent) this.onChange(this.rect); }
  setLock(l) { this.lock = l; }
  hit(p) {
    const r = this.rect, tol = Math.max(14 / p.bw, 0.015), tolY = Math.max(14 / p.bh, 0.015);
    const corners = { nw: [r.x, r.y], ne: [r.x + r.w, r.y], sw: [r.x, r.y + r.h], se: [r.x + r.w, r.y + r.h] };
    for (const [k, [cx, cy]] of Object.entries(corners)) if (Math.abs(p.x - cx) < tol && Math.abs(p.y - cy) < tolY) return k;
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return 'move';
    return null;
  }
  down(e) {
    const p = localPoint(this.cv, e);
    let k = this.hit(p);
    if (!k && this.allowDraw) {
      this.drag = { kind: 'new', ax: clamp(p.x, 0, 1), ay: clamp(p.y, 0, 1) };
      this.rect = { x: this.drag.ax, y: this.drag.ay, w: 0.001, h: 0.001 };
    } else if (!k) return;
    else if (k === 'move') this.drag = { kind: 'move', px: p.x, py: p.y, r0: { ...this.rect } };
    else {
      const r = this.rect;
      const ax = k.includes('w') ? r.x + r.w : r.x, ay = k.includes('n') ? r.y + r.h : r.y;
      this.drag = { kind: 'resize', ax, ay };
    }
    this.cv.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  move(e) {
    const p = localPoint(this.cv, e);
    if (!this.drag) {
      const k = this.hit(p);
      this.cv.style.cursor = k === 'move' ? 'move' : k ? (k === 'nw' || k === 'se' ? 'nwse-resize' : 'nesw-resize') : this.allowDraw ? 'crosshair' : 'default';
      return;
    }
    const d = this.drag;
    if (d.kind === 'move') {
      const r0 = d.r0;
      this.rect = { ...r0, x: clamp(r0.x + p.x - d.px, 0, 1 - r0.w), y: clamp(r0.y + p.y - d.py, 0, 1 - r0.h) };
    } else {
      const fx = clamp(p.x, 0, 1), fy = clamp(p.y, 0, 1);
      let w = Math.abs(fx - d.ax), hh = Math.abs(fy - d.ay);
      const dirx = fx < d.ax ? -1 : 1, diry = fy < d.ay ? -1 : 1;
      if (this.lock) {
        const r = this.lock * this.ih / this.iw; // w/h (비율 좌표계)
        if (w / r > hh) hh = w / r; else w = hh * r;
        const maxW = dirx > 0 ? 1 - d.ax : d.ax, maxH = diry > 0 ? 1 - d.ay : d.ay;
        const s = Math.min(1, maxW / Math.max(w, 1e-6), maxH / Math.max(hh, 1e-6));
        w *= s; hh *= s;
      }
      w = Math.max(w, 0.02); hh = Math.max(hh, 0.02);
      this.rect = { x: dirx > 0 ? d.ax : d.ax - w, y: diry > 0 ? d.ay : d.ay - hh, w, h: hh };
    }
    this.draw(); this.onChange(this.rect);
  }
  draw() {
    const c = this.cv, ctx = c.getContext('2d'), W = c.width, H = c.height, r = this.rect;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.src, 0, 0, W, H);
    const x = r.x * W, y = r.y * H, w = r.w * W, hh = r.h * H;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, 0, W, y); ctx.fillRect(0, y + hh, W, H - y - hh);
    ctx.fillRect(0, y, x, hh); ctx.fillRect(x + w, y, W - x - w, hh);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, hh);
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + w / 3, y); ctx.lineTo(x + w / 3, y + hh); ctx.moveTo(x + 2 * w / 3, y); ctx.lineTo(x + 2 * w / 3, y + hh);
    ctx.moveTo(x, y + hh / 3); ctx.lineTo(x + w, y + hh / 3); ctx.moveTo(x, y + 2 * hh / 3); ctx.lineTo(x + w, y + 2 * hh / 3);
    ctx.stroke();
    ctx.fillStyle = '#2f5bea'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    for (const [cx, cy] of [[x, y], [x + w, y], [x, y + hh], [x + w, y + hh]]) {
      ctx.beginPath(); ctx.rect(cx - 6, cy - 6, 12, 12); ctx.fill(); ctx.stroke();
    }
  }
}

/* 고정된 출력 크기(프레임) 안에서 사진을 끌어 이동 / 휠·슬라이더로 확대 */
export class PlaceEditor {
  constructor(canvas, { src, iw, ih, outW, outH, base, bg = '#ffffff', adj, maxW = 300, onChange = () => {} }) {
    this.cv = canvas; this.src = src; this.iw = iw; this.ih = ih; this.outW = outW; this.outH = outH;
    this.base = base; this.bg = bg; this.adj = adj; this.onChange = onChange;
    const k = Math.min(1, maxW / Math.max(outW, outH));
    canvas.width = Math.max(20, Math.round(outW * k)); canvas.height = Math.max(20, Math.round(outH * k));
    canvas.style.cursor = 'grab';
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, ox: this.adj.ox, oy: this.adj.oy };
      canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const b = canvas.getBoundingClientRect();
      this.adj.ox = drag.ox + (e.clientX - drag.x) / b.width;
      this.adj.oy = drag.oy + (e.clientY - drag.y) / b.height;
      this.draw(); this.onChange(this.adj);
    });
    const up = () => { drag = null; canvas.style.cursor = 'grab'; };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.adj.s = clamp(this.adj.s * (e.deltaY < 0 ? 1.06 : 1 / 1.06), 0.2, 8);
      this.draw(); this.onChange(this.adj);
    }, { passive: false });
    this.draw();
  }
  draw() { renderPlaced(this.cv, this.src, this.iw, this.ih, this.outW, this.outH, this.base, this.adj, this.bg); }
}

// base: 출력 비율 좌표(0~1) 기준 기본 배치 {x,y,w,h}, adj: {s, ox, oy}
export function placedRect(base, adj, outW, outH) {
  const cx = (base.x + base.w / 2 + adj.ox) * outW, cy = (base.y + base.h / 2 + adj.oy) * outH;
  const w = base.w * outW * adj.s, hh = base.h * outH * adj.s;
  return { x: cx - w / 2, y: cy - hh / 2, w, h: hh };
}
export function renderPlaced(canvas, src, iw, ih, outW, outH, base, adj, bg) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); }
  const r = placedRect(base, adj, W, H);
  drawRectClipped(ctx, src, iw, ih, r.x, r.y, r.w, r.h, W, H);
}
export { makeCanvas };
