// PaymentPage shows and charges the server quote (app/api/orders), never the
// client-side checkout numbers.
import React from 'react';
import { act, fireEvent, render as renderComponent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { UserContext } from '../context/UserContext';
import { ToastProvider } from '../context/ToastContext';
import PaymentPage from '../components/pages/PaymentPage';

const m = vi.hoisted(() => ({ cart: [], payme: vi.fn(() => 'https://checkout.example/pay') }));
vi.mock('../hooks/useCart', () => ({ useCart: () => ({ cartItems: m.cart }) }));
vi.mock('../services/payme', () => ({ generatePaymeLink: m.payme }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));

const P1 = '00000000-0000-4000-8000-000000000001';
const user = { id: '00000000-0000-4000-8000-0000000000a1', telegramId: '555', name: 'Buyer', phone: '+998900000000', isGuest: false };
// Client-side numbers deliberately wrong: they must not be shown or charged
const checkoutData = {
  fullName: 'Buyer', phone: '+998 90 000 00 00', courier: "O'zi olib ketish", type: 'self_pickup',
  address: 'Yunusobod-19', useBonusPoints: false, subtotal: 1000, deliveryFee: 0, bonusDiscount: 0, total: 1000
};
const quote = (total) => ({ items: [], subtotal: total, deliveryFee: 0, shippingPaymentType: 'prepaid', bonusPointsUsed: 0, bonusDiscount: 0, total });
const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

let fetchMock;
beforeEach(() => {
  localStorage.clear();
  m.cart = [{ id: P1, name: 'Choyshab', price: 1, quantity: 2, selectedColor: null, selectedSize: null }];
  m.payme.mockClear();
  fetchMock = vi.fn();
  global.fetch = fetchMock;
  delete window.location;
  window.location = { href: 'http://localhost/payment' };
});

const render = (component) => renderComponent(component, { wrapper: ToastProvider });

const renderPage = (u = user, onNavigate = vi.fn()) => render(
  <UserContext.Provider value={{ user: u }}><PaymentPage checkoutData={checkoutData} onNavigate={onNavigate} /></UserContext.Provider>
);
const bodyOf = (call) => JSON.parse(call[1].body);

describe('PaymentPage', () => {
  test('retries a lost create response after reloading with the same key and confirmed amount', async () => {
    const attemptKey = '00000000-0000-4000-8000-0000000000ff';
    const data = { ...checkoutData, attemptKey, quotedTotal: 200000 };
    const showPayment = () => render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={data} onNavigate={vi.fn()} /></UserContext.Provider>);
    const order = { orderNumber: 'ORD-REPLAY', paymeOrderId: '1795000000000126', status: 'pending', statusToken: 'status-proof', ...quote(200000) };
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockRejectedValueOnce(new Error('connection closed'))
      .mockImplementationOnce(() => json(200, { quote: quote(215000) }))
      .mockImplementationOnce(() => json(200, { order }));

    const first = showPayment();
    await screen.findAllByText(/200\s?000/);
    fireEvent.click(screen.getByRole('button', { name: /payme/i }));
    await screen.findByText("To'lovni davom ettirish");
    expect(JSON.parse(localStorage.getItem('pendingPayment'))).toMatchObject({ attemptKey, expectedTotal: 200000 });
    expect(m.payme).not.toHaveBeenCalled();
    first.unmount();

    showPayment();
    const retry = screen.getByRole('button', { name: 'Qayta urinish' });
    await waitFor(() => expect(retry).toBeEnabled());
    expect(screen.queryByText(/215\s?000/)).not.toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(m.payme).toHaveBeenCalledWith(expect.objectContaining({ orderId: order.paymeOrderId, amount: 200000 })));
    for (const call of [fetchMock.mock.calls[1], fetchMock.mock.calls[3]]) {
      expect(new Headers(call[1].headers).get('Idempotency-Key')).toBe(attemptKey);
      expect(bodyOf(call)).toMatchObject({ mode: 'create', expectedTotal: 200000 });
    }
    expect(JSON.parse(localStorage.getItem('pendingPayment'))).toMatchObject({ attemptKey, orderId: order.orderNumber, statusToken: 'status-proof' });
  });

  test.each(['approved', 'rejected'])('a retry returning a %s order opens its status page instead of Payme', async status => {
    const attemptKey = '00000000-0000-4000-8000-0000000000ff';
    const onNavigate = vi.fn();
    localStorage.setItem('pendingPayment', JSON.stringify({ attemptKey, expectedTotal: 200000, timestamp: Date.now() }));
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => json(200, { order: {
        orderNumber: 'ORD-CLOSED', paymeOrderId: '1795000000000126', status, statusToken: 'status-proof', ...quote(200000)
      } }));
    render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={{ ...checkoutData, attemptKey }} onNavigate={onNavigate} /></UserContext.Provider>);
    const retry = screen.getByRole('button', { name: 'Qayta urinish' });
    await waitFor(() => expect(retry).toBeEnabled());
    await act(async () => { fireEvent.click(retry); });
    expect(onNavigate).toHaveBeenCalledWith('paymentStatus', { orderId: 'ORD-CLOSED', paymentMethod: 'payme' });
    expect(m.payme).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('pendingPayment'))).toMatchObject({ orderId: 'ORD-CLOSED', statusToken: 'status-proof' });
  });

  test('an unresolved attempt exactly 24 hours old offers a fresh checkout from the cart', () => {
    const attemptKey = '00000000-0000-4000-8000-0000000000ff';
    const onNavigate = vi.fn();
    localStorage.setItem('pendingPayment', JSON.stringify({ attemptKey, expectedTotal: 200000, timestamp: Date.now() - 24 * 60 * 60 * 1000 }));
    render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={{ ...checkoutData, attemptKey }} onNavigate={onNavigate} /></UserContext.Provider>);
    expect(screen.getByText(/muddati tugadi/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Qayta urinish|Payme/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Savatga qaytish' }));
    expect(onNavigate).toHaveBeenCalledWith('cart');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('an unresolved attempt expires on an open payment page at the 24-hour boundary', async () => {
    vi.useFakeTimers();
    try {
      const attemptKey = '00000000-0000-4000-8000-0000000000ff';
      localStorage.setItem('pendingPayment', JSON.stringify({ attemptKey, expectedTotal: 200000, timestamp: Date.now() - 24 * 60 * 60 * 1000 + 1000 }));
      fetchMock.mockImplementationOnce(() => json(200, { quote: quote(200000) }));
      render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={{ ...checkoutData, attemptKey }} onNavigate={vi.fn()} /></UserContext.Provider>);
      expect(screen.getByRole('button', { name: 'Qayta urinish' })).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(screen.getByText(/muddati tugadi/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Qayta urinish' })).not.toBeInTheDocument();
      expect(fetchMock.mock.calls.map(call => bodyOf(call).mode)).toEqual(['quote']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('two immediate Payme clicks send a single create request', async () => {
    let finishCreate;
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => new Promise(resolve => { finishCreate = resolve; }));
    renderPage();
    await screen.findAllByText(/200\s?000/);
    const pay = screen.getByRole('button', { name: /payme/i });
    await act(async () => {
      pay.click();
      pay.click();
    });
    expect(fetchMock.mock.calls.map(call => bodyOf(call).mode)).toEqual(['quote', 'create']);
    expect(pay).toBeDisabled();
    await act(async () => finishCreate(await json(201, { order: { orderNumber: 'ORD-ONE', paymeOrderId: '1795000000000127', ...quote(200000) } })));
    expect(m.payme).toHaveBeenCalledTimes(1);
  });

  test('shows the server total and sends only ids, quantities and the delivery choice', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { quote: quote(200000) }));
    renderPage();
    expect((await screen.findAllByText(/200\s?000/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^1\s?000/)).toBeNull();
    const sent = bodyOf(fetchMock.mock.calls[0]);
    expect(sent).toEqual({
      mode: 'quote', account: 'user',
      items: [{ productId: P1, color: null, size: null, quantity: 2 }],
      delivery: { courier: "O'zi olib ketish", pickupPointId: null, district: null, address: 'Yunusobod-19', fullName: 'Buyer', phone: '+998 90 000 00 00' },
      useBonusPoints: false
    });
  });

  test('pays the stored server total with the server order ids', async () => {
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => json(201, { order: { orderNumber: 'ORD-1-2', paymeOrderId: '1795000000000123', ...quote(200000) } }));
    renderPage();
    await screen.findAllByText(/200\s?000/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /payme/i })); });
    expect(bodyOf(fetchMock.mock.calls[1])).toMatchObject({ mode: 'create', expectedTotal: 200000 });
    expect(m.payme).toHaveBeenCalledWith(expect.objectContaining({ orderId: '1795000000000123', amount: 200000, account: { order_id: '1795000000000123' } }));
    expect(window.location.href).toBe('https://checkout.example/pay');
  });

  test('shows an Uzbek toast when creation fails without exposing internal error text', async () => {
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => json(500, { error: 'SERVER_ERROR', message: 'Internal database detail' }));
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    try {
      renderPage();
      await screen.findAllByText(/200\s?000/);
      fireEvent.click(screen.getByRole('button', { name: /payme/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "To'lovni boshlashda xatolik yuz berdi. Qayta urinib ko'ring."
      );
      expect(screen.queryByText('Internal database detail')).not.toBeInTheDocument();
      expect(alert).not.toHaveBeenCalled();
      expect(window.location.href).toBe('http://localhost/payment');
    } finally {
      alert.mockRestore();
    }
  });

  test('a changed total at create: the new total is shown, nothing is paid until the buyer confirms it', async () => {
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => json(409, { error: 'TOTAL_MISMATCH', message: 'changed', quote: quote(210000) }))
      .mockImplementationOnce(() => json(201, { order: { orderNumber: 'ORD-1-3', paymeOrderId: '1795000000000124', ...quote(210000) } }));
    renderPage();
    await screen.findAllByText(/200\s?000/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /payme/i })); });
    const box = await screen.findByRole('alert');
    expect(box).toHaveTextContent("summasi o'zgardi");
    expect(box).toHaveTextContent(/200\s?000/);
    expect(box).toHaveTextContent(/210\s?000/);
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    expect(m.payme).not.toHaveBeenCalled();
    expect(window.location.href).toBe('http://localhost/payment');

    fireEvent.click(screen.getByRole('button', { name: 'Yangi summani tasdiqlayman' }));
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /payme/i })); });
    // the server still checks the amount: expectedTotal = the confirmed total
    expect(bodyOf(fetchMock.mock.calls[2])).toMatchObject({ mode: 'create', expectedTotal: 210000 });
    expect(m.payme).toHaveBeenCalledWith(expect.objectContaining({ amount: 210000 }));
  });

  test('the checkout total differs from the payment page quote: confirmation first', async () => {
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(205000) }))
      .mockImplementationOnce(() => json(201, { order: { orderNumber: 'ORD-1-4', paymeOrderId: '1795000000000125', ...quote(205000) } }));
    render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={{ ...checkoutData, quotedTotal: 200000 }} onNavigate={vi.fn()} /></UserContext.Provider>);
    expect(await screen.findByRole('alert')).toHaveTextContent("summasi o'zgardi");
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Yangi summani tasdiqlayman' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /payme/i })); });
    expect(bodyOf(fetchMock.mock.calls[1])).toMatchObject({ mode: 'create', expectedTotal: 205000 });
  });

  test('the same total as on the checkout page: no confirmation needed', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { quote: quote(200000) }));
    render(<UserContext.Provider value={{ user }}><PaymentPage checkoutData={{ ...checkoutData, quotedTotal: 200000 }} onNavigate={vi.fn()} /></UserContext.Provider>);
    await screen.findAllByText(/200\s?000/);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: /payme/i })).toBeEnabled();
  });

  test('if the quote fails, an error is shown and paying is disabled', async () => {
    fetchMock.mockImplementationOnce(() => json(400, { error: 'PRODUCT_UNAVAILABLE', message: 'Mahsulot mavjud emas' }));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Mahsulot mavjud emas');
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
  });

  test('a pickup point tariff removed after the quote blocks Payme', async () => {
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(215000) }))
      .mockImplementationOnce(() => json(409, { error: 'DELIVERY_RATE_UNAVAILABLE', message: 'Boshqa punktni tanlang' }));
    renderPage();
    await screen.findAllByText(/215\s?000/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /payme/i })); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Boshqa punktni tanlang');
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    expect(m.payme).not.toHaveBeenCalled();
  });

  test('a guest sends account guest and no user id', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { quote: quote(200000) }));
    renderPage({ id: 'guest-1', isGuest: true, name: 'Mehmon' });
    await screen.findAllByText(/200\s?000/);
    const sent = bodyOf(fetchMock.mock.calls[0]);
    expect(sent.account).toBe('guest');
    expect(sent).not.toHaveProperty('userId');
  });

  test('an expired session asks the buyer to sign in again and blocks paying', async () => {
    const onNavigate = vi.fn();
    fetchMock.mockImplementationOnce(() => json(401, { error: 'SESSION_REQUIRED', message: 'Sessiya muddati tugagan' }));
    renderPage(user, onNavigate);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sessiya muddati tugagan');
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Telegram orqali kirish' }));
    expect(onNavigate).toHaveBeenCalledWith('login');
  });

  test('out of stock: the reason is shown, paying is blocked and the buyer can go back to the cart', async () => {
    const onNavigate = vi.fn();
    fetchMock.mockImplementationOnce(() => json(409, { error: 'OUT_OF_STOCK', message: '«Choyshab» omborda qolmadi' }));
    renderPage(user, onNavigate);
    expect(await screen.findByRole('alert')).toHaveTextContent('omborda qolmadi');
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Savatga qaytish' }));
    expect(onNavigate).toHaveBeenCalledWith('cart');
  });

  test('sold out between quote and payment: no order, no Payme redirect, reason shown', async () => {
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => json(409, { error: 'OUT_OF_STOCK', message: '«Choyshab» omborda faqat 1 dona qoldi' }));
    renderPage();
    await screen.findAllByText(/200\s?000/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /payme/i })); });
    expect(await screen.findByRole('alert')).toHaveTextContent('faqat 1 dona');
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    expect(m.payme).not.toHaveBeenCalled();
    expect(window.location.href).toBe('http://localhost/payment');
  });

  test('a product hidden after it was added to the cart: named from the buyer\'s own cart, paying blocked, back to the cart', async () => {
    const onNavigate = vi.fn();
    // the server names nothing: only which line it is
    fetchMock.mockImplementationOnce(() => json(400, { error: 'PRODUCT_UNAVAILABLE', message: 'Savatdagi mahsulotlardan biri endi mavjud emas. Uni savatdan olib tashlang', details: { index: 0, productId: P1 } }));
    renderPage(user, onNavigate);
    expect(await screen.findByRole('alert')).toHaveTextContent('«Choyshab» endi mavjud emas');
    expect(screen.getByRole('button', { name: /payme/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Savatga qaytish' }));
    expect(onNavigate).toHaveBeenCalledWith('cart');
    expect(m.payme).not.toHaveBeenCalled();
  });

  test('unavailable line not in the cart any more: the neutral server message is shown', async () => {
    fetchMock.mockImplementationOnce(() => json(400, { error: 'PRODUCT_UNAVAILABLE', message: 'Savatdagi mahsulotlardan biri endi mavjud emas. Uni savatdan olib tashlang', details: { index: 7 } }));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Savatdagi mahsulotlardan biri endi mavjud emas');
  });

  // The quote belongs to the current request (cart lines, user, checkout data)
  const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
  const page = (u = user) => <UserContext.Provider value={{ user: u }}><PaymentPage checkoutData={{ ...checkoutData, quotedTotal: 200000 }} onNavigate={vi.fn()} /></UserContext.Provider>;
  const quoteCalls = () => fetchMock.mock.calls.filter(c => bodyOf(c).mode === 'quote');
  const createCalls = () => fetchMock.mock.calls.filter(c => bodyOf(c).mode === 'create');

  test('quantity changed, new answer delayed: the old total is hidden, Payme is locked and no order is created', async () => {
    const late = deferred();
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => late.promise)
      .mockImplementationOnce(() => json(201, { order: { orderNumber: 'ORD-1-9', paymeOrderId: '1795000000000129', ...quote(300000) } }));
    const view = render(page());
    await waitFor(() => expect(screen.getByTestId('payment-total')).toHaveTextContent(/200\s?000/));
    expect(screen.getByTestId('pay-button')).toBeEnabled();

    // the cart changes (e.g. another tab): quantity 2 → 3
    m.cart = [{ ...m.cart[0], quantity: 3 }];
    view.rerender(page());
    expect(screen.getByTestId('payment-total')).toHaveTextContent('Hisoblanmoqda…');
    expect(screen.queryByText(/200\s?000/)).toBeNull();
    expect(screen.getByTestId('pay-button')).toBeDisabled();
    await waitFor(() => expect(quoteCalls()).toHaveLength(2));
    expect(bodyOf(quoteCalls()[1]).items[0].quantity).toBe(3);
    await act(async () => { fireEvent.click(screen.getByTestId('pay-button')); });
    expect(createCalls()).toHaveLength(0);
    expect(m.payme).not.toHaveBeenCalled();
    expect(screen.getByTestId('pay-button')).toBeDisabled();

    // the answer arrives: a new total, confirmation still required
    await act(async () => { late.resolve({ ok: true, status: 200, json: () => Promise.resolve({ quote: quote(300000) }) }); });
    const box = await screen.findByRole('alert');
    expect(box).toHaveTextContent("summasi o'zgardi");
    expect(box).toHaveTextContent(/300\s?000/);
    expect(screen.getByTestId('pay-button')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Yangi summani tasdiqlayman' }));
    await act(async () => { fireEvent.click(screen.getByTestId('pay-button')); });
    expect(createCalls()).toHaveLength(1);
    expect(bodyOf(createCalls()[0])).toMatchObject({ mode: 'create', expectedTotal: 300000 });
    expect(bodyOf(createCalls()[0]).items[0].quantity).toBe(3);
  });

  test('an answer to an older request is ignored', async () => {
    const first = deferred();
    fetchMock
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => json(200, { quote: quote(300000) }));
    const view = render(page());
    m.cart = [{ ...m.cart[0], quantity: 3 }];
    view.rerender(page());
    await waitFor(() => expect(screen.getByTestId('payment-total')).toHaveTextContent(/300\s?000/));
    await act(async () => { first.resolve({ ok: true, status: 200, json: () => Promise.resolve({ quote: quote(200000) }) }); });
    expect(screen.getByTestId('payment-total')).toHaveTextContent(/300\s?000/);
    expect(screen.queryByText(/200\s?000/)).not.toBeNull(); // only as the confirmed «Avval» amount
    expect(screen.getByRole('alert')).toHaveTextContent(/300\s?000/);
  });

  test('another signed-in user: the quote is requested again and Payme waits for it', async () => {
    const late = deferred();
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))
      .mockImplementationOnce(() => late.promise);
    const view = render(page());
    await waitFor(() => expect(screen.getByTestId('pay-button')).toBeEnabled());
    view.rerender(page({ ...user, id: '00000000-0000-4000-8000-0000000000b2', telegramId: '777' }));
    expect(screen.getByTestId('pay-button')).toBeDisabled();
    expect(screen.getByTestId('payment-total')).toHaveTextContent('Hisoblanmoqda…');
    await waitFor(() => expect(quoteCalls()).toHaveLength(2));
    await act(async () => { late.resolve({ ok: true, status: 200, json: () => Promise.resolve({ quote: quote(200000) }) }); });
    await waitFor(() => expect(screen.getByTestId('pay-button')).toBeEnabled());
  });

  test('after TOTAL_MISMATCH and confirmation, 2 → 3 → 2 does not bring the create result back: Payme waits for the new answer', async () => {
    const back = deferred();
    fetchMock
      .mockImplementationOnce(() => json(200, { quote: quote(200000) }))                                  // quote, qty 2
      .mockImplementationOnce(() => json(409, { error: 'TOTAL_MISMATCH', message: 'changed', quote: quote(210000) })) // create
      .mockImplementationOnce(() => json(200, { quote: quote(315000) }))                                  // quote, qty 3
      .mockImplementationOnce(() => back.promise)                                                         // quote, qty 2 again (held)
      .mockImplementationOnce(() => json(201, { order: { orderNumber: 'ORD-1-7', paymeOrderId: '1795000000000127', ...quote(220000) } }));
    const view = render(page());
    await waitFor(() => expect(screen.getByTestId('pay-button')).toBeEnabled());
    await act(async () => { fireEvent.click(screen.getByTestId('pay-button')); });
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Yangi summani tasdiqlayman' }));
    expect(screen.getByTestId('pay-button')).toBeEnabled();                     // 210 000 confirmed

    m.cart = [{ ...m.cart[0], quantity: 3 }];
    view.rerender(page());
    await waitFor(() => expect(screen.getByTestId('payment-total')).toHaveTextContent(/315\s?000/));
    m.cart = [{ ...m.cart[0], quantity: 2 }];
    view.rerender(page());
    // back to the cart the create answered for: the old 210 000 must not come back
    await waitFor(() => expect(quoteCalls()).toHaveLength(3));
    expect(screen.getByTestId('payment-total')).toHaveTextContent('Hisoblanmoqda…');
    expect(screen.queryByText(/210\s?000/)).toBeNull();
    expect(screen.getByTestId('pay-button')).toBeDisabled();
    await act(async () => { fireEvent.click(screen.getByTestId('pay-button')); });
    expect(createCalls()).toHaveLength(1);

    // the fresh answer: 220 000, a new confirmation
    await act(async () => { back.resolve({ ok: true, status: 200, json: () => Promise.resolve({ quote: quote(220000) }) }); });
    expect(screen.getByTestId('payment-total')).toHaveTextContent(/220\s?000/);
    expect(screen.getByRole('alert')).toHaveTextContent(/220\s?000/);
    expect(screen.getByTestId('pay-button')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Yangi summani tasdiqlayman' }));
    await act(async () => { fireEvent.click(screen.getByTestId('pay-button')); });
    expect(bodyOf(createCalls()[1])).toMatchObject({ mode: 'create', expectedTotal: 220000 });
  });
});
