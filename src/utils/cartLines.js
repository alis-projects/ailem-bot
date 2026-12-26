// Cart lines without storage or network: what is one line, how two copies of a
// cart are combined, and the one-time changes (guest cart merge, paid order).
import { variantNameKey } from './variants';

// The server accepts orders of up to 50 lines (src/lib/orderPricing.js)
export const MAX_LINES = 50;
const MAX_QUANTITY = 999;

// What the cart needs; the rest of the product comes from the live catalog
const FIELDS = [
  'name', 'price', 'variantPrice', 'basePrice', 'stock', 'weight', 'image',
  'selectedColor', 'selectedSize', 'variantId'
];

// null for a row that is not a cart line. Rows may come from the app.
function toLine(row) {
  const id = row?.id ?? row?.productId;
  const quantity = Number(row?.quantity);
  if (!id || !Number.isInteger(quantity) || quantity < 1) return null;
  const line = { id, quantity };
  for (const field of FIELDS) if (row[field] !== undefined) line[field] = row[field];
  line.cartItemId = row.cartItemId
    ?? JSON.stringify([id, row.variantId ?? '', row.selectedColor ?? '', row.selectedSize ?? '']);
  return line;
}
export const toLines = (rows) => (Array.isArray(rows) ? rows : []).map(toLine).filter(Boolean);

// The same product and variant: by the permanent variant id when both have
// one, else (old lines) by colour and size
export const sameLine = (a, b) => String(a.id) === String(b.id) && (
  a.variantId && b.variantId
    ? a.variantId === b.variantId
    : variantNameKey(a.selectedColor) === variantNameKey(b.selectedColor)
      && variantNameKey(a.selectedSize) === variantNameKey(b.selectedSize)
);
export const findLine = (lines, line) => lines.find(l => sameLine(l, line));
const without = (lines, line) => lines.filter(l => !sameLine(l, line));
export const lineRef = ({ id, variantId = null, selectedColor = null, selectedSize = null }) => ({ id, variantId, selectedColor, selectedSize });

export function addLines(cart, added) {
  let next = cart;
  for (const line of added) {
    const present = findLine(next, line);
    next = present
      ? next.map(l => (l === present ? { ...l, quantity: Math.min(l.quantity + line.quantity, MAX_QUANTITY) } : l))
      : [...next, line];
  }
  return next;
}

function takeLines(cart, taken) {
  let next = cart;
  for (const line of taken) {
    const present = findLine(next, line);
    if (!present) continue;
    const quantity = present.quantity - line.quantity;
    next = quantity > 0 ? next.map(l => (l === present ? { ...l, quantity } : l)) : next.filter(l => l !== present);
  }
  return next;
}

export const applyOperation = (cart, { type, lines }) => (type === 'paid' ? takeLines(cart, lines) : addLines(cart, lines));

// The server cart with the lines changed here (`touched`) as they are here:
// the quantity chosen here, or no line at all if it was removed here.
// Quantities are never added up, so repeating this changes nothing.
export function overlay(server, mine, touched) {
  const isTouched = (line) => touched.some(t => sameLine(t, line));
  const next = [];
  for (const line of server) {
    const chosen = isTouched(line) ? findLine(mine, line) : line;
    if (chosen && !next.includes(chosen)) next.push(chosen);
  }
  for (const line of mine) if (isTouched(line) && !next.includes(line)) next.push(line);
  return next;
}

export function changedLines(before, after) {
  const changed = [];
  for (const line of [...before, ...after]) {
    if (findLine(before, line)?.quantity !== findLine(after, line)?.quantity && !findLine(changed, line)) changed.push(line);
  }
  return changed;
}

// Put one line of `from` into `cart` as it is there (also when it is gone)
export function copyLine(cart, from, line) {
  const chosen = findLine(from, line);
  if (!chosen) return without(cart, line);
  return findLine(cart, line) ? cart.map(l => (sameLine(l, line) ? chosen : l)) : [...cart, chosen];
}
