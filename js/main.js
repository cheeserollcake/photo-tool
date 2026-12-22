// main.js — 탭 전환, 도구 등록, 전체 삭제
import { h } from './core.js';
import { toast } from './ui.js';

const toolModules = [
  ['resize', './tools/resize.js'],
  ['rotate', './tools/rotate.js'],
  ['crop', './tools/crop.js'],
  ['convert', './tools/convert.js'],
  ['watermark', './tools/watermark.js'],
  ['template', './tools/template.js'],
];

document.fonts?.load('400 16px "Pretendard Variable"').catch(() => {});
document.fonts?.load('700 16px "Pretendard Variable"').catch(() => {});
const tools = {};
const app = {
  active: null,
  toolList: () => Object.values(tools),
  async sendTo(id, files) {
    show(id);
    const t = tools[id];
    if (t && t.addFiles) { await t.addFiles(files); toast(`${t.title}로 ${files.length}장을 보냈습니다`); }
  },
  clearTool(id, silent) {
    const t = tools[id];
    if (t && t.clear) t.clear();
    if (!silent) toast('지웠습니다');
  },
  clearAll() { Object.values(tools).forEach((t) => t.clear && t.clear()); },
};

const tabs = document.getElementById('tabs');
const main = document.getElementById('main');

function show(id) {
  if (!tools[id]) id = 'resize';
  app.active = id;
  for (const [tid, t] of Object.entries(tools)) {
    t.section.classList.toggle('active', tid === id);
    t.tab.setAttribute('aria-selected', tid === id);
  }
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  tools[id].onShow && tools[id].onShow();
}

async function init() {
  for (const [id, path] of toolModules) {
    const mod = await import(path);
    const section = h('section', { class: 'tool', id: 'tool-' + id });
    main.append(section);
    const t = await mod.default(section, app);
    t.id = id; t.section = section;
    t.tab = h('button', { class: 'tab', role: 'tab', type: 'button', onclick: () => show(id) }, t.title);
    tabs.append(t.tab);
    tools[id] = t;
  }
  show(location.hash.slice(1) || 'resize');
}

document.getElementById('btn-privacy').addEventListener('click', () => document.getElementById('dlg-privacy').showModal());
document.getElementById('btn-clear-all').addEventListener('click', () => { app.clearAll(); toast('불러온 사진과 결과를 모두 지웠습니다'); });
window.addEventListener('hashchange', () => show(location.hash.slice(1)));
window.addEventListener('pagehide', () => app.clearAll());

// 붙여넣기(Ctrl+V)로 사진 추가
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (files.length && app.active && tools[app.active]?.addFiles) { e.preventDefault(); tools[app.active].addFiles(files); }
});

// 앱 껍데기만 캐시하는 서비스워커(사진은 절대 캐시하지 않음) — 설치/오프라인 용도
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

init().catch((e) => { console.error(e); toast('초기화 오류: ' + e.message, 8000); });
window.__app = app;
