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
// Two requests with the same JSON and the same `scope` are the same request.
// scope: what the answer also depends on but the body does not carry, e.g.
// the signed-in user (the server reads the session cookie): another user is
// another request, even with the same body.
import { useCallback, useEffect, useRef, useState } from 'react';
import { checkoutAPI } from '../services/api';

export const QUOTE_DEBOUNCE_MS = 400;
// shown in place of amounts while the latest request has no answer yet
export const CALCULATING_LABEL = 'Hisoblanmoqda…';

export function useCartQuote(request, { delay = QUOTE_DEBOUNCE_MS, fetchQuote = checkoutAPI.cartQuote, scope = null } = {}) {
  const key = request ? JSON.stringify({ scope: scope ?? null, request }) : null;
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
        .then(() => fetchRef.current(JSON.parse(key).request, ctrl ? { signal: ctrl.signal } : {}))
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
    // identity of the current request: an action taken on `quote` must check
    // that the request it sends still has this key
    key,
    // id of the run whose answer is used (null while pending): a request sent
    // again — also back to an earlier cart — is a new run with a new id
    run: answered ? answer.seq : null,
    pending: key !== null && !answered,
    quote: answered ? answer.quote : null,
    error: answered ? answer.error : null,
    // the last answered quote, possibly for an older request: for showing the
    // lines while recalculating, never for amounts the buyer acts on
    lastQuote: answer.quote,
    retry
  };
}
