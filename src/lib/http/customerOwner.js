// Is this request meant for the customer who is signed in?
//
// All tabs share one session cookie, so a page can still show one customer
// while the cookie already belongs to another (sign-in in another tab). The
// page says whom it shows in the header X-Ailem-Customer. It is a header, not
// a body field, so a server rolled back to an earlier release ignores it.
//
// -> null, or { code, message, status }:
//   409 CUSTOMER_CHANGED   somebody else is signed in now
//   400 CUSTOMER_REQUIRED  no header: a page opened before this check. The app
//       may leave it out: its token belongs to one customer.
export function wrongCustomer(request, customer) {
  const shown = request.headers.get('x-ailem-customer');
  if (shown) {
    return shown === String(customer.id) ? null
      : { code: 'CUSTOMER_CHANGED', message: 'Hisob almashgan. Sahifani yangilang', status: 409 };
  }
  return request.headers.has('authorization') ? null
    : { code: 'CUSTOMER_REQUIRED', message: 'Sahifani yangilang', status: 400 };
}
