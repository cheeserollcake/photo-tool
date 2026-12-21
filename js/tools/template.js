// 6. 템플릿 생성 (PDF/PPTX 템플릿에 사진 삽입 → PDF/PPTX 내보내기)
import { h, uid, clamp, makeCanvas, freeCanvas, baseName, fmtBytes, triggerDownload } from '../core.js';
import { PhotoList, busy, numInput, numVal, select, radioGroup, toast } from '../ui.js';
import { loadTemplate, placement, exportPdf, exportPptx, TEXT_FONTS, drawTextBox } from '../tpl-io.js';
import { parseTable } from '../tabular.js';

const BIG_W = 900, SMALL_W = 200;

export default async function create(root, app) {
  let tpl = null, token = 0;
  let slots = [], selId = null, curPage = 0;
  const extra = new Set(); // 추가로 선택된 칸(여러 칸 선택)
  let overrides = new Map(), outPages = [], outSel = 0, exported = null;
  const textOv = new Map(); // 결과 미리보기에서 직접 고친 텍스트
  let data = { headers: [], rows: [], raw: [] };
  const bigCache = new Map();   // pageIdx -> canvas (LRU)
  const smallCache = new Map(); // pageIdx -> canvas

  /* ---------- 1. 템플릿 불러오기 ---------- */
  const tplInput = h('input', { type: 'file', accept: '.pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation', hidden: true });
  const tplInfo = h('div', { class: 'note' }, '아직 템플릿이 없습니다.');
  const tplDrop = h('div', { class: 'drop', tabindex: 0, role: 'button' }, h('b', {}, '템플릿 파일(PDF 또는 PPTX)을 끌어놓거나 눌러서 선택'));
  tplDrop.addEventListener('click', () => tplInput.click());
  ['dragenter', 'dragover'].forEach((ev) => tplDrop.addEventListener(ev, (e) => { e.preventDefault(); tplDrop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => tplDrop.addEventListener(ev, (e) => { e.preventDefault(); tplDrop.classList.remove('over'); }));
  tplDrop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) openTemplate(f); });
  tplInput.addEventListener('change', () => { const f = tplInput.files[0]; tplInput.value = ''; if (f) openTemplate(f); });
  root.append(h('div', { class: 'card' }, h('h2', {}, '1. 템플릿 불러오기'),
    h('p', { class: 'desc' }, '사진을 넣을 서식(PDF 또는 PPTX)을 올린 뒤, 아래에서 사진이 들어갈 칸(슬롯)을 드래그로 그립니다.'), tplDrop, tplInput, tplInfo));

  /* ---------- 2. 칸(슬롯) 배치 ---------- */
  const lcv = h('canvas', { tabindex: 0 });
  lcv.style.cursor = 'crosshair'; lcv.style.maxHeight = '75vh'; lcv.style.width = 'auto';
  const pageBar = h('div', { class: 'tilebar' });
  const defKind = radioGroup('tp-defkind', [['photo', '사진 칸'], ['text', '텍스트 상자']], 'photo');
  const defMode = radioGroup('tp-defmode', [['seq', '순서대로(사진 1, 2, 3…)'], ['fixed', '같은 사진 반복(고정)']], 'seq');
  const gCols = numInput(1, { min: 1, max: 12, width: '60px' }), gRows = numInput(1, { min: 1, max: 12, width: '60px' });
  const defFit = select([['cover', '칸을 꽉 채움(넘치는 부분 잘림)'], ['contain', '칸 안에 전체가 보이게'], ['stretch', '칸에 맞춰 늘리기']], 'cover');
  const multiMode = h('input', { type: 'checkbox' });
  const slotPanel = h('div', { class: 'row' });
  const layoutCard = h('div', { class: 'card', hidden: true },
    h('h2', {}, '2. 사진이 들어갈 칸 지정'),
    h('p', { class: 'desc' }, '빈 곳을 드래그하면 사진 칸 또는 텍스트 상자가 생깁니다. 칸을 끌면 이동, 모서리를 끌면 크기 변경, 선택 후 Delete 키(또는 아래 버튼)로 삭제합니다.'),
    h('div', { class: 'row' }, h('span', { class: 'note' }, '새로 그릴 것:'), defKind),
    h('div', { class: 'row' }, h('span', { class: 'note' }, '사진 칸 기본값:'), defMode, h('label', {}, '맞춤 ', defFit)),
    h('div', { class: 'row' }, h('label', {}, '한 번에 격자로 나누기 ', gCols, '열 ×', gRows, '행'), h('span', { class: 'note' }, '(드래그한 영역을 격자로 분할)')),
    h('div', { class: 'row' }, h('label', {}, multiMode, '여러 칸 선택 모드'), h('span', { class: 'note' }, '(Shift/Ctrl+클릭도 가능 · 여러 칸을 선택하면 정렬 버튼이 나옵니다)')),
    pageBar, h('div', { class: 'stage' }, lcv), slotPanel,
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', type: 'button', onclick: () => renumber() }, '번호 다시 매기기(위→아래, 왼쪽→오른쪽)'),
      h('button', { class: 'btn sm', type: 'button', onclick: () => copyToAllPages() }, '현재 페이지의 칸을 모든 페이지에 복사'),
      h('button', { class: 'btn sm danger', type: 'button', onclick: () => { slots = slots.filter((s) => s.page !== curPage); selId = null; extra.clear(); changed(); } }, '이 페이지 칸 모두 삭제')));
  root.append(layoutCard);

  /* ---------- 엑셀 데이터 ---------- */
  const dataInput = h('input', { type: 'file', accept: '.xlsx,.xlsm,.csv,.tsv,.txt', hidden: true });
  const hasHeader = h('input', { type: 'checkbox', checked: true });
  const dataInfo = h('span', { class: 'note' }, '불러온 데이터 없음');
  const dataTable = h('div', {});
  const dataCard = h('div', { class: 'card' },
    h('h2', {}, '3. 엑셀 데이터 불러오기 (텍스트 상자용, 선택)'),
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'button', onclick: () => dataInput.click() }, '엑셀(xlsx) / CSV 선택'), dataInput,
      h('label', {}, hasHeader, '첫 행은 제목'),
      h('button', { class: 'btn sm', type: 'button', onclick: () => { data = { headers: [], rows: [], raw: [] }; renderData(); changed(); } }, '데이터 지우기'), dataInfo),
    dataTable);
  root.append(dataCard);
  dataInput.addEventListener('change', async () => {
    const f = dataInput.files[0]; dataInput.value = '';
    if (!f) return;
    try { data.raw = await parseTable(f); renderData(); changed(); }
    catch (e) { console.error(e); toast('데이터를 읽을 수 없습니다: ' + (e.message || e), 6000); }
  });
  hasHeader.addEventListener('change', () => { renderData(); changed(); });
  function renderData() {
    const raw = data.raw || [];
    const cols = Math.max(0, ...raw.map((r) => r.length));
    const first = raw[0] || [];
    data.headers = Array.from({ length: cols }, (_, i) => (hasHeader.checked ? String(first[i] ?? '').trim() || `열${i + 1}` : `열${i + 1}`));
    data.rows = (hasHeader.checked ? raw.slice(1) : raw).map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
    dataInfo.textContent = raw.length ? `${data.rows.length}행 · ${cols}열` : '불러온 데이터 없음';
    dataTable.replaceChildren(raw.length ? h('table', { class: 'tbl' },
      h('tr', {}, data.headers.map((t) => h('th', {}, t))),
      data.rows.slice(0, 5).map((r) => h('tr', {}, r.map((v) => h('td', {}, v))))) : '');
    renderSlotPanel();
  }

  /* ---------- 3. 사진 ---------- */
  const sortRow = h('div', { class: 'row' }, h('span', { class: 'note' }, '순서:'),
    h('button', { class: 'btn sm', type: 'button', onclick: () => { list.photos.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); list.render(); overrides.clear(); changed(); } }, '이름순 정렬'),
    h('button', { class: 'btn sm', type: 'button', onclick: () => { list.photos.reverse(); list.render(); overrides.clear(); changed(); } }, '순서 뒤집기'));
  const list = new PhotoList(root, { title: '4. 넣을 사진 불러오기', extra: sortRow, sortable: true, onChange: () => { overrides.clear(); changed(); }, onReorder: () => changed() });

  /* ---------- 4. 결과 미리보기 / 내보내기 ---------- */
  const repeat = h('input', { type: 'checkbox', checked: true });
  repeat.addEventListener('change', () => { overrides.clear(); changed(); });
  const dpiSel = select([['100', '100 dpi (작은 용량)'], ['150', '150 dpi'], ['200', '200 dpi (권장)'], ['300', '300 dpi (인쇄용)']], '200');
  const qual = h('input', { type: 'range', min: 50, max: 100, value: 100 });
  const qualV = h('span', { class: 'note' }, '100');
  qual.addEventListener('input', () => (qualV.textContent = qual.value));
  const tiles = h('div', { class: 'tilebar' });
  const pcv = h('canvas', {});
  pcv.style.cursor = 'pointer'; pcv.style.maxHeight = '75vh'; pcv.style.width = 'auto';
  const sumEl = h('div', { class: 'note' });
  const expNote = h('div', { class: 'note warn' });
  const expCard = h('div', { class: 'row' });
  const autoClear = h('input', { type: 'checkbox', checked: true });
  const outCard = h('div', { class: 'card', hidden: true },
    h('h2', {}, '5. 결과 미리보기 · 수정'),
    h('div', { class: 'row' }, h('label', {}, repeat, '사진이 남으면 템플릿 페이지를 반복해서 추가')),
    sumEl, tiles,
    h('p', { class: 'note' }, '아래 큰 화면에서 칸을 누르면 그 칸의 사진을 다른 사진으로 바꾸거나 비울 수 있습니다. (칸의 위치·크기는 2단계에서 수정)'),
    h('div', { class: 'stage' }, pcv),
    h('h3', { style: { marginTop: '14px' } }, '내보내기'),
    h('div', { class: 'row' }, h('label', {}, '삽입 사진 해상도 ', dpiSel), h('label', {}, 'JPEG 화질 ', qual, qualV),
      h('span', { class: 'note' }, '사진은 칸 크기에 맞춰 축소되어 용량이 줄어듭니다')),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => doExport('pdf') }, '📄 PDF로 내보내기'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => doExport('pptx') }, '📊 PPTX로 내보내기')),
    expNote, expCard,
    h('label', { class: 'row note' }, autoClear, '저장 후 이 도구의 템플릿·사진·결과를 자동으로 삭제'));
  root.append(outCard);

  /* ---------- 페이지 이미지 캐시 ---------- */
  async function getBig(i) {
    if (bigCache.has(i)) { const c = bigCache.get(i); bigCache.delete(i); bigCache.set(i, c); return c; }
    const my = token;
    const c = await tpl.render(i, BIG_W);
    if (my !== token) { freeCanvas(c); throw new Error('cancelled'); }
    bigCache.set(i, c);
    while (bigCache.size > 6) { const k = bigCache.keys().next().value; freeCanvas(bigCache.get(k)); bigCache.delete(k); }
    return c;
  }
  async function getSmall(i) {
    if (smallCache.has(i)) return smallCache.get(i);
    const big = await getBig(i);
    const c = makeCanvas(SMALL_W, SMALL_W * (big.height / big.width));
    c.getContext('2d').drawImage(big, 0, 0, c.width, c.height);
    smallCache.set(i, c);
    return c;
  }

  /* ---------- 사진/칸 계산 ---------- */
  const isText = (s) => s.kind === 'text';
  const byOrder = (a, b) => a.page - b.page || slots.indexOf(a) - slots.indexOf(b);
  const seqSlots = () => slots.filter((s) => !isText(s) && s.mode === 'seq').sort(byOrder);
  const excelSlots = () => slots.filter((s) => isText(s) && s.tmode === 'excel').sort(byOrder);
  // 같은 열(들)을 쓰는 텍스트 상자끼리만 하나의 순서를 공유 → 열마다 독립적으로 데이터가 넘어감
  const excelGroup = (s) => [...new Set([...(s.text || '').matchAll(/\{([^}]+)\}/g)].map((m) => m[1].trim()))].sort().join('|');
  const groupSlots = (slot) => { const g = excelGroup(slot); return excelSlots().filter((q) => excelGroup(q) === g); };
  function textFor(slot, cycle) {
    const key = `${cycle}:${slot.page}:${slot.id}`;
    if (textOv.has(key)) return textOv.get(key);
    if (slot.tmode !== 'excel') return slot.text || '';
    const ex = groupSlots(slot);
    const row = data.rows[cycle * ex.length + ex.indexOf(slot)];
    if (!row) return '';
    return (slot.text || '').replace(/\{([^}]+)\}/g, (m, name) => { const i = data.headers.indexOf(name.trim()); return i >= 0 ? row[i] : m; });
  }
  const photoById = (id) => list.photos.find((p) => p.id === id) || null;
  function photoFor(slot, cycle) {
    const key = `${cycle}:${slot.page}:${slot.id}`;
    if (overrides.has(key)) { const v = overrides.get(key); return v ? photoById(v) : null; }
    if (slot.mode === 'fixed') return slot.photoId ? photoById(slot.photoId) : null;
    const seq = seqSlots();
    return list.photos[cycle * seq.length + seq.indexOf(slot)] || null;
  }
  function buildOutPages() {
    outPages = [];
    if (!tpl) return;
    const seq = seqSlots(), ex = excelSlots(), k = seq.length;
    let cycles = 1;
    if (repeat.checked) {
      if (k > 0) cycles = Math.max(cycles, Math.ceil(list.photos.length / k));
      for (const g of new Set(ex.map(excelGroup))) cycles = Math.max(cycles, Math.ceil(data.rows.length / ex.filter((q) => excelGroup(q) === g).length));
    }
    for (let c = 0; c < cycles; c++) for (let i = 0; i < tpl.pages.length; i++) {
      const ps = [...seq, ...ex].filter((s) => s.page === i);
      if (c > 0 && !ps.length) continue;
      if (c > 0 && ps.every((s) => (isText(s) ? !textFor(s, c) : !photoFor(s, c)))) continue;
      outPages.push({ page: i, cycle: c });
    }
    if (outSel >= outPages.length) outSel = Math.max(0, outPages.length - 1);
  }
  const textsOf = (op) => slots.filter((s) => s.page === op.page && isText(s)).map((slot) => ({ slot, text: textFor(slot, op.cycle) })).filter((x) => x.text);
  const itemsOf = (op) => slots.filter((s) => s.page === op.page && !isText(s)).map((slot) => ({ slot, photo: photoFor(slot, op.cycle) })).filter((x) => x.photo);

  /* ---------- 그리기 ---------- */
  function composite(cv, bg, pageIdx, cycle, { guides = false, width } = {}) {
    const pg = tpl.pages[pageIdx];
    const W = width || bg.width, H = Math.round(W * (bg.height / bg.width));
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.drawImage(bg, 0, 0, W, H);
    const seq = seqSlots();
    for (const s of slots) {
      if (s.page !== pageIdx) continue;
      const ph = isText(s) ? null : photoFor(s, cycle);
      const txt = isText(s) ? textFor(s, cycle) : '';
      const x = s.x * W, y = s.y * H, w = s.w * W, hh = s.h * H;
      if (ph) {
        const pl = placement(s, ph, pg.wPt, pg.hPt);
        const pv = ph.preview;
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, w, hh); ctx.clip();
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(pv, (pl.src.sx / ph.w) * pv.width, (pl.src.sy / ph.h) * pv.height, (pl.src.sw / ph.w) * pv.width, (pl.src.sh / ph.h) * pv.height,
          pl.dest.x * W, pl.dest.y * H, pl.dest.w * W, pl.dest.h * H);
        ctx.restore();
      }
      if (txt) drawTextBox(ctx, s, txt, x, y, w, hh, W / pg.wPt);
      if (guides) {
        const sel = isSelected(s);
        const filled = ph || txt;
        ctx.fillStyle = filled ? 'rgba(47,91,234,.06)' : 'rgba(47,91,234,.18)';
        if (!filled) ctx.fillRect(x, y, w, hh);
        ctx.strokeStyle = sel ? '#f59e0b' : '#2f5bea'; ctx.lineWidth = sel ? 3 : 1.5; ctx.strokeRect(x, y, w, hh);
        const label = isText(s) ? (s.tmode === 'excel' ? `T${groupSlots(s).indexOf(s) + 1}` : 'T') : s.mode === 'seq' ? `#${seq.indexOf(s) + 1}` : '고정';
        const fs = Math.max(12, W / 55);
        ctx.font = `700 ${fs}px sans-serif`;
        const tw = ctx.measureText(label).width + 8;
        ctx.fillStyle = sel ? '#f59e0b' : '#2f5bea'; ctx.fillRect(x, y, tw, fs + 6);
        ctx.fillStyle = '#fff'; ctx.textBaseline = 'top'; ctx.fillText(label, x + 4, y + 3);
        if (sel && !extra.size) {
          ctx.fillStyle = '#f59e0b'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
          for (const [cx, cy] of [[x, y], [x + w, y], [x, y + hh], [x + w, y + hh]]) { ctx.beginPath(); ctx.rect(cx - 6, cy - 6, 12, 12); ctx.fill(); ctx.stroke(); }
        }
      }
    }
  }
  async function drawLayout() {
    if (!tpl) return;
    const bg = await getBig(curPage);
    composite(lcv, bg, curPage, 0, { guides: true });
  }
  async function drawPageBar() {
    const my = token;
    const tilesEls = [];
    for (let i = 0; i < tpl.pages.length; i++) {
      const cv = h('canvas', {});
      const t = h('div', { class: 'tile' + (i === curPage ? ' on' : ''), onclick: async () => { curPage = i; selId = null; extra.clear(); await refreshLayout(); } }, cv, h('span', {}, `${i + 1}쪽`));
      tilesEls.push({ cv, i });
      pageBar.append(t);
    }
    for (const { cv, i } of tilesEls) {
      if (my !== token) return;
      try { const s = await getSmall(i); composite(cv, s, i, 0, { width: 90 }); } catch { /* 무시 */ }
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  async function refreshLayout() {
    [...pageBar.children].forEach((el, i) => el.classList.toggle('on', i === curPage));
    await drawLayout();
    renderSlotPanel();
  }

  /* ---------- 칸 편집 조작 ---------- */
  const sel = () => slots.find((s) => s.id === selId);
  const isSelected = (q) => q.id === selId || extra.has(q.id);
  const selectedSlots = () => slots.filter(isSelected);
  function toggleSel(q) {
    if (q.id === selId) { if (extra.size) { selId = [...extra][0]; extra.delete(selId); } else selId = null; }
    else if (extra.has(q.id)) extra.delete(q.id);
    else if (selId == null) selId = q.id;
    else extra.add(q.id);
  }
  function local(e) { const b = lcv.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height, bw: b.width, bh: b.height }; }
  let drag = null;
  lcv.addEventListener('pointerdown', (e) => {
    if (!tpl) return;
    const p = local(e);
    const s = sel();
    if (s && s.page === curPage && !extra.size) {
      const tol = 14 / p.bw, tolY = 14 / p.bh;
      for (const [k, cx, cy] of [['nw', s.x, s.y], ['ne', s.x + s.w, s.y], ['sw', s.x, s.y + s.h], ['se', s.x + s.w, s.y + s.h]]) {
        if (Math.abs(p.x - cx) < tol && Math.abs(p.y - cy) < tolY) {
          drag = { kind: 'resize', ax: k.includes('w') ? s.x + s.w : s.x, ay: k.includes('n') ? s.y + s.h : s.y, slot: s };
          lcv.setPointerCapture(e.pointerId); e.preventDefault(); return;
        }
      }
    }
    const hit = [...slots].reverse().find((q) => q.page === curPage && p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h);
    const multi = e.shiftKey || e.ctrlKey || e.metaKey || multiMode.checked;
    if (hit && multi) {
      toggleSel(hit); renderSlotPanel(); drawLayout(); e.preventDefault(); return;
    }
    if (hit) {
      if (!isSelected(hit)) { selId = hit.id; extra.clear(); }
      drag = { kind: 'move', px: p.x, py: p.y, items: selectedSlots().map((q) => ({ q, x: q.x, y: q.y })) };
      renderSlotPanel(); drawLayout();
    } else {
      selId = null; extra.clear();
      drag = { kind: 'new', ax: clamp(p.x, 0, 1), ay: clamp(p.y, 0, 1), slot: null };
      renderSlotPanel(); drawLayout();
    }
    lcv.setPointerCapture(e.pointerId); e.preventDefault();
  });
  lcv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = local(e);
    if (drag.kind === 'move') {
      let dx = p.x - drag.px, dy = p.y - drag.py;
      for (const it of drag.items) { dx = clamp(dx, -it.x, 1 - it.q.w - it.x); dy = clamp(dy, -it.y, 1 - it.q.h - it.y); }
      for (const it of drag.items) { it.q.x = it.x + dx; it.q.y = it.y + dy; }
    } else {
      if (drag.kind === 'new') {
        if (Math.abs(p.x - drag.ax) < 0.01 && Math.abs(p.y - drag.ay) < 0.01) return;
        const s = { id: uid(), page: curPage, x: drag.ax, y: drag.ay, w: 0.01, h: 0.01, kind: defKind.get(), mode: defMode.get(), fit: defFit.value, photoId: null,
          text: '텍스트', tmode: 'fixed', font: 'sans', size: 14, bold: false, italic: false, color: '#000000', align: 'left', valign: 'top', shrink: true };
        slots.push(s); selId = s.id; drag.slot = s; drag.kind = 'resize'; drag.isNew = true;
      }
      const s = drag.slot, fx = clamp(p.x, 0, 1), fy = clamp(p.y, 0, 1);
      s.x = Math.min(fx, drag.ax); s.y = Math.min(fy, drag.ay);
      s.w = Math.max(0.01, Math.abs(fx - drag.ax)); s.h = Math.max(0.01, Math.abs(fy - drag.ay));
    }
    drawLayout();
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.slot && d.slot.w < 0.02 && d.slot.h < 0.02) { slots = slots.filter((s) => s !== d.slot); selId = null; extra.clear(); }
    else if (d.slot && d.isNew) {
      const cols = Math.max(1, Math.round(numVal(gCols, 1))), rows = Math.max(1, Math.round(numVal(gRows, 1)));
      const s = d.slot;
      if (cols > 1 || rows > 1) {
        slots = slots.filter((q) => q !== s);
        const gap = 0.008, cw = (s.w - gap * (cols - 1)) / cols, ch = (s.h - gap * (rows - 1)) / rows;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) slots.push({ ...s, id: uid(), x: s.x + c * (cw + gap), y: s.y + r * (ch + gap), w: cw, h: ch, split: true });
        selId = null; extra.clear();
      }
    }
    changed();
  };
  lcv.addEventListener('pointerup', endDrag);
  lcv.addEventListener('pointercancel', endDrag);
  lcv.addEventListener('keydown', (e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && (selId || extra.size)) { e.preventDefault(); delSel(); } });
  function delSel() { slots = slots.filter((s) => !isSelected(s)); selId = null; extra.clear(); changed(); }

  function renderSlotPanel() {
    const s = sel();
    if (extra.size) {
      const g = selectedSlots(), prim = s;
      const al = (fn) => () => {
        const x0 = Math.min(...g.map((q) => q.x)), x1 = Math.max(...g.map((q) => q.x + q.w)), y0 = Math.min(...g.map((q) => q.y)), y1 = Math.max(...g.map((q) => q.y + q.h));
        g.forEach((q) => fn(q, x0, x1, y0, y1)); changed();
      };
      const b = (t, f) => h('button', { class: 'btn sm', type: 'button', onclick: al(f) }, t);
      slotPanel.replaceChildren(h('div', { style: { width: '100%' } },
        h('b', {}, `${g.length}개 칸 선택됨 — 맞춤`),
        h('div', { class: 'row' },
          b('⇤ 왼쪽 맞춤', (q, a) => (q.x = a)), b('↔ 가로 가운데', (q, a, c) => (q.x = (a + c) / 2 - q.w / 2)), b('⇥ 오른쪽 맞춤', (q, a, c) => (q.x = c - q.w)),
          b('⤒ 위쪽 맞춤', (q, a, c, d) => (q.y = d)), b('↕ 세로 가운데', (q, a, c, d, f) => (q.y = (d + f) / 2 - q.h / 2)), b('⤓ 아래쪽 맞춤', (q, a, c, d, f) => (q.y = f - q.h))),
        h('div', { class: 'row' },
          b('너비 같게(첫 선택 기준)', (q) => { q.w = Math.min(prim.w, 1 - q.x); }), b('높이 같게(첫 선택 기준)', (q) => { q.h = Math.min(prim.h, 1 - q.y); }),
          h('button', { class: 'btn sm', type: 'button', onclick: () => { extra.clear(); renderSlotPanel(); drawLayout(); } }, '선택 해제'),
          h('button', { class: 'btn sm danger', type: 'button', onclick: delSel }, '선택한 칸 삭제'))));
      return;
    }
    if (!s) { slotPanel.replaceChildren(h('span', { class: 'note' }, `이 페이지의 칸 ${slots.filter((q) => q.page === curPage).length}개 · 칸을 누르면 상세 설정이 나옵니다.`)); return; }
    const dup = h('button', { class: 'btn sm', type: 'button', onclick: () => { const c = { ...s, id: uid(), x: clamp(s.x + 0.03, 0, 1 - s.w), y: clamp(s.y + 0.03, 0, 1 - s.h) }; slots.push(c); selId = c.id; changed(); } }, '복제');
    const del = h('button', { class: 'btn sm danger', type: 'button', onclick: delSel }, '삭제');
    if (isText(s)) {
      const ta = h('textarea', { placeholder: '내용' }); ta.value = s.text || '';
      ta.addEventListener('input', () => { s.text = ta.value; changed(false); });
      const tmode = select([['fixed', '모든 쪽에 같은 내용'], ['excel', '엑셀 데이터(행 순서대로)']], s.tmode, () => { s.tmode = tmode.value; if (s.tmode === 'excel' && !/\{/.test(s.text) && data.headers[0]) s.text = `{${data.headers[0]}}`; changed(); });
      const colSel = select([['', '열 넣기 ▾'], ...data.headers.map((t) => [t, t])], '', () => { if (colSel.value) { s.text = (s.text || '') + `{${colSel.value}}`; changed(); } });
      colSel.hidden = s.tmode !== 'excel';
      const font = select(Object.entries(TEXT_FONTS).map(([k, v]) => [k, v.label]), s.font, () => { s.font = font.value; changed(false); });
      const size = numInput(s.size, { min: 4, max: 400, width: '70px', onInput: () => { s.size = numVal(size, 14); changed(false); } });
      const bold = h('input', { type: 'checkbox', checked: s.bold }); bold.addEventListener('change', () => { s.bold = bold.checked; changed(false); });
      const italic = h('input', { type: 'checkbox', checked: s.italic }); italic.addEventListener('change', () => { s.italic = italic.checked; changed(false); });
      const color = h('input', { type: 'color', value: s.color }); color.addEventListener('input', () => { s.color = color.value; changed(false); });
      const align = select([['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']], s.align, () => { s.align = align.value; changed(false); });
      const valign = select([['top', '위'], ['middle', '가운데'], ['bottom', '아래']], s.valign, () => { s.valign = valign.value; changed(false); });
      const shrink = h('input', { type: 'checkbox', checked: s.shrink }); shrink.addEventListener('change', () => { s.shrink = shrink.checked; changed(false); });
      slotPanel.replaceChildren(
        h('div', { style: { width: '100%' } }, h('b', {}, '선택한 텍스트 상자'), ta,
          h('div', { class: 'row' }, h('label', {}, '내용 ', tmode), colSel, h('span', { class: 'note' }, s.tmode === 'excel' ? '{열이름} 형태로 데이터가 들어갑니다' : '')),
          h('div', { class: 'row' }, h('label', {}, '글꼴 ', font), h('label', {}, '크기(pt) ', size), h('label', {}, bold, '굵게'), h('label', {}, italic, '기울임'), h('label', {}, '색 ', color)),
          h('div', { class: 'row' }, h('label', {}, '가로 정렬 ', align), h('label', {}, '세로 정렬 ', valign), h('label', {}, shrink, '넘치면 글자 자동 축소'), dup, del)));
      return;
    }
    const mode = select([['seq', '순서대로'], ['fixed', '같은 사진 반복(고정)']], s.mode, () => { s.mode = mode.value; changed(); });
    const fixedSel = select([['', '(사진 선택)'], ...list.photos.map((p) => [p.id, p.name])], s.photoId || '', () => { s.photoId = fixedSel.value || null; changed(); });
    fixedSel.hidden = s.mode !== 'fixed';
    const fit = select([['cover', '꽉 채움'], ['contain', '전체 보이게'], ['stretch', '늘리기']], s.fit, () => { s.fit = fit.value; changed(); });
    slotPanel.replaceChildren(h('b', {}, '선택한 칸: '), h('label', {}, '방식 ', mode), fixedSel, h('label', {}, '맞춤 ', fit), dup, del);
  }
  function renumber() {
    const grouped = [];
    const pages = [...new Set(slots.map((s) => s.page))].sort((a, b) => a - b);
    for (const pgi of pages) grouped.push(...slots.filter((s) => s.page === pgi).sort((a, b) => (Math.abs(a.y - b.y) > 0.02 ? a.y - b.y : a.x - b.x)));
    slots = grouped; changed();
  }
  function copyToAllPages() {
    const src = slots.filter((s) => s.page === curPage);
    if (!src.length) return toast('복사할 칸이 없습니다');
    slots = slots.filter((s) => s.page === curPage);
    for (let i = 0; i < tpl.pages.length; i++) if (i !== curPage) src.forEach((s) => slots.push({ ...s, id: uid(), page: i }));
    changed();
  }

  /* ---------- 갱신 ---------- */
  let timer;
  function changed(panel = true) {
    exported = null; expCard.replaceChildren();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!tpl) return;
      try { await drawLayout(); } catch { return; }
      if (panel) renderSlotPanel();
      await renderOutput();
    }, 30);
  }
  async function renderOutput() {
    buildOutPages();
    outCard.hidden = !tpl;
    if (!tpl) return;
    const my = token;
    const seq = seqSlots();
    sumEl.textContent = `결과 ${outPages.length}쪽 · 순서대로 칸 ${seq.length}개 · 사진 ${list.photos.length}장 · 텍스트 상자 ${slots.filter(isText).length}개` + (excelSlots().length ? ` · 엑셀 ${data.rows.length}행` : '') +
      (seq.length && list.photos.length > seq.length * Math.max(1, outPages.length ? outPages[outPages.length - 1].cycle + 1 : 1) ? ' (일부 사진은 들어갈 칸이 없습니다: 반복 옵션을 켜세요)' : '');
    expNote.textContent = tpl.kind === 'pptx'
      ? '※ PPTX 템플릿 → PPTX 내보내기는 원본 슬라이드를 그대로 유지합니다. PDF 내보내기는 화면에 그려진 슬라이드(간이 렌더링) 위에 사진을 얹으므로 글꼴·효과가 원본과 다를 수 있습니다.'
      : '※ PDF 템플릿 → PDF 내보내기는 원본 벡터/글자를 그대로 유지합니다. PPTX 내보내기는 각 PDF 쪽이 이미지 배경으로 들어가 글자 편집은 불가합니다.';
    tiles.replaceChildren();
    for (let n = 0; n < outPages.length; n++) {
      const op = outPages[n];
      const cv = h('canvas', {});
      tiles.append(h('div', { class: 'tile' + (n === outSel ? ' on' : ''), onclick: () => { outSel = n; renderOutput(); } }, cv, h('span', {}, `${n + 1}쪽`)));
      try { const s = await getSmall(op.page); if (my !== token) return; composite(cv, s, op.page, op.cycle, { width: 110 }); } catch { return; }
      if (n % 8 === 7) await new Promise((r) => setTimeout(r, 0));
    }
    if (outPages[outSel]) {
      const op = outPages[outSel];
      try { const big = await getBig(op.page); composite(pcv, big, op.page, op.cycle); } catch { /* 무시 */ }
    }
  }
  pcv.addEventListener('click', (e) => {
    const op = outPages[outSel]; if (!op) return;
    const b = pcv.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    const s = [...slots].reverse().find((q) => q.page === op.page && x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
    if (!s) return;
    openPopover(e.clientX, e.clientY, s, op);
  });
  let pop = null;
  function closePop() { pop?.remove(); pop = null; }
  function openPopover(cx, cy, s, op) {
    closePop();
    const key = `${op.cycle}:${op.page}:${s.id}`;
    if (isText(s)) {
      const ta = h('textarea', {}); ta.value = textFor(s, op.cycle);
      ta.addEventListener('input', () => { textOv.set(key, ta.value); renderOutput(); });
      pop = h('div', { class: 'pop' }, h('div', { class: 'note' }, '이 쪽의 텍스트 수정'), ta,
        h('button', { class: 'btn sm', type: 'button', onclick: () => { textOv.delete(key); closePop(); renderOutput(); } }, '기본값으로 되돌리기'));
    } else {
      const cur = overrides.has(key) ? overrides.get(key) ?? '' : 'default';
      const sl = select([['default', '(기본 배정)'], ['', '(이 칸 비우기)'], ...list.photos.map((p, i) => [p.id, `${i + 1}. ${p.name}`])], cur === 'default' ? 'default' : cur, () => {
        if (sl.value === 'default') overrides.delete(key); else overrides.set(key, sl.value);
        closePop(); renderOutput();
      });
      pop = h('div', { class: 'pop' }, h('div', { class: 'note' }, '이 칸에 넣을 사진'), sl);
    }
    pop.style.left = Math.min(cx, window.innerWidth - 250) + 'px'; pop.style.top = Math.min(cy, window.innerHeight - 160) + 'px';
    document.body.append(pop);
    setTimeout(() => document.addEventListener('pointerdown', function f(ev) { if (pop && !pop.contains(ev.target)) { closePop(); } document.removeEventListener('pointerdown', f); }), 0);
  }

  /* ---------- 템플릿 열기 ---------- */
  async function openTemplate(file) {
    const ctrl = busy('템플릿을 읽는 중…', { cancelable: false });
    try {
      clearTemplate();
      tpl = await loadTemplate(file);
      token++;
      curPage = 0; slots = []; selId = null; extra.clear(); overrides.clear(); outSel = 0;
      tplInfo.textContent = `${tpl.name} · ${tpl.kind.toUpperCase()} · ${tpl.pages.length}쪽` + (tpl.kind === 'pptx' ? ' (화면은 간이 렌더링이며, PPTX로 내보내면 원본 슬라이드에 사진·텍스트만 얹습니다)' : '');
      layoutCard.hidden = false;
      pageBar.replaceChildren();
      pageBar.hidden = tpl.pages.length < 2;
      await drawLayout();
      renderSlotPanel();
      if (tpl.pages.length > 1) drawPageBar();
      await renderOutput();
    } catch (e) {
      console.error(e); tpl = null;
      toast('템플릿을 열 수 없습니다: ' + (e.message || e), 6000);
    } finally { ctrl.end(); }
  }

  /* ---------- 내보내기 ---------- */
  async function doExport(kind) {
    if (!tpl) return toast('템플릿을 먼저 불러오세요');
    buildOutPages();
    if (!outPages.length) return toast('내보낼 페이지가 없습니다');
    const items = outPages.map((op) => ({ ...op, items: itemsOf(op), texts: textsOf(op) }));
    if (!items.some((o) => o.items.length || o.texts.length)) return toast('칸을 그리고 사진이나 텍스트를 넣어 주세요');
    const ctrl = busy(kind === 'pdf' ? 'PDF를 만드는 중…' : 'PPTX를 만드는 중…', { cancelable: false });
    try {
      const opts = { dpi: parseInt(dpiSel.value, 10), quality: parseInt(qual.value, 10) / 100 };
      const blob = kind === 'pdf' ? await exportPdf(tpl, items, opts, ctrl) : await exportPptx(tpl, items, opts, ctrl);
      const name = `${baseName(tpl.name)}_완성.${kind}`;
      exported = { blob, name };
      expCard.replaceChildren(
        h('b', {}, `✅ ${name}`), h('span', { class: 'note' }, `${fmtBytes(blob.size)} · ${items.length}쪽`),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { triggerDownload(blob, name); toast('저장을 시작했습니다' + (autoClear.checked ? ' — 작업 내용을 삭제합니다' : '')); if (autoClear.checked) setTimeout(() => app.clearTool('template', true), 600); } }, '⬇ 저장'));
    } catch (e) { console.error(e); toast('내보내기 실패: ' + (e.message || e), 6000); }
    finally { ctrl.end(); }
  }

  function clearTemplate() {
    token++;
    closePop();
    if (tpl) tpl.dispose && tpl.dispose();
    tpl = null; slots = []; selId = null; extra.clear(); overrides.clear(); textOv.clear(); outPages = []; exported = null;
    bigCache.forEach(freeCanvas); bigCache.clear(); smallCache.forEach(freeCanvas); smallCache.clear();
    layoutCard.hidden = true; outCard.hidden = true; pageBar.replaceChildren(); tiles.replaceChildren(); expCard.replaceChildren();
    lcv.width = lcv.height = 1; pcv.width = pcv.height = 1;
    tplInfo.textContent = '아직 템플릿이 없습니다.';
  }

  return {
    title: '템플릿 만들기', acceptsFiles: true,
    addFiles: (files) => list.addFiles(files),
    clear() { clearTemplate(); list.clear(); data = { headers: [], rows: [], raw: [] }; renderData(); },
  };
}
