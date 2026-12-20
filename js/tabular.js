// tabular.js — 엑셀(xlsx)/CSV를 브라우저 안에서 읽어 2차원 배열로 변환
import { libs } from './core.js';

export async function parseTable(file) {
  const n = file.name.toLowerCase();
  if (n.endsWith('.xlsx') || n.endsWith('.xlsm')) return parseXlsx(file);
  if (n.endsWith('.xls')) throw new Error('.xls(구형 엑셀)은 지원하지 않습니다. xlsx 또는 CSV로 저장해서 올려 주세요');
  return parseCsv(file);
}

async function parseCsv(file) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('euc-kr').decode(buf); }
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', '\t', ';'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}

const colIdx = (ref) => { let n = 0; for (const ch of ref.replace(/[0-9]/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const pad = (v) => String(v).padStart(2, '0');
function serialToDate(v) {
  const ms = Math.round((v - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return v % 1 ? `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : date;
}

async function parseXlsx(file) {
  const JSZip = await libs.jszip();
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const rd = async (p) => { const f = zip.file(p); return f ? f.async('string') : null; };
  const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const wb = await rd('xl/workbook.xml');
  if (!wb) throw new Error('올바른 xlsx 파일이 아닙니다');
  const sheet = parse(wb).getElementsByTagNameNS('*', 'sheet')[0];
  const rid = sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const rels = parse(await rd('xl/_rels/workbook.xml.rels'));
  let target = [...rels.getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid).getAttribute('Target');
  target = 'xl/' + target.replace(/^\/?(xl\/)?/, '');
  // 공유 문자열
  const sst = [];
  const sstXml = await rd('xl/sharedStrings.xml');
  if (sstXml) for (const si of parse(sstXml).getElementsByTagNameNS('*', 'si')) {
    let t = '';
    for (const ch of si.children) {
      if (ch.localName === 't') t += ch.textContent;
      else if (ch.localName === 'r') for (const x of ch.children) if (x.localName === 't') t += x.textContent;
    }
    sst.push(t);
  }
  // 날짜 서식 판별
  const dateXf = new Set();
  const stXml = await rd('xl/styles.xml');
  if (stXml) {
    const st = parse(stXml);
    const custom = {};
    for (const nf of st.getElementsByTagNameNS('*', 'numFmt')) custom[nf.getAttribute('numFmtId')] = nf.getAttribute('formatCode');
    const xfs = st.getElementsByTagNameNS('*', 'cellXfs')[0];
    if (xfs) [...xfs.children].forEach((xf, i) => {
      const id = +xf.getAttribute('numFmtId');
      const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58) || /[ymd]/i.test(code) && !/general/i.test(code)) dateXf.add(i);
    });
  }
  const doc = parse(await rd(target));
  const rows = [];
  for (const r of doc.getElementsByTagNameNS('*', 'row')) {
    const arr = [];
    for (const c of r.children) {
      if (c.localName !== 'c') continue;
      const ref = c.getAttribute('r'), t = c.getAttribute('t'), s = +(c.getAttribute('s') || 0);
      const vEl = [...c.children].find((x) => x.localName === 'v');
      let val = '';
      if (t === 'inlineStr') val = [...c.getElementsByTagNameNS('*', 't')].map((x) => x.textContent).join('');
      else if (vEl) {
        const v = vEl.textContent;
        if (t === 's') val = sst[+v] ?? '';
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'str' || t === 'e') val = v;
        else if (dateXf.has(s) && Number.isFinite(+v)) val = serialToDate(+v);
        else val = String(parseFloat(Number(v).toPrecision(15)));
      }
      arr[ref ? colIdx(ref) : arr.length] = val;
    }
    const ri = +r.getAttribute('r') - 1;
    for (let i = 0; i < arr.length; i++) if (arr[i] === undefined) arr[i] = '';
    rows[Number.isFinite(ri) ? ri : rows.length] = arr;
  }
  const out = [];
  for (let i = 0; i < rows.length; i++) out.push(rows[i] || []);
  while (out.length && !out[out.length - 1].some((v) => v !== '')) out.pop();
  return out;
}
