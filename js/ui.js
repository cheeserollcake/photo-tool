// ui.js — 모든 도구가 함께 쓰는 화면 부품
import {
  h, ACCEPT, loadPhoto, disposePhoto, fmtBytes, disposeResults, triggerDownload, makeZip,
  canPickFolder, saveToFolder, canShareFiles, shareFiles, copyImage, uniqueName,
} from './core.js';

/* ---------- 알림 / 진행 표시 ---------- */
let toastTimer;
export function toast(msg, ms = 3200) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
export function busy(title, { cancelable = true } = {}) {
  const box = document.getElementById('busy');
  const bar = document.getElementById('busy-bar');
  const msg = document.getElementById('busy-msg');
  const cancel = document.getElementById('busy-cancel');
  document.getElementById('busy-title').textContent = title;
  bar.style.width = '0%'; msg.textContent = '';
  box.hidden = false; cancel.hidden = !cancelable;
  const ctrl = {
    cancelled: false,
    set(i, n, text) { bar.style.width = (n ? (i / n) * 100 : 0) + '%'; msg.textContent = n > 1 ? `${Math.min(i + 1, n)} / ${n}  ${text || ''}` : text || ''; },
    end() { box.hidden = true; cancel.onclick = null; },
  };
  cancel.onclick = () => { ctrl.cancelled = true; msg.textContent = '중단하는 중…'; };
  return ctrl;
}

/* ---------- 입력 도우미 ---------- */
export function numInput(value, { min, max, step = 1, width, onInput } = {}) {
  const i = h('input', { type: 'number', value, min, max, step, inputmode: 'decimal' });
  if (width) i.style.width = width;
  if (onInput) i.addEventListener('input', onInput);
  return i;
}
export const numVal = (inp, def = 0) => { const v = parseFloat(inp.value); return Number.isFinite(v) ? v : def; };
export function select(options, value, onChange) {
  const s = h('select', {}, options.map(([v, t]) => h('option', { value: v }, t)));
  s.value = value;
  if (onChange) s.addEventListener('change', onChange);
  return s;
}
export function radioGroup(name, options, value, onChange) {
  const wrap = h('div', { class: 'row' });
  const inputs = [];
  options.forEach(([v, text]) => {
    const r = h('input', { type: 'radio', name, value: v });
    r.checked = v === value;
    r.addEventListener('change', () => onChange && onChange(v));
    inputs.push(r);
    wrap.append(h('label', {}, r, text));
  });
  wrap.get = () => inputs.find((i) => i.checked)?.value;
  wrap.set = (v) => inputs.forEach((i) => (i.checked = i.value === v));
  return wrap;
}

/* ---------- 사진 불러오기 목록 ---------- */
export class PhotoList {
  constructor(root, { title = '1. 사진 불러오기', hint = '', multiple = true, accept = ACCEPT, onChange = () => {}, extra, sortable = false, onReorder } = {}) {
    this.photos = []; this.onChange = onChange; this.multiple = multiple; this.sortable = sortable; this.onReorder = onReorder || onChange;
    this.input = h('input', { type: 'file', multiple, accept, hidden: true });
    this.drop = h('div', { class: 'drop', tabindex: 0, role: 'button' },
      h('div', {}, h('b', {}, '사진을 끌어놓거나 눌러서 선택'), ' (여러 장 가능)'),
      hint === false ? null : h('div', { class: 'note' }, hint || 'JPG · PNG · WebP · HEIC · RAW(미리보기 추출) 지원  /  붙여넣기(Ctrl+V)도 가능'));
    this.thumbs = h('div', { class: 'thumbs' });
    this.errs = h('div', { class: 'errs' });
    this.count = h('span', { class: 'note' });
    this.clearBtn = h('button', { class: 'btn sm', type: 'button', onclick: () => this.clear() }, '목록 비우기');
    this.el = h('div', { class: 'card' },
      h('div', { class: 'sumline' }, h('h2', {}, title), h('div', {}, this.count, ' ', this.clearBtn)),
      this.drop, this.input, this.errs, this.thumbs, extra);
    root.append(this.el);
    this.drop.addEventListener('click', () => this.input.click());
    this.drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.input.click(); } });
    this.input.addEventListener('change', () => { this.addFiles([...this.input.files]); this.input.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => this.drop.addEventListener(ev, (e) => { e.preventDefault(); this.drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => this.drop.addEventListener(ev, (e) => { e.preventDefault(); this.drop.classList.remove('over'); }));
    this.drop.addEventListener('drop', (e) => this.addFiles([...e.dataTransfer.files]));
    this.render();
  }
  async addFiles(files) {
    files = files.filter((f) => f && f.size > 0);
    if (!this.multiple) { this.clear(true); files = files.slice(0, 1); }
    if (!files.length) return;
    const ctrl = busy('사진을 불러오는 중…');
    const errs = [];
    for (let i = 0; i < files.length; i++) {
      if (ctrl.cancelled) break;
      ctrl.set(i, files.length, files[i].name);
      try { this.photos.push(await loadPhoto(files[i])); }
      catch (e) { console.error(e); errs.push(`${files[i].name}: ${e.message || '읽을 수 없는 파일'}`); }
      await new Promise((r) => setTimeout(r, 0));
    }
    ctrl.end();
    this.errs.textContent = errs.length ? '⚠ 불러오지 못한 파일 — ' + errs.join(' / ') : '';
    this.render(); this.onChange(this.photos);
  }
  remove(id) {
    const i = this.photos.findIndex((p) => p.id === id);
    if (i >= 0) { disposePhoto(this.photos[i]); this.photos.splice(i, 1); }
    this.render(); this.onChange(this.photos);
  }
  clear(silent) {
    this.photos.forEach(disposePhoto); this.photos = []; this.errs.textContent = '';
    this.render(); if (!silent) this.onChange(this.photos);
  }
  move(from, to) {
    if (from === to || from < 0 || to < 0 || to >= this.photos.length) return;
    const [p] = this.photos.splice(from, 1);
    this.photos.splice(to, 0, p);
    this.render(); this.onReorder(this.photos);
  }
  render() {
    this.thumbs.replaceChildren(...this.photos.map((p, idx) => {
      const el = h('div', { class: 'thumb', title: `${p.name} (${p.ext} ${p.w}×${p.h})` },
        h('img', { src: p.thumbUrl, alt: '', draggable: false }),
        h('button', { type: 'button', 'aria-label': '삭제', onclick: () => this.remove(p.id) }, '×'),
        h('small', {}, `${p.ext || ''} ${p.w}×${p.h}`),
        this.sortable ? h('span', { class: 'ord' }, idx + 1) : null,
        this.sortable ? h('span', { class: 'mv' }, h('button', { type: 'button', onclick: () => this.move(idx, idx - 1) }, '‹'), h('button', { type: 'button', onclick: () => this.move(idx, idx + 1) }, '›')) : null);
      if (this.sortable) {
        el.draggable = true; el.classList.add('sortable');
        el.addEventListener('dragstart', (e) => { this.dragIdx = idx; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(idx)); } catch { /* 무시 */ } el.classList.add('dragging'); });
        el.addEventListener('dragend', () => { el.classList.remove('dragging'); this.thumbs.querySelectorAll('.dragover').forEach((x) => x.classList.remove('dragover')); });
        el.addEventListener('dragover', (e) => { if (this.dragIdx == null) return; e.preventDefault(); el.classList.add('dragover'); });
        el.addEventListener('dragleave', () => el.classList.remove('dragover'));
        el.addEventListener('drop', (e) => { if (this.dragIdx == null) return; e.preventDefault(); e.stopPropagation(); const from = this.dragIdx; this.dragIdx = null; this.move(from, idx); });
      }
      return el;
    }));
    const raw = this.photos.filter((p) => p.kind === 'raw').length;
    this.count.textContent = this.photos.length ? `${this.photos.length}장` + (raw ? ` (RAW ${raw}장은 내장 JPEG 미리보기 사용)` : '') : '';
    this.clearBtn.hidden = !this.photos.length;
  }
}

/* ---------- 저장 형식/용량 옵션 ---------- */
export class OutputOptions {
  constructor(root, { title = '저장 형식 · 용량', defaultFormat = 'keep', allowKeep = true, sizeDefaultOn = false } = {}) {
    const fmts = [...(allowKeep ? [['keep', '원본 형식 유지']] : []), ['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']];
    this.fmt = select(fmts, defaultFormat, () => this.sync());
    this.q = h('input', { type: 'range', min: 40, max: 100, value: 100 });
    this.qv = h('span', { class: 'note' }, '100');
    this.q.addEventListener('input', () => (this.qv.textContent = this.q.value));
    this.useMax = h('input', { type: 'checkbox' });
    this.useMax.checked = sizeDefaultOn;
    this.maxVal = h('input', { type: 'number', value: 500, min: 1, step: 1 });
    this.maxUnit = select([['kb', 'KB'], ['mb', 'MB']], 'kb');
    this.autoFmt = h('input', { type: 'checkbox', checked: true });
    this.downscale = h('input', { type: 'checkbox', checked: true });
    this.sizeBox = h('div', {},
      h('div', { class: 'row' }, h('label', {}, this.autoFmt, '용량이 안 맞으면 형식 자동 변경(PNG→JPG)'),
        h('label', {}, this.downscale, '그래도 안 맞으면 해상도 축소 허용')));
    this.useMax.addEventListener('change', () => this.sync());
    this.el = h('div', { class: 'card' },
      h('h2', {}, title),
      h('div', { class: 'row' }, h('label', {}, '형식 ', this.fmt),
        h('label', { id: '' }, '화질 ', this.q, this.qv)),
      h('div', { class: 'row' }, h('label', {}, this.useMax, '목표 용량 맞추기 (사진 1장당 최대)'), this.maxVal, this.maxUnit),
      this.sizeBox,
      h('p', { class: 'note' }, '결과 사진은 다시 인코딩되므로 촬영 위치(GPS) 등 EXIF 정보가 제거됩니다. PNG는 화질 설정이 적용되지 않습니다.'));
    root.append(this.el);
    this.sync();
  }
  sync() {
    const png = this.fmt.value === 'png';
    this.q.disabled = png;
    const on = this.useMax.checked;
    this.maxVal.disabled = !on; this.maxUnit.disabled = !on;
    this.sizeBox.style.opacity = on ? 1 : 0.4;
    this.autoFmt.disabled = !on; this.downscale.disabled = !on;
  }
  get value() {
    const n = parseFloat(this.maxVal.value) || 0;
    return {
      format: this.fmt.value, quality: parseInt(this.q.value, 10) / 100,
      maxBytes: this.useMax.checked && n > 0 ? Math.round(n * (this.maxUnit.value === 'mb' ? 1048576 : 1024)) : 0,
      autoFormat: this.autoFmt.checked, allowDownscale: this.downscale.checked,
    };
  }
}

/* ---------- 결과 목록 ---------- */
export class ResultsPanel {
  constructor(root, app, { zipName = 'photos' } = {}) {
    this.app = app; this.results = []; this.zipName = zipName;
    this.autoClear = h('input', { type: 'checkbox', checked: true });
    this.title = h('h2', {}, '결과');
    this.sum = h('span', { class: 'note' });
    this.grid = h('div', { class: 'cards' });
    this.msgs = h('div', { class: 'note' });
    this.actions = h('div', { class: 'row' });
    this.el = h('div', { class: 'card', hidden: true },
      h('div', { class: 'sumline' }, this.title, this.sum), this.msgs, this.grid, this.actions,
      h('label', { class: 'row note' }, this.autoClear, 'ZIP·폴더·전체 저장 후 이 도구의 사진과 결과를 자동으로 삭제'),
      h('p', { class: 'note' }, '💡 각 사진의 [복사]를 누르면 이미지가 클립보드에 복사되어 다른 앱·문서에 바로 붙여넣을 수 있습니다. 데스크톱에서는 사진을 끌어서 옮길 수도 있어요.'));
    root.append(this.el);
    this.onAfterSave = () => {};
  }
  set(results, notes = []) {
    this.clear(true);
    this.results = results;
    this.msgs.replaceChildren(...notes.map((n) => h('div', {}, n)));
    this.render();
  }
  clear(silent) {
    disposeResults(this.results); this.results = [];
    this.grid.replaceChildren(); this.msgs.replaceChildren(); this.el.hidden = true;
    if (!silent) this.sum.textContent = '';
  }
  render() {
    const rs = this.results;
    this.el.hidden = !rs.length;
    if (!rs.length) return;
    const total = rs.reduce((a, r) => a + r.size, 0);
    this.sum.textContent = `${rs.length}개 · 합계 ${fmtBytes(total)}`;
    this.grid.replaceChildren(...rs.map((r) => this.card(r)));
    const btns = [h('button', { class: 'btn primary', type: 'button', onclick: () => this.doZip() }, '📦 ZIP 하나로 받기')];
    if (canPickFolder()) btns.push(h('button', { class: 'btn', type: 'button', onclick: () => this.doFolder() }, '📁 폴더 지정해서 저장'));
    btns.push(h('button', { class: 'btn', type: 'button', onclick: () => this.doEach() }, '⬇ 개별 파일로 모두 받기'));
    if (canShareFiles(rs)) btns.push(h('button', { class: 'btn', type: 'button', onclick: () => this.doShare() }, '📱 공유 / 사진첩에 저장'));
    btns.push(h('button', { class: 'btn danger', type: 'button', onclick: () => this.app.clearTool(this.toolId) }, '🗑 결과 지우기'));
    this.actions.replaceChildren(...btns);
  }
  card(r) {
    const img = h('img', { src: r.url, alt: r.name, draggable: true });
    img.addEventListener('dragstart', (e) => { try { e.dataTransfer.setData('DownloadURL', `${r.blob.type}:${r.name}:${r.url}`); } catch { /* 무시 */ } });
    img.addEventListener('click', () => { document.getElementById('view-img').src = r.url; document.getElementById('dlg-view').showModal(); });
    img.style.cursor = 'zoom-in';
    img.style.maxHeight = '170px';
    const send = h('select', { class: 'btn sm', title: '이 사진을 다른 도구의 입력으로 보내기' },
      h('option', { value: '' }, '보내기 ▾'),
      ...this.app.toolList().filter((t) => t.id !== this.toolId && t.acceptsFiles).map((t) => h('option', { value: t.id }, '→ ' + t.title)));
    send.addEventListener('change', () => {
      if (!send.value) return;
      this.app.sendTo(send.value, [new File([r.blob], r.name, { type: r.blob.type })]);
      send.value = '';
    });
    return h('div', { class: 'pcard' }, img,
      h('div', { class: 'meta' }, `${r.name}`, h('br'), `${r.w}×${r.h} · ${fmtBytes(r.size)}`, r.note ? h('br') : null, r.note ? h('span', { class: 'warn' }, r.note) : null),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { await copyImage(r.blob); toast('복사했습니다. 붙여넣기(Ctrl+V)로 사용하세요'); } catch (e) { toast('복사 실패: ' + (e.message || e)); } } }, '📋 복사'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => triggerDownload(r.blob, r.name) }, '⬇ 저장'),
        send));
  }
  finish(msg) {
    toast(msg);
    if (this.autoClear.checked) setTimeout(() => this.app.clearTool(this.toolId, true), 400);
  }
  async doZip() {
    const ctrl = busy('ZIP 만드는 중…', { cancelable: false });
    try { const z = await makeZip(this.results); triggerDownload(z, this.zipName + '.zip'); this.finish('ZIP 저장을 시작했습니다' + (this.autoClear.checked ? ' — 작업 내용을 삭제했습니다' : '')); }
    catch (e) { toast('ZIP 실패: ' + e.message); } finally { ctrl.end(); }
  }
  async doFolder() {
    try { const n = await saveToFolder(this.results); this.finish(`'${n}' 폴더에 ${this.results.length}개 저장 완료` + (this.autoClear.checked ? ' — 작업 내용을 삭제했습니다' : '')); }
    catch (e) { if (e.name !== 'AbortError') toast('폴더 저장 실패: ' + e.message); }
  }
  async doEach() {
    // 일부 브라우저는 연속 다운로드 허용 여부를 묻습니다
    for (const r of this.results) { triggerDownload(r.blob, r.name); await new Promise((res) => setTimeout(res, 350)); }
    this.finish('개별 파일 저장을 시작했습니다' + (this.autoClear.checked ? ' — 작업 내용을 삭제했습니다' : ''));
  }
  async doShare() {
    try { await shareFiles(this.results); this.finish('공유 완료' + (this.autoClear.checked ? ' — 작업 내용을 삭제했습니다' : '')); }
    catch (e) { if (e.name !== 'AbortError') toast('공유 실패: ' + e.message); }
  }
}

export function sectionTitle(text) { return h('h2', {}, text); }
export { uniqueName };
