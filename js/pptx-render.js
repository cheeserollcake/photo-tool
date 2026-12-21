// pptx-render.js — PPTX 슬라이드를 캔버스에 그리는 간이 렌더러
// (배경, 도형, 그림, 글자, 표, 슬라이드 레이아웃/마스터 상속을 지원. 차트·SmartArt 등은 회색 상자로 표시)
import { makeCanvas, freeBitmap } from './core.js';

const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const ch = (el, n) => (el ? [...el.children].find((c) => c.localName === n) || null : null);
const chs = (el, n) => (el ? [...el.children].filter((c) => c.localName === n) : []);
const num = (v, d = 0) => (v == null || v === '' || Number.isNaN(+v) ? d : +v);
const COLOR_TAGS = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr'];
const FONT_FALLBACK = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR","Segoe UI",Arial,sans-serif';

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
  }
  return [h, s, l];
}
function hslToRgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

export function createPptxRenderer(zip, slidePaths, cx, cy) {
  const xmlCache = new Map(), relCache = new Map();
  const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const dirname = (p) => p.slice(0, p.lastIndexOf('/') + 1);
  const resolve = (base, t) => {
    if (t.startsWith('/')) return t.slice(1);
    const out = [];
    for (const s of (dirname(base) + t).split('/')) { if (s === '..') out.pop(); else if (s !== '.') out.push(s); }
    return out.join('/');
  };
  async function xml(path) {
    if (!xmlCache.has(path)) { const f = zip.file(path); xmlCache.set(path, f ? parse(await f.async('string')) : null); }
    return xmlCache.get(path);
  }
  async function rels(path) {
    if (relCache.has(path)) return relCache.get(path);
    const d = await xml(dirname(path) + '_rels/' + path.split('/').pop() + '.rels');
    const m = new Map();
    if (d) for (const r of d.getElementsByTagName('Relationship')) m.set(r.getAttribute('Id'), { type: r.getAttribute('Type'), target: resolve(path, r.getAttribute('Target')) });
    relCache.set(path, m);
    return m;
  }
  const relOfType = (m, suffix) => [...m.values()].find((r) => r.type.endsWith(suffix));

  // 슬라이드 → 레이아웃 → 마스터 → 테마
  const envCache = new Map();
  async function partOf(path) { const d = await xml(path); return { path, doc: d, rels: await rels(path), root: d.documentElement }; }
  async function envFor(i) {
    if (envCache.has(i)) return envCache.get(i);
    const slide = await partOf(slidePaths[i]);
    const lr = relOfType(slide.rels, '/slideLayout');
    const layout = lr ? await partOf(lr.target) : null;
    const mr = layout ? relOfType(layout.rels, '/slideMaster') : null;
    const master = mr ? await partOf(mr.target) : null;
    const tr = master ? relOfType(master.rels, '/theme') : null;
    const theme = tr ? await xml(tr.target) : null;
    const colors = {};
    if (theme) {
      const cs = theme.getElementsByTagNameNS('*', 'clrScheme')[0];
      for (const c of cs ? cs.children : []) {
        const k = c.firstElementChild;
        colors[c.localName] = k ? (k.localName === 'sysClr' ? k.getAttribute('lastClr') : k.getAttribute('val')) : '000000';
      }
    }
    const fonts = { major: '', minor: '' };
    if (theme) {
      for (const kind of ['major', 'minor']) {
        const f = theme.getElementsByTagNameNS('*', kind + 'Font')[0];
        const lat = ch(f, 'latin'), ea = ch(f, 'ea');
        fonts[kind] = [lat?.getAttribute('typeface'), ea?.getAttribute('typeface')].filter(Boolean).join('","');
      }
    }
    const cm = master ? ch(master.root, 'clrMap') : null;
    const clrMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
    if (cm) for (const a of cm.attributes) clrMap[a.name] = a.value;
    const env = { slide, layout, master, colors, clrMap, fonts };
    envCache.set(i, env);
    return env;
  }

  /* ----- 색 ----- */
  function colorOf(el, env, phClr) {
    const c = el && COLOR_TAGS.includes(el.localName) ? el : el && [...el.children].find((x) => COLOR_TAGS.includes(x.localName));
    if (!c) return null;
    let hex = '000000';
    const v = c.getAttribute('val');
    if (c.localName === 'srgbClr') hex = v;
    else if (c.localName === 'sysClr') hex = c.getAttribute('lastClr') || '000000';
    else if (c.localName === 'prstClr') hex = { white: 'FFFFFF', black: '000000', red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00', gray: '808080' }[v] || '000000';
    else if (c.localName === 'schemeClr') {
      if (v === 'phClr') hex = phClr || '000000';
      else hex = env.colors[env.clrMap[v] || v] || '000000';
    }
    let r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16), a = 1;
    for (const m of c.children) {
      const mv = num(m.getAttribute('val')) / 100000;
      if (m.localName === 'lumMod' || m.localName === 'lumOff') {
        let [hh, s, l] = rgbToHsl(r, g, b);
        if (m.localName === 'lumMod') l *= mv; else l += mv;
        [r, g, b] = hslToRgb(hh, s, Math.min(1, Math.max(0, l)));
      } else if (m.localName === 'tint') { r = r * mv + 255 * (1 - mv); g = g * mv + 255 * (1 - mv); b = b * mv + 255 * (1 - mv); }
      else if (m.localName === 'shade') { r *= mv; g *= mv; b *= mv; }
      else if (m.localName === 'alpha') a = mv;
    }
    return { css: `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`, hex: [r, g, b] };
  }
  function fillOf(spPr, style, env) {
    if (spPr) {
      if (ch(spPr, 'noFill')) return null;
      const sf = ch(spPr, 'solidFill'); if (sf) return { color: colorOf(sf, env) };
      const gf = ch(spPr, 'gradFill');
      if (gf) { const gs = ch(gf, 'gsLst'); const first = gs && gs.firstElementChild; if (first) return { color: colorOf(first, env) }; }
      const bf = ch(spPr, 'blipFill'); if (bf) return { blip: ch(bf, 'blip') };
    }
    const fr = ch(style, 'fillRef');
    if (fr && num(fr.getAttribute('idx')) > 0) return { color: colorOf(fr, env) };
    return null;
  }
  function lineOf(spPr, style, env) {
    const ln = ch(spPr, 'ln');
    if (ln) {
      if (ch(ln, 'noFill')) return null;
      const sf = ch(ln, 'solidFill');
      if (sf) return { color: colorOf(sf, env), w: num(ln.getAttribute('w'), 12700) };
    }
    const lr = ch(style, 'lnRef');
    if (lr && num(lr.getAttribute('idx')) > 0 && !(ln && ch(ln, 'noFill'))) return { color: colorOf(lr, env), w: num(ln?.getAttribute('w'), 12700) };
    return null;
  }

  /* ----- 위치 ----- */
  const xfrmOf = (spPrOrFrame) => {
    const x = spPrOrFrame && (ch(spPrOrFrame, 'xfrm'));
    if (!x) return null;
    const off = ch(x, 'off'), ext = ch(x, 'ext');
    if (!off || !ext) return null;
    return { x: num(off.getAttribute('x')), y: num(off.getAttribute('y')), w: num(ext.getAttribute('cx')), h: num(ext.getAttribute('cy')),
      rot: num(x.getAttribute('rot')) / 60000, fh: x.getAttribute('flipH') === '1', fv: x.getAttribute('flipV') === '1' };
  };
  const phOf = (sp) => { const nv = ch(sp, 'nvSpPr'); const pr = nv && ch(nv, 'nvPr'); return pr ? ch(pr, 'ph') : null; };
  const spTree = (part) => part && ch(ch(part.root, 'cSld'), 'spTree');
  function findPh(part, ph) {
    const tree = spTree(part); if (!tree || !ph) return null;
    const idx = ph.getAttribute('idx'), type = ph.getAttribute('type');
    const norm = (t) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || !t ? 'body' : t);
    let best = null;
    for (const sp of tree.children) {
      if (sp.localName !== 'sp') continue;
      const p = phOf(sp); if (!p) continue;
      if (idx && p.getAttribute('idx') === idx) return sp;
      if (!best && norm(p.getAttribute('type')) === norm(type) && (!idx || !p.getAttribute('idx') || type)) best = sp;
    }
    return best;
  }
  function inheritedXfrm(sp, env) {
    const ph = phOf(sp); if (!ph) return null;
    for (const part of [env.layout, env.master]) {
      const s = findPh(part, ph);
      const x = s && xfrmOf(ch(s, 'spPr'));
      if (x) return x;
    }
    return null;
  }

  /* ----- 글자 서식 상속 ----- */
  function lvlProps(sp, env, lvl, isPh) {
    const srcs = [];
    const own = ch(ch(sp, 'txBody'), 'lstStyle'); if (own) srcs.push(own);
    const ph = phOf(sp);
    if (ph) for (const part of [env.layout, env.master]) { const s = findPh(part, ph); const ls = s && ch(ch(s, 'txBody'), 'lstStyle'); if (ls) srcs.push(ls); }
    if (env.master) {
      const ts = ch(env.master.root, 'txStyles');
      const t = ph ? (['title', 'ctrTitle'].includes(ph.getAttribute('type')) ? 'titleStyle' : ['dt', 'ftr', 'sldNum'].includes(ph.getAttribute('type')) ? 'otherStyle' : 'bodyStyle') : 'otherStyle';
      const st = ch(ts, t); if (st) srcs.push(st);
    }
    const out = { marL: null, indent: null, algn: null, sz: null, b: null, i: null, color: null, buChar: null, buNone: false, latin: null };
    for (const src of srcs) {
      const p = ch(src, `lvl${lvl + 1}pPr`); if (!p) continue;
      if (out.marL == null && p.hasAttribute('marL')) out.marL = num(p.getAttribute('marL'));
      if (out.indent == null && p.hasAttribute('indent')) out.indent = num(p.getAttribute('indent'));
      if (out.algn == null && p.hasAttribute('algn')) out.algn = p.getAttribute('algn');
      if (out.buChar == null && !out.buNone) { const bc = ch(p, 'buChar'); if (bc) out.buChar = bc.getAttribute('char'); if (ch(p, 'buNone')) out.buNone = true; }
      const d = ch(p, 'defRPr');
      if (d) {
        if (out.sz == null && d.hasAttribute('sz')) out.sz = num(d.getAttribute('sz'));
        if (out.b == null && d.hasAttribute('b')) out.b = d.getAttribute('b') === '1';
        if (out.i == null && d.hasAttribute('i')) out.i = d.getAttribute('i') === '1';
        if (!out.color) { const sf = ch(d, 'solidFill'); if (sf) out.color = sf; }
        if (!out.latin) { const l = ch(d, 'latin'); if (l) out.latin = l.getAttribute('typeface'); }
      }
    }
    return out;
  }
  const fontFamily = (face, env) => {
    let f = face;
    if (f === '+mj-lt' || f === '+mj-ea') f = env.fonts.major; else if (f === '+mn-lt' || f === '+mn-ea') f = env.fonts.minor;
    return (f ? `"${f}",` : '') + FONT_FALLBACK;
  };

  /* ----- 글자 그리기 ----- */
  function drawText(ctx, tx, rect, sp, env, k, opts = {}) {
    // rect: 캔버스 px 좌표 {x,y,w,h}, k: EMU→px
    const bp = ch(tx, 'bodyPr');
    const ins = (n, d) => num(bp?.getAttribute(n), d) * k;
    const pad = { l: ins('lIns', 91440), t: ins('tIns', 45720), r: ins('rIns', 91440), b: ins('bIns', 45720) };
    const anchor = bp?.getAttribute('anchor') || 't';
    const fs = num(ch(bp, 'normAutofit')?.getAttribute('fontScale'), 100000) / 100000;
    const maxW = rect.w - pad.l - pad.r;
    const unit = k * 12700; // 1pt in px
    const ph = sp ? phOf(sp) : null;
    const lines = [];
    for (const p of chs(tx, 'p')) {
      const pPr = ch(p, 'pPr');
      const lvl = num(pPr?.getAttribute('lvl'), 0);
      const lp = sp ? lvlProps(sp, env, lvl, !!ph) : opts.defaults || { marL: null, indent: null, algn: null, sz: null, b: null, i: null, color: null, buChar: null, buNone: true };
      const algn = pPr?.getAttribute('algn') || lp.algn || 'l';
      const marL = (pPr?.hasAttribute('marL') ? num(pPr.getAttribute('marL')) : lp.marL ?? 0) * k;
      const indent = (pPr?.hasAttribute('indent') ? num(pPr.getAttribute('indent')) : lp.indent ?? 0) * k;
      let bullet = null;
      if (pPr && ch(pPr, 'buNone')) bullet = null; else if (ch(pPr, 'buChar')) bullet = ch(pPr, 'buChar').getAttribute('char'); else if (lp.buChar && !lp.buNone) bullet = lp.buChar;
      // 런 모으기
      const runs = [];
      for (const r of p.children) {
        if (!['r', 'fld', 'br'].includes(r.localName)) continue;
        if (r.localName === 'br') { runs.push({ br: true }); continue; }
        const rp = ch(r, 'rPr');
        const text = ch(r, 't')?.textContent ?? '';
        const sz = (rp?.hasAttribute('sz') ? num(rp.getAttribute('sz')) : lp.sz ?? (ph && ['title', 'ctrTitle'].includes(ph.getAttribute('type')) ? 4400 : 1800)) / 100 * fs;
        const b = rp?.hasAttribute('b') ? rp.getAttribute('b') === '1' : !!lp.b;
        const it = rp?.hasAttribute('i') ? rp.getAttribute('i') === '1' : !!lp.i;
        const col = colorOf(ch(rp, 'solidFill'), env) || colorOf(lp.color, env) || colorOf({ localName: 'schemeClr', getAttribute: () => 'tx1', children: [] }, env);
        const face = ch(rp, 'latin')?.getAttribute('typeface') || lp.latin || '+mn-lt';
        runs.push({ text, sz, b, it, col: col?.css || '#000', face: fontFamily(face, env) });
      }
      const endSz = ch(p, 'endParaRPr')?.getAttribute('sz');
      const lineMin = ((endSz ? num(endSz) : lp.sz ?? 1800) / 100) * fs;
      // 토큰화 + 줄바꿈
      const first = runs.find((r) => !r.br);
      const bulletRun = bullet && first ? { text: bullet + ' ', sz: first.sz, b: first.b, it: first.it, col: first.col, face: first.face } : null;
      const avail = (first) => maxW - Math.max(0, marL + (first ? indent : 0));
      let cur = { w: 0, items: [], h: 0 };
      const pLines = [];
      const push = () => { pLines.push(cur); cur = { w: 0, items: [], h: 0 }; };
      const startLine = () => { if (bulletRun && !pLines.length && !cur.items.length) { ctx.font = fnt(bulletRun, unit); const w = ctx.measureText(bulletRun.text).width; cur.items.push({ ...bulletRun, w }); cur.w += w; cur.h = Math.max(cur.h, bulletRun.sz * unit * 1.2); } };
      startLine();
      for (const r of runs) {
        if (r.br) { push(); continue; }
        ctx.font = fnt(r, unit);
        const toks = r.text.match(/\s+|[^\s]+/g) || [];
        for (let tok of toks) {
          let w = ctx.measureText(tok).width;
          const lim = avail(!pLines.length);
          if (cur.w + w > lim && cur.items.length && opts.wrap !== false && tok.trim()) { push(); }
          if (w > avail(!pLines.length) && opts.wrap !== false) { // 너무 긴 토큰은 글자 단위
            for (const c of tok) {
              const cw = ctx.measureText(c).width;
              if (cur.w + cw > avail(!pLines.length) && cur.items.length) push();
              cur.items.push({ ...r, text: c, w: cw }); cur.w += cw; cur.h = Math.max(cur.h, r.sz * unit * 1.2);
            }
            continue;
          }
          if (!cur.items.length && !tok.trim() && pLines.length) continue;
          cur.items.push({ ...r, text: tok, w }); cur.w += w; cur.h = Math.max(cur.h, r.sz * unit * 1.2);
        }
      }
      if (!cur.h) cur.h = lineMin * unit * 1.2;
      push();
      pLines.forEach((l, idx) => lines.push({ ...l, algn, off: marL + (idx === 0 ? indent : 0), bulletLine: idx === 0 && !!bulletRun }));
    }
    const total = lines.reduce((a, l) => a + l.h, 0);
    let y = rect.y + pad.t + (anchor === 'ctr' ? (rect.h - pad.t - pad.b - total) / 2 : anchor === 'b' ? rect.h - pad.t - pad.b - total : 0);
    ctx.textBaseline = 'alphabetic';
    for (const l of lines) {
      let x = rect.x + pad.l + l.off;
      const room = maxW - l.off;
      if (l.algn === 'ctr') x += (room - l.w) / 2; else if (l.algn === 'r') x += room - l.w;
      const base = y + l.h * 0.82;
      for (const it of l.items) { ctx.font = fnt(it, unit); ctx.fillStyle = it.col; ctx.fillText(it.text, x, base); x += it.w; }
      y += l.h;
    }
  }
  const fnt = (r, unit) => `${r.it ? 'italic ' : ''}${r.b ? '700' : '400'} ${Math.max(1, r.sz * unit)}px ${r.face}`;

  /* ----- 도형 ----- */
  async function blipBitmap(part, blip, session) {
    const rid = blip && blip.getAttributeNS(NS_R, 'embed');
    const rel = rid && part.rels.get(rid);
    if (!rel) return null;
    if (session.bmp.has(rel.target)) return session.bmp.get(rel.target);
    let bmp = null;
    try {
      const f = zip.file(rel.target);
      if (f) bmp = await createImageBitmap(new Blob([await f.async('uint8array')]));
    } catch { /* emf/wmf 등은 표시 불가 */ }
    session.bmp.set(rel.target, bmp);
    return bmp;
  }
  function pathGeom(ctx, prst, x, y, w, h, spPr) {
    ctx.beginPath();
    if (prst === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
    else if (prst === 'roundRect') {
      const adj = num(ch(ch(spPr, 'prstGeom'), 'avLst')?.firstElementChild?.getAttribute('fmla')?.replace('val ', ''), 16667);
      const r = Math.min(w, h) * adj / 100000;
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    } else if (prst === 'triangle') { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); }
    else if (prst === 'diamond') { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w / 2, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath(); }
    else ctx.rect(x, y, w, h);
  }
  function withXform(ctx, X, k, fn) {
    ctx.save();
    const cxp = (X.x + X.w / 2) * k, cyp = (X.y + X.h / 2) * k;
    ctx.translate(cxp, cyp);
    if (X.rot) ctx.rotate((X.rot * Math.PI) / 180);
    ctx.scale(X.fh ? -1 : 1, X.fv ? -1 : 1);
    fn(-(X.w * k) / 2, -(X.h * k) / 2, X.w * k, X.h * k);
    ctx.restore();
  }
  async function drawTree(ctx, part, tree, M, env, k, session, skipPh) {
    for (const el of tree.children) {
      let node = el;
      if (el.localName === 'AlternateContent') node = ch(el, 'Choice')?.firstElementChild || ch(el, 'Fallback')?.firstElementChild;
      if (!node) continue;
      const ln = node.localName;
      const map = (X) => ({ ...X, x: M.ox + (X.x - M.cox) * M.sx, y: M.oy + (X.y - M.coy) * M.sy, w: X.w * M.sx, h: X.h * M.sy });
      try {
        if (ln === 'grpSp') {
          const gp = ch(node, 'grpSpPr'), x = ch(gp, 'xfrm');
          if (!x) continue;
          const off = ch(x, 'off'), ext = ch(x, 'ext'), co = ch(x, 'chOff'), ce = ch(x, 'chExt');
          const G = map({ x: num(off.getAttribute('x')), y: num(off.getAttribute('y')), w: num(ext.getAttribute('cx')), h: num(ext.getAttribute('cy')) });
          const cw = num(ce.getAttribute('cx'), 1) || 1, chh = num(ce.getAttribute('cy'), 1) || 1;
          await drawTree(ctx, part, node, { ox: G.x, oy: G.y, cox: num(co.getAttribute('x')), coy: num(co.getAttribute('y')), sx: G.w / cw, sy: G.h / chh }, env, k, session, skipPh);
        } else if (ln === 'sp' || ln === 'cxnSp') {
          if (skipPh && phOf(node)) continue;
          const spPr = ch(node, 'spPr'), style = ch(node, 'style');
          let X = xfrmOf(spPr) || (ln === 'sp' ? inheritedXfrm(node, env) : null);
          if (!X) continue;
          X = map(X);
          const prst = ch(spPr, 'prstGeom')?.getAttribute('prst') || 'rect';
          const fill = ln === 'sp' && !['line', 'straightConnector1'].includes(prst) ? fillOf(spPr, style, env) : null;
          const line = lineOf(spPr, style, env);
          const tx = ch(node, 'txBody');
          let bmp = null;
          if (fill && fill.blip) bmp = await blipBitmap(part, fill.blip, session);
          withXform(ctx, X, k, (x, y, w, h) => {
            if (['line', 'straightConnector1', 'bentConnector3'].includes(prst) || ln === 'cxnSp') {
              if (line) { ctx.strokeStyle = line.color?.css || '#000'; ctx.lineWidth = Math.max(1, line.w * k); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); ctx.stroke(); }
              return;
            }
            if (fill || line) pathGeom(ctx, prst, x, y, w, h, spPr);
            if (fill) {
              if (bmp) { ctx.save(); ctx.clip(); ctx.drawImage(bmp, x, y, w, h); ctx.restore(); }
              else if (fill.color) { ctx.fillStyle = fill.color.css; ctx.fill(); }
            }
            if (line) { pathGeom(ctx, prst, x, y, w, h, spPr); ctx.strokeStyle = line.color?.css || '#000'; ctx.lineWidth = Math.max(1, line.w * k); ctx.stroke(); }
          });
          if (tx && chs(tx, 'p').some((p) => p.children.length > 1 || ch(p, 'r'))) {
            ctx.save();
            const cxp = (X.x + X.w / 2) * k, cyp = (X.y + X.h / 2) * k;
            ctx.translate(cxp, cyp); if (X.rot) ctx.rotate((X.rot * Math.PI) / 180);
            drawText(ctx, tx, { x: -(X.w * k) / 2, y: -(X.h * k) / 2, w: X.w * k, h: X.h * k }, node, env, k);
            ctx.restore();
          }
        } else if (ln === 'pic') {
          let X = xfrmOf(ch(node, 'spPr')); if (!X) continue;
          X = map(X);
          const bf = ch(node, 'blipFill');
          const bmp = await blipBitmap(part, ch(bf, 'blip'), session);
          withXform(ctx, X, k, (x, y, w, h) => {
            if (!bmp) { ctx.fillStyle = 'rgba(150,160,180,.3)'; ctx.fillRect(x, y, w, h); return; }
            const sr = ch(bf, 'srcRect');
            const l = num(sr?.getAttribute('l')) / 100000, t = num(sr?.getAttribute('t')) / 100000, r = num(sr?.getAttribute('r')) / 100000, b = num(sr?.getAttribute('b')) / 100000;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bmp, l * bmp.width, t * bmp.height, bmp.width * (1 - l - r), bmp.height * (1 - t - b), x, y, w, h);
          });
        } else if (ln === 'graphicFrame') {
          let X = xfrmOf(node); if (!X) { const f = ch(node, 'xfrm'); X = f ? xfrmOf(node) : null; }
          if (!X) continue;
          X = map(X);
          const tbl = node.getElementsByTagNameNS('*', 'tbl')[0];
          if (tbl) drawTable(ctx, tbl, X, env, k);
          else withXform(ctx, X, k, (x, y, w, h) => { ctx.fillStyle = 'rgba(150,160,180,.18)'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = 'rgba(120,130,150,.6)'; ctx.strokeRect(x, y, w, h); });
        }
      } catch (e) { console.warn('PPTX 요소 그리기 실패', ln, e); }
    }
  }
  function drawTable(ctx, tbl, X, env, k) {
    const cols = chs(ch(tbl, 'tblGrid'), 'gridCol').map((c) => num(c.getAttribute('w')));
    let y = X.y;
    for (const tr of chs(tbl, 'tr')) {
      const rh = num(tr.getAttribute('h'));
      let x = X.x;
      chs(tr, 'tc').forEach((tc, i) => {
        const w = cols[i] || 0;
        const rect = { x: x * k, y: y * k, w: w * k, h: rh * k };
        const tcPr = ch(tc, 'tcPr');
        const sf = ch(tcPr, 'solidFill');
        if (sf) { ctx.fillStyle = colorOf(sf, env)?.css; ctx.fillRect(rect.x, rect.y, rect.w, rect.h); }
        ctx.strokeStyle = 'rgba(100,100,100,.6)'; ctx.lineWidth = 1; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        const tx = ch(tc, 'txBody');
        if (tx) drawText(ctx, tx, rect, null, env, k, { defaults: { marL: 0, indent: 0, algn: 'l', sz: 1800, buNone: true } });
        x += w;
      });
      y += rh;
    }
  }

  async function drawBackground(ctx, env, W, H, session) {
    for (const part of [env.slide, env.layout, env.master]) {
      const bg = part && ch(ch(part.root, 'cSld'), 'bg');
      if (!bg) continue;
      const pr = ch(bg, 'bgPr');
      let f = null;
      if (pr) f = fillOf(pr, null, env);
      else { const ref = ch(bg, 'bgRef'); if (ref) f = { color: colorOf(ref, env) }; }
      if (f?.color) { ctx.fillStyle = f.color.css; ctx.fillRect(0, 0, W, H); return; }
      if (f?.blip) { const b = await blipBitmap(part, f.blip, session); if (b) { ctx.drawImage(b, 0, 0, W, H); return; } }
    }
  }

  return {
    async render(i, widthPx) {
      const env = await envFor(i);
      const k = widthPx / cx;
      const c = makeCanvas(widthPx, cy * k);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      const session = { bmp: new Map() };
      await drawBackground(ctx, env, c.width, c.height, session);
      const id = { ox: 0, oy: 0, cox: 0, coy: 0, sx: 1, sy: 1 };
      const slideHides = env.slide.root.getAttribute('showMasterSp') === '0';
      const layoutHides = env.layout?.root.getAttribute('showMasterSp') === '0';
      if (env.master && !slideHides && !layoutHides) await drawTree(ctx, env.master, spTree(env.master), id, env, k, session, true);
      if (env.layout && !slideHides) await drawTree(ctx, env.layout, spTree(env.layout), id, env, k, session, true);
      await drawTree(ctx, env.slide, spTree(env.slide), id, env, k, session, false);
      session.bmp.forEach((b) => freeBitmap(b));
      return c;
    },
  };
}
