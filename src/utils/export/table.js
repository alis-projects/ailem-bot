import { SHOP_TIME_ZONE } from '../orderFilters';

// Spreadsheet formula injection in the CSV (import) file: a value that
// starts — also after leading spaces / invisible characters — with = - @
// (or + followed by an expression), tab, CR or LF is prefixed with '.
// Plain phone numbers (+998… and space-separated digits) stay as typed.
// The .xlsx export does not need this: its text cells are never evaluated.
const LEADING_BLANKS = /^[\s\u00a0\u200b-\u200d\u2060\ufeff]*/;
export function safeCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  const rest = s.replace(LEADING_BLANKS, '');
  const plusExpression = rest.startsWith('+') && !/^\+\d+(?: +\d+)* *$/.test(rest);
  const dangerous = /^[ \t]*[\t\r\n]/.test(s) || /^[=\-@]/.test(rest) || plusExpression;
  return dangerous ? `'${s}` : s;
}

const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
// calendar date in Tashkent → { y, m, d } (null if not a date)
export function tashkentDay(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(dateParts.formatToParts(d).map(x => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}
export const isoDay = (x) => (x ? `${x.y}-${String(x.m).padStart(2, '0')}-${String(x.d).padStart(2, '0')}` : '');

const timeParts = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// wall-clock date and time in Tashkent → { y, m, d, h, mi } (null if not a date)
export function tashkentDateTime(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(timeParts.formatToParts(d).map(x => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute) };
}
const isoDateTime = (x) => (x ? `${isoDay(x)} ${String(x.h).padStart(2, '0')}:${String(x.mi).padStart(2, '0')}` : '');

// CSV for import into other systems (RFC 4180, comma, CRLF, UTF-8): values
// as stored — no trimming, line breaks kept inside quotes; dates YYYY-MM-DD;
// numbers plain. Only a formula-looking text value gets the ' prefix.
function csvField(v, type) {
  if (type === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = type === 'date' ? isoDay(v) : type === 'datetime' ? isoDateTime(v) : safeCell(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// columns: [{ key, label, type }]; rows: objects keyed by column key
export function tableToCSV(columns, rows) {
  const header = columns.map(c => csvField(c.label, 'text')).join(',');
  const body = (rows || []).map(r => columns.map(c => csvField(r[c.key], c.type)).join(','));
  return [header, ...body].join('\r\n') + '\r\n';
}

export function sheetOf(sheetName, columns, rows) {
  return {
    sheetName,
    columns: columns.map(({ label, type, width, wrap }) => ({ label, type, width, wrap })),
    rows: (rows || []).map(r => columns.map(c => r[c.key]))
  };
}
