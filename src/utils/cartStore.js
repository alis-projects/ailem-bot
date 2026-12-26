// The cart kept in this browser, shared by all its tabs, and its exchange with
// the account cart, which the app and other browsers change too.
//
// localStorage:
//   guestCart    the guest cart, once a customer has been signed in here
//   cart         the guest cart of the previous release. Tabs opened before this
//                release, and that release after a rollback, also keep a copy of
//                the account cart here, even after a logout, and it does not say
//                whose. So it is the guest cart only until a customer has been
//                signed in here; later it is written (for a rollback), not read.
//   accountCart  the signed-in customer's cart:
//     version  the server cart `items` is based on (null: not read yet)
//     items    that cart with the changes made here
//     touched  lines changed here and not confirmed by the server
//     sent     a save without an answer yet: { id, version, items, rev }. It is
//              repeated as it was; the server applies it once, so a line deleted
//              in the app since then does not come back.
//     leftOut  guest lines that did not fit into the account cart
//     ops      one-time changes not confirmed yet: { id, type: 'merge' | 'paid',
//              lines }. The server applies each id at most once, so they can be
//              repeated safely after a lost answer.
//   clearedOrders  paid orders already taken out of the cart in this browser
//
// Every change reads the latest stored cart first, so tabs do not overwrite
// each other. A save names the version it is based on; if the account cart has
// changed since, the changes made here are put on top of it and saved again.
import { usersAPI } from '../services/api';
import { loadFromLocalStorage, removeFromLocalStorage, saveToLocalStorage } from './helpers';
import {
  MAX_LINES, addLines, applyOperation, changedLines, copyLine, findLine, lineRef, overlay, sameLine, toLines
} from './cartLines';

const GUEST = 'guestCart';
const OLD_CART = 'cart';
const ACCOUNT = 'accountCart';
const CLEARED = 'clearedOrders';
const MAX_CONFLICTS = 4;
export const CART_KEYS = [GUEST, OLD_CART, ACCOUNT];

// Storage can be full: then the cart lives in this tab only
const memory = new Map();
const read = (key) => (memory.has(key) ? memory.get(key) : loadFromLocalStorage(key));
function write(key, value) {
  saveToLocalStorage(key, value);
  if (JSON.stringify(loadFromLocalStorage(key)) === JSON.stringify(value)) memory.delete(key);
  else memory.set(key, value);
}
function remove(key) {
  memory.delete(key);
  removeFromLocalStorage(key);
}

const readGuest = () => toLines(read(GUEST) ?? read(OLD_CART));
function writeGuest(lines) {
  if (read(GUEST)) write(GUEST, lines);
  write(OLD_CART, lines);
}
// From now on `cart` is not trusted
function emptyGuest() {
  write(GUEST, []);
  remove(OLD_CART);
}
const readAccount = (customerId) => {
  const record = read(ACCOUNT);
  return record?.customerId === customerId ? record : null;
};
const newAccount = (customerId, items) => ({ customerId, version: null, items: toLines(items), touched: [], sent: null, ops: [], leftOut: [], rev: 0 });
const visible = (record) => record.ops.reduce(applyOperation, record.items);

// customerId: null for a guest
export function readCart(customerId) {
  if (customerId === null) return readGuest();
  const record = readAccount(customerId);
  return record ? visible(record) : [];
}
export const guestLinesLeft = (customerId) => readAccount(customerId)?.leftOut.length ?? 0;
export const hasUnsavedChanges = (customerId) => {
  const record = readAccount(customerId);
  return Boolean(record && (record.touched.length || record.ops.length));
};

// change: (lines on the screen) => new lines
export function changeCart(customerId, change) {
  if (customerId === null) {
    writeGuest(change(readGuest()));
    return;
  }
  const record = readAccount(customerId);
  if (!record) return;   // another tab has signed out or changed the customer
  const before = visible(record);
  const after = change(before);
  const rev = record.rev + 1;
  let { items, touched, ops } = record;
  for (const line of changedLines(before, after)) {
    // The quantity on the screen includes the one-time changes, so from now on
    // this line has that quantity and is no longer part of them.
    items = copyLine(items, after, line);
    touched = [...touched.filter(t => !sameLine(t, line)), { ...lineRef(line), rev }];
    ops = ops.map(op => ({ ...op, lines: op.lines.filter(l => !sameLine(l, line)) }));
  }
  write(ACCOUNT, { ...record, items, touched, ops: ops.filter(op => op.lines.length), rev });
}

// Moves guest lines that fit into the account cart, as one one-time change
function takeGuestLines(customerId, guest) {
  const record = readAccount(customerId);
  let cart = visible(record);
  const lines = [], left = [];
  for (const line of guest) {
    if (findLine(cart, line) || cart.length < MAX_LINES) {
      cart = addLines(cart, [line]);
      lines.push(line);
    } else {
      left.push(line);
    }
  }
  const ops = lines.length
    ? [...record.ops, { id: `merge:${crypto.randomUUID()}`, type: 'merge', lines }]
    : record.ops;
  write(ACCOUNT, { ...record, ops, leftOut: left });
  return lines.length > 0;
}

// At sign-in. An earlier record of the same customer (the session had expired)
// keeps its unsaved changes.
export function beginAccountCart(customerId, cart) {
  if (!readAccount(customerId)) write(ACCOUNT, newAccount(customerId, cart));
  takeGuestLines(customerId, [...readAccount(customerId).leftOut, ...readGuest()]);
  emptyGuest();
}

// The page was opened by a customer who is already signed in. Before this
// release `cart` was a copy of the account cart: show it until the account
// cart is read, never save it.
export function resumeAccountCart(customerId) {
  if (!readAccount(customerId)) write(ACCOUNT, newAccount(customerId, readGuest()));
  emptyGuest();
}

export function endAccountCart() {
  remove(ACCOUNT);
  emptyGuest();
}

// items: lines of the order request, or null for a payment started before this
// release (then the whole cart goes, as it did). Other lines, and quantities
// above the paid ones, stay.
export function takePaidOrder(customerId, orderId, items) {
  const cleared = read(CLEARED) ?? [];
  if (cleared.includes(orderId)) return;
  const lines = items
    ? toLines(items.map(i => ({ id: i.productId, variantId: i.variantId, selectedColor: i.color, selectedSize: i.size, quantity: i.quantity })))
    : readCart(customerId);
  const op = { id: `paid:${orderId}`, type: 'paid', lines };
  if (customerId === null) {
    writeGuest(applyOperation(readGuest(), op));
  } else {
    const record = readAccount(customerId);
    if (!record) return;
    write(ACCOUNT, { ...record, ops: [...record.ops, op] });
  }
  write(CLEARED, [...cleared, orderId].slice(-20));
}

function withServerCart(record, user, touched) {
  const server = toLines(user.cart);
  return {
    ...record,
    version: user.cart_version,
    items: overlay(server, record.items, touched),
    // the server already has these as they are here
    touched: touched.filter(t => findLine(server, t)?.quantity !== findLine(record.items, t)?.quantity)
  };
}

async function sync(customerId) {
  // The session cookie belongs to the customer signed in last, in any tab
  const current = () => (loadFromLocalStorage('cachedUser')?.id === customerId ? readAccount(customerId) : null);
  const store = (user, change) => {
    if (user?.id !== customerId) throw new Error('cart: signed out');
    const record = current();
    if (record) write(ACCOUNT, change(record));
  };

  let record = current();
  // Unsaved changes go out on the version they were made for: the server then
  // says whether it has them already or the cart has changed since.
  let fresh = Boolean(record?.version && (record.ops.length || record.touched.length));
  for (let conflicts = 0; ;) {
    if (!current()) return;
    if (!fresh) {
      const user = await usersAPI.getSelf({ timeout: true });
      store(user, r => withServerCart(r, user, r.touched));
      fresh = true;
    }
    record = current();
    if (!record) return;
    let { sent } = record;
    const op = sent ? undefined : record.ops[0];
    if (!sent && !op) {
      if (!record.touched.length) {
        if (takeGuestLines(customerId, record.leftOut)) continue;
        return;
      }
      sent = { id: `save:${crypto.randomUUID()}`, version: record.version, items: record.items, rev: record.rev };
      write(ACCOUNT, { ...record, sent });
    }
    try {
      const user = await usersAPI.saveCart(sent
        ? { cart: sent.items, expectedCartVersion: sent.version, cartOperationId: sent.id }
        : { cart: applyOperation(record.items, op), expectedCartVersion: record.version, cartOperationId: op.id });
      // An operation the server already had saved nothing this time. A repeated
      // save is the same as before, so its lines are saved either way.
      const savedRev = sent ? sent.rev : user?.cartOperationApplied === true ? record.rev : -1;
      store(user, r => ({
        // Only changes made after sending are still unsaved
        ...withServerCart(r, user, r.touched.filter(t => t.rev > savedRev)),
        ...(sent ? { sent: null } : { ops: r.ops.filter(o => o.id !== op.id) })
      }));
    } catch (error) {
      const conflict = error.code === 'CART_CONFLICT';
      // Refused, now and any earlier time. After other errors it may be saved.
      if (sent && (conflict || error.status === 400)) {
        const now = current();
        if (now?.sent?.id === sent.id) write(ACCOUNT, { ...now, sent: null });
      }
      if (!conflict || ++conflicts === MAX_CONFLICTS) throw error;
      fresh = false;
    }
  }
}

// One exchange at a time, also across tabs where the browser can lock
let queue = Promise.resolve();
export function syncAccountCart(customerId) {
  const run = () => sync(customerId);
  const result = queue.then(() => (globalThis.navigator?.locks ? navigator.locks.request('ailem-cart-sync', run) : run()));
  queue = result.catch(() => {});
  return result;
}
