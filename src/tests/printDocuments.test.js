import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { printShippingLabel, printMultipleLabels } from '../utils/shippingLabel';
import { printPackingSlip, printMultiplePackingSlips } from '../utils/packingSlip';

// Anyone can place an order, so every text in it is untrusted. The print window belongs to the
// admin's own origin: markup that runs there can read the admin session (SEC-01).
let written;
let printed;

beforeEach(() => {
  vi.useFakeTimers();
  written = '';
  printed = vi.fn();
  vi.spyOn(window, 'open').mockReturnValue({
    document: { write: (html) => { written += html; }, close: () => {} },
    print: printed,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const order = (text = (value) => value) => ({
  id: text('ORD-1'),
  created_at: '2026-12-25T08:00:00Z',
  userName: text("Oygul G'aniyeva"),
  total: text('250000'),
  courier: text('BTS'),
  delivery_info: {
    fullName: text("Oygul G'aniyeva"),
    phone: text('+998901112233'),
    address: text("Bog' ko'chasi, 5"),
    district: text('Chilonzor'),
    city: text('Toshkent'),
    courier: { name: text('BTS') },
  },
  items: [
    { productName: text('Choyshab & yostiq'), color: text('Oq'), size: text('2x2'), quantity: text('2'), weight: 1 },
    { name: text('Sochiq'), quantity: 1, weight: 1 },
  ],
});

const DOCUMENTS = [
  ['single label', (o) => printShippingLabel(o)],
  ['label batch', (o) => printMultipleLabels([o, o])],
  ['single packing slip', (o) => printPackingSlip(o)],
  ['packing slip batch', (o) => printMultiplePackingSlips([o, o])],
];

const render = (print, value) => {
  written = '';
  print(value);
  return new DOMParser().parseFromString(written, 'text/html');
};
// Tags with their attributes, without text: what the layout and the styles depend on.
const skeleton = (doc) => [...doc.querySelectorAll('*')]
  .map((el) => el.tagName + [...el.attributes].map((a) => `[${a.name}=${a.value}]`).join(''));

const PAYLOADS = [
  '<img src=x onerror="document.title=1">',
  '</title><script>document.title=1</script>',
  '</div></td></table><iframe srcdoc="x"></iframe>',
  '" onmouseover="document.title=1" x="',
  "' onmouseover='document.title=1' x='",
  '&lt;img src=x onerror=alert(1)&gt;',
];

test.each(DOCUMENTS)('%s: markup in any order field adds no element or attribute', (_name, print) => {
  const expected = skeleton(render(print, order()));
  for (const payload of PAYLOADS) {
    expect(skeleton(render(print, order((value) => value + payload)))).toEqual(expected);
  }
});

test.each(DOCUMENTS)('%s: the typed text is printed literally', (_name, print) => {
  for (const payload of PAYLOADS) {
    const text = render(print, order((value) => value + payload)).body.textContent;
    expect(text).toContain(`Oygul G'aniyeva${payload}`);
    expect(text).toContain(`#ORD-1${payload}`);
  }
});

test('a label prints recipient, phone, address and courier as text, also from a JSON courier', () => {
  const x = '<b>x</b>';
  const value = order((v) => v + x);
  value.delivery_info.courier = JSON.stringify({ name: `UzPost${x}` });
  const doc = render(printShippingLabel, value);
  expect(doc.querySelector('.recipient-name').textContent).toBe(`Oygul G'aniyeva${x}`);
  expect(doc.querySelector('.recipient-phone').textContent).toBe(`+998901112233${x}`);
  expect(doc.querySelector('.recipient-address').textContent)
    .toBe(`Bog' ko'chasi, 5${x}, Chilonzor${x} tumani, Toshkent${x}`);
  const info = [...doc.querySelectorAll('.info-value')].map((el) => el.textContent);
  expect(info[1]).toBe(`250000${x} so'm`);
  expect(info[2]).toBe(`UzPost${x}`);
});

test('a packing slip prints product, variant and quantity as text', () => {
  const x = '<b>x</b>';
  const doc = render(printPackingSlip, order((v) => v + x));
  const cells = [...doc.querySelector('tbody tr').children].map((el) => el.textContent);
  expect(cells).toEqual(['1', `Choyshab & yostiq${x}`, `Oq${x}, 2x2${x}`, `2${x}`, '']);
});

test.each(DOCUMENTS)('%s: the print window forbids scripts and event handlers', (_name, print) => {
  const doc = render(print, order());
  const csp = doc.head.querySelector('meta[http-equiv="Content-Security-Policy"]');
  expect(csp?.content).toBe("default-src 'none'; style-src 'unsafe-inline'");
  // Only markup parsed after the policy is covered by it.
  expect(csp.compareDocumentPosition(doc.querySelector('title')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test.each(DOCUMENTS)('%s: ordinary data keeps its look and is sent to the printer', (_name, print) => {
  const doc = render(print, order());
  expect(doc.querySelectorAll('style')).toHaveLength(1);
  expect(doc.body.textContent).not.toMatch(/&(amp|lt|gt|quot|#39);|\[object/);
  expect(printed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(250);
  expect(printed).toHaveBeenCalledOnce();
});
