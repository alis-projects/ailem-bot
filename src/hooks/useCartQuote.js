// Server amounts for the cart / checkout screens (POST /api/cart/quote).
//
// Rules (refactor plan, PR B/C):
//   - the first request is sent at once; during a burst of quick changes
//     (quantity +/-, toggles) the next one waits until the changes stop for
//     `delay` ms;
//   - only the response to the LATEST request is used: a new request makes
//     every older one stale (aborted, and its answer ignored even if it
//     arrives later);
//   - `pending` is true from the moment the request changes until its own
//     answer arrives. While pending the screen shows «Hisoblanmoqda…» and
//     must not let the buyer continue with the previous amount.
//
// request: a plain JSON-able object, or null when there is nothing to price.
// Two requests with the same JSON are the same request.
import { useCallback, useEffect, useRef, useState } from 'react';
import { checkoutAPI } from '../services/api';

export const QUOTE_DEBOUNCE_MS = 400;

export function useCartQuote(request, { delay = QUOTE_DEBOUNCE_MS, fetchQuote = checkoutAPI.cartQuote } = {}) {
  const key = request ? JSON.stringify(request) : null;
  const [answer, setAnswer] = useState({ seq: 0, attempt: 0, key: null, quote: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);          // id of the latest request (sent or scheduled)
  const lastSentAt = useRef(-Infinity);
  const timer = useRef(null);
  const controller = useRef(null);
  const fetchRef = useRef(fetchQuote);
  fetchRef.current = fetchQuote;

  useEffect(() => {
    // Whatever was in flight or scheduled is stale now
    const id = ++seq.current;
    clearTimeout(timer.current);
    controller.current?.abort();
    controller.current = null;
    if (!key) return undefined;

    const send = () => {
      if (id !== seq.current) return;
      lastSentAt.current = Date.now();
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      controller.current = ctrl;
      Promise.resolve()
        .then(() => fetchRef.current(JSON.parse(key), ctrl ? { signal: ctrl.signal } : {}))
        .then(
          (quote) => { if (id === seq.current) setAnswer({ seq: id, attempt, key, quote, error: null }); },
          (error) => { if (id === seq.current && error?.code !== 'ABORTED') setAnswer({ seq: id, attempt, key, quote: null, error }); }
        );
    };

    // Leading request at once; inside a burst wait for `delay` ms of quiet
    if (Date.now() - lastSentAt.current >= delay) send();
    else timer.current = setTimeout(send, delay);
    return () => clearTimeout(timer.current);
  }, [key, attempt, delay]);

  // Ignore anything that lands after unmount
  useEffect(() => () => { seq.current += 1; controller.current?.abort(); }, []);

  const retry = useCallback(() => setAttempt(a => a + 1), []);
  const answered = key !== null && answer.key === key && answer.attempt === attempt && answer.seq === seq.current;
  return {
    pending: key !== null && !answered,
    quote: answered ? answer.quote : null,
    error: answered ? answer.error : null,
    // the last answered quote, possibly for an older request: for showing the
    // lines while recalculating, never for amounts the buyer acts on
    lastQuote: answer.quote,
    retry
  };
}
