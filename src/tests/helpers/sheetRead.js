import { expect } from 'vitest';
import { crc32 } from '../../utils/xlsx';

// --- reading the .xlsx back ------------------------------------------------
export function unzip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = {};
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    expect(dv.getUint16(p + 8, true)).toBe(0); // stored
    const crc = dv.getUint32(p + 14, true);
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const extra = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
    const data = bytes.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + size);
    expect(crc32(data)).toBe(crc);
    files[name] = new TextDecoder('utf-8', { fatal: true }).decode(data);
    p += 30 + nameLen + extra + size;
  }
  expect(dv.getUint32(bytes.length - 22, true)).toBe(0x06054b50);
  return files;
}
// what Excel shows for an inline string: _xHHHH_ decoded (_x005F_ → _)
export const excelUnescape = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

export function readSheet(bytes) {
  const files = unzip(bytes);
  const doc = new DOMParser().parseFromString(files['xl/worksheets/sheet1.xml'], 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  const cells = {};
  for (const c of doc.getElementsByTagName('c')) {
    const t = c.getElementsByTagName('t')[0];
    const v = c.getElementsByTagName('v')[0];
    cells[c.getAttribute('r')] = {
      type: c.getAttribute('t'), style: c.getAttribute('s'),
      text: t ? excelUnescape(t.textContent) : null,
      value: v ? v.textContent : null,
      formula: c.getElementsByTagName('f').length > 0
    };
  }
  return { files, cells };
}

// RFC 4180 reader for the comma separated import file
export function parseCSV(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

