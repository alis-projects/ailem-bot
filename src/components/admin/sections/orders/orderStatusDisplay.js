export const pillClass = (status) => {
  const s = String(status).toLowerCase();
  if (s === 'approved' || s === 'delivered' || s === 'completed') return 'a-pill-ok';
  if (s === 'pending') return 'a-pill-warn';
  if (s === 'rejected') return 'a-pill-danger';
  if (s === 'return_pending') return 'a-pill-warn';
  return 'a-pill-info';
};

// An already processed order cannot be rejected until a return flow exists
// Payme transaction open far past Payme's timeout: reconcile manually in
// the Payme merchant cabinet (see reconcile_payment_reservations)
// The customer opened a Payme payment that is not finished yet: the database
// refuses a manual approval until Payme answers (guard-unpaid-order-approval.sql)
export const isPaymeOpen = (order) => order.status === 'pending' && Number(order.paymeState) === 1 && !order.paymeReviewRequiredAt;
export const needsPaymeReview = (order) => order.status === 'pending' && !!order.paymeReviewRequiredAt;
