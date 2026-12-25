import { X, Users as UsersIcon, Truck, ShoppingBag, DollarSign } from 'lucide-react';
import { formatPrice, formatDate, getStatusLabel } from '../../../../utils/helpers';
import { NO_DATA, paymentInfo, deliveryInfo, bonusSummary, orderTimeline } from '../../../../utils/orderCard';
import { needsPaymeReview, pillClass } from './orderStatusDisplay';

// an order item the refund / return could not put back into stock
// (fix-refund-stock-report.sql)
function stockMissedLabel(m) {
  const variant = [m?.color || m?.selectedColor, m?.size || m?.selectedSize].filter(Boolean).join(' / ');
  const what = [m?.name || 'mahsulot', variant].filter(Boolean).join(', ');
  const why = m?.reason === 'product not found' ? "mahsulot o'chirilgan" : m?.reason === 'variant not found' ? "variant o'chirilgan" : 'mahsulot aniqlanmadi';
  return `${what} × ${m?.quantity ?? '?'} (${why})`;
}

// Tashkent time for the card
const tashkentTime = (t) => new Date(t).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function OrderDetails({ selectedOrder, onClose, bonusRecords, statusEvents }) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="a-card max-w-2xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="a-card-h">
          <h3 style={{ fontSize: 18 }}>Buyurtma #{selectedOrder.id}</h3>
          <button onClick={onClose} className="a-faint hover:text-[var(--text)]">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="p-6 space-y-6">
          {/* Customer Information */}
          <div>
            <h4 className="font-semibold text-lg mb-3 flex items-center gap-2" style={{ color: 'var(--text)' }}>
              <UsersIcon className="w-5 h-5" style={{ color: 'var(--text-2)' }} />
              Mijoz ma'lumotlari
            </h4>
            <div className="rounded-lg p-4 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
              <div className="flex justify-between">
                <span className="text-sm a-muted">Ism:</span>
                <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{selectedOrder.userName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-sm a-muted">Telefon:</span>
                <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{selectedOrder.userPhone}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-sm a-muted">Foydalanuvchi ID:</span>
                <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{selectedOrder.userId}</span>
              </div>
            </div>
          </div>

          {/* Delivery Information (always: «ma'lumot yo'q» when nothing was recorded) */}
          {(
            <div>
              <h4 className="font-semibold text-lg mb-3 flex items-center gap-2" style={{ color: 'var(--text)' }}>
                <Truck className="w-5 h-5" style={{ color: 'var(--text-2)' }} />
                Yetkazib berish tafsilotlari
              </h4>
              <div className="rounded-lg p-4 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }} data-testid="card-delivery">
                {(() => {
                  const dlv = deliveryInfo(selectedOrder);
                  return (
                    <>
                      <div className="flex justify-between">
                        <span className="text-sm a-muted">Yetkazib berish turi:</span>
                        <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{dlv.kind}</span>
                      </div>
                      {dlv.lines.map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-3">
                          <span className="text-sm a-muted">{k}:</span>
                          <span className="text-sm font-medium text-right" style={{ color: v === NO_DATA ? 'var(--text-3)' : 'var(--text)' }}>{v}</span>
                        </div>
                      ))}
                      {dlv.postpaid && (
                        <div className="text-sm font-medium" data-testid="bts-postpaid" style={{ color: 'var(--warn)' }}>
                          {dlv.postpaidNote}
                        </div>
                      )}
                      {dlv.postpaidUnknown && (
                        <div className="flex justify-between">
                          <span className="text-sm a-muted">Yetkazib berish to'lovi:</span>
                          <span className="text-sm font-medium" style={{ color: 'var(--text-3)' }}>{NO_DATA} (eski buyurtma)</span>
                        </div>
                      )}
                    </>
                  );
                })()}
                {selectedOrder.deliveryInfo?.fullName && (
                  <div className="flex justify-between">
                    <span className="text-sm a-muted">Qabul qiluvchi:</span>
                    <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{selectedOrder.deliveryInfo?.fullName}</span>
                  </div>
                )}
                {selectedOrder.deliveryInfo?.phone && (
                  <div className="flex justify-between">
                    <span className="text-sm a-muted">Aloqa:</span>
                    <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{selectedOrder.deliveryInfo?.phone}</span>
                  </div>
                )}
                {selectedOrder.courier && (
                  <div className="pt-2" style={{ borderTop: '1px solid var(--border)' }}>
                    <div className="flex justify-between">
                      <span className="text-sm a-muted">Kuryer xizmati:</span>
                      <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                        {typeof selectedOrder.courier === 'string' && selectedOrder.courier.startsWith('{')
                          ? JSON.parse(selectedOrder.courier).name
                          : typeof selectedOrder.courier === 'object'
                          ? selectedOrder.courier.name
                          : selectedOrder.courier}
                      </span>
                    </div>
                  </div>
                )}
                {selectedOrder.deliveryFee > 0 && (
                  <div className="flex justify-between">
                    <span className="text-sm a-muted">Yetkazib berish narxi:</span>
                    <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>{formatPrice(selectedOrder.deliveryFee)}</span>
                  </div>
                )}
              </div>
            </div>
          )}


          {/* Payment */}
          {(() => {
            const pay = paymentInfo(selectedOrder);
            const row = (label, value, extra) => (
              <div className="flex justify-between gap-3">
                <span className="text-sm a-muted">{label}:</span>
                <span className="text-sm font-medium text-right" style={{ color: value === NO_DATA ? 'var(--text-3)' : 'var(--text)' }}>{value}{extra}</span>
              </div>
            );
            return (
              <div data-testid="card-payment">
                <h4 className="font-semibold text-lg mb-3" style={{ color: 'var(--text)' }}>To'lov</h4>
                <div className="rounded-lg p-4 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                  {row("To'lov usuli", pay.label)}
                  {pay.paymeTransaction && row('Payme tranzaksiyasi', pay.paymeTransaction)}
                  {pay.paymeState && row('Payme holati', pay.paymeState)}
                  {row("To'lov tasdiqlangan", pay.paidAt ? `${tashkentTime(pay.paidAt)} (${pay.paidBy})` : NO_DATA)}
                  {pay.adminApprovedAt && row('Admin tasdiqlagan', tashkentTime(pay.adminApprovedAt), " — bu to'lov tasdig'i emas")}
                  {pay.screenshot && (
                    <div className="flex justify-between">
                      <span className="text-sm a-muted">To'lov cheki:</span>
                      <a className="text-sm font-medium" href={pay.screenshot} target="_blank" rel="noreferrer" style={{ color: 'var(--accent-ink)' }}>Ochish</a>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Bonuses (from the bonus history) */}
          {(() => {
            if (!bonusRecords) return null;
            const b = bonusSummary(selectedOrder, bonusRecords);
            const v = (n) => (b.covered ? `${n} ball` : NO_DATA);
            const row = (label, n) => (
              <div className="flex justify-between">
                <span className="text-sm a-muted">{label}:</span>
                <span className="text-sm font-medium a-num" style={{ color: b.covered ? 'var(--text)' : 'var(--text-3)' }}>{v(n)}</span>
              </div>
            );
            return (
              <div data-testid="card-bonuses">
                <h4 className="font-semibold text-lg mb-3" style={{ color: 'var(--text)' }}>Bonuslar (bonus tarixi bo'yicha)</h4>
                <div className="rounded-lg p-4 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                  {row('Ishlatilgan', b.used)}
                  {row('Qaytarilgan', b.returned)}
                  {row('Hisoblangan', b.earned)}
                  {b.covered && b.earnedToDebt > 0 && (
                    <div className="text-xs a-muted text-right">shundan {b.earnedToDebt} ball bonus qarzini to'lashga ketgan</div>
                  )}
                  {b.covered && b.revoked > 0 && row('Bekor qilingan (qaytarish)', b.revoked)}
                  {b.covered && b.commission > 0 && row('Taklif qilgan mijozga', b.commission)}
                </div>
              </div>
            );
          })()}

          {/* Status history: recorded events only */}
          {(() => {
            if (statusEvents === null) return null;
            const items = orderTimeline(selectedOrder, statusEvents);
            const changes = (statusEvents || []).filter(e => e.from_status).length;
            return (
              <div data-testid="card-history">
                <h4 className="font-semibold text-lg mb-3" style={{ color: 'var(--text)' }}>Holatlar tarixi</h4>
                <div className="rounded-lg p-4 space-y-1" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                  {items.map((it, i) => (
                    <div key={i} className="flex justify-between gap-3 text-sm">
                      <span style={{ color: 'var(--text)' }}>{it.text}</span>
                      <span className="a-muted a-num whitespace-nowrap">{tashkentTime(it.at)}</span>
                    </div>
                  ))}
                  {changes === 0 && (
                    <div className="text-xs a-muted">Holat o'zgarishlari: {NO_DATA} (faqat yozilgan hodisalar ko'rsatiladi)</div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Order Items */}
          <div>
            <h4 className="font-semibold text-lg mb-3 flex items-center gap-2" style={{ color: 'var(--text)' }}>
              <ShoppingBag className="w-5 h-5" style={{ color: 'var(--text-2)' }} />
              Buyurtma tarkibi
            </h4>
            <div className="space-y-3">
              {selectedOrder.items?.map((item, idx) => (
                <div key={idx} className="flex items-start gap-3 p-3 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                  {item.image && (
                    <img
                      src={item.image}
                      alt={item.productName || item.name}
                      className="w-16 h-16 object-cover rounded"
                      onError={(e) => e.target.style.display = 'none'}
                    />
                  )}
                  <div className="flex-1">
                    <p className="font-medium" style={{ color: 'var(--text)' }}>
                      {item.productName || item.name || 'Noma\'lum mahsulot'}
                    </p>
                    {(item.color || item.size) && (
                      <p className="text-xs a-faint mt-1">
                        {item.color && <span>{item.color}</span>}
                        {item.color && item.size && <span> • </span>}
                        {item.size && <span>{item.size}</span>}
                      </p>
                    )}
                    <p className="text-sm a-muted mt-1">Soni: {item.quantity}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold a-num" style={{ color: 'var(--text)' }}>
                      {formatPrice(item.price * item.quantity)}
                    </p>
                    <p className="text-xs a-faint a-num">
                      {formatPrice(item.price)} / dona
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Order Summary */}
          <div className="rounded-lg p-4 space-y-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
            <h4 className="font-semibold text-lg mb-3 flex items-center gap-2" style={{ color: 'var(--text)' }}>
              <DollarSign className="w-5 h-5" style={{ color: 'var(--text-2)' }} />
              Buyurtma hisoboti
            </h4>
            <div className="space-y-2">
              {selectedOrder.subtotal && (
                <div className="flex justify-between text-sm">
                  <span className="a-muted">Oraliq summa:</span>
                  <span className="font-medium a-num" style={{ color: 'var(--text)' }}>{formatPrice(selectedOrder.subtotal)}</span>
                </div>
              )}
              {selectedOrder.deliveryFee > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="a-muted">Yetkazib berish narxi:</span>
                  <span className="font-medium a-num" style={{ color: 'var(--text)' }}>{formatPrice(selectedOrder.deliveryFee)}</span>
                </div>
              )}
              {selectedOrder.bonusDiscount > 0 && (
                <div className="flex justify-between text-sm">
                  <span style={{ color: 'var(--ok)' }}>Bonus chegirma:</span>
                  <span className="font-medium a-num" style={{ color: 'var(--ok)' }}>-{formatPrice(selectedOrder.bonusDiscount)}</span>
                </div>
              )}
              {selectedOrder.bonusPointsUsed > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="a-muted">Ishlatilgan bonus:</span>
                  <span className="font-medium a-num" style={{ color: 'var(--text)' }}>{selectedOrder.bonusPointsUsed} ball</span>
                </div>
              )}
              <div className="pt-2 mt-2" style={{ borderTop: '1px solid var(--border-strong)' }}>
                <div className="flex justify-between">
                  <span className="text-lg font-bold" style={{ color: 'var(--text)' }}>Jami:</span>
                  <span className="text-lg font-bold a-num" style={{ color: 'var(--accent-ink)' }}>{formatPrice(selectedOrder.total)}</span>
                </div>
              </div>

              {selectedOrder.refundedAt && (
                <div role="note" className="pt-2 mt-2 text-sm space-y-1" style={{ borderTop: '1px solid var(--border-strong)' }}>
                  <div className="font-medium" style={{ color: 'var(--text)' }}>
                    {selectedOrder.refund?.kind === 'approval_undone'
                      ? 'Tasdiq bekor qilingan (admin)'
                      : <>Pul qaytarilgan ({selectedOrder.refund?.source?.startsWith('payme:') ? 'Payme' : selectedOrder.refund?.source || '—'})</>}, {formatDate(selectedOrder.refundedAt)}
                  </div>
                  <div className="a-muted">
                    Ombor: {selectedOrder.refund?.stock === 'returned'
                      ? 'mahsulot qaytarildi'
                      : selectedOrder.refund?.stock === 'awaiting_return'
                      ? "mahsulot qaytib kelishi kutilmoqda — kelganda «Qabul qilindi» ni bosing"
                      : selectedOrder.refund?.stock === 'partly_returned'
                      ? "qisman qaytarildi — quyidagi pozitsiyalar omborga qaytarilmadi"
                      : selectedOrder.refund?.stock === 'not_returned'
                      ? "qaytarilmadi — variant yoki mahsulot endi yo'q"
                      : "o'zgartirilmadi (buyurtma tizimda yakunlanmagan edi)"}
                  </div>
                  <div className="a-muted">
                    Bonus: {selectedOrder.refund?.bonus_returned || 0} ball qaytarildi, {selectedOrder.refund?.bonus_revoked || 0} ball bekor qilindi
                  </div>
                  {selectedOrder.refund?.needs_reconciliation && (
                    <div style={{ color: 'var(--danger)' }}>
                      <div className="font-medium">Sverka talab qilinadi</div>
                      {(selectedOrder.refund.reconcile || []).map((r) => (
                        <div key={r}>
                          {r === 'bonus_earned_unrecorded'
                            ? "Xarid uchun berilgan bonus miqdori operatsiyalar tarixida yo'q — mijoz va taklif qilgan mijoz balansi o'zgartirilmadi."
                            : r === 'bonus_used_unconfirmed'
                            ? `Buyurtmada ishlatilgan ${selectedOrder.bonusPointsUsed || 0} ball tarixda tasdiqlanmagan — qaytarilmadi.`
                            : r === 'not_fulfilled'
                            ? "Buyurtma tizimda yakunlanmagan — ombor va bonuslar o'zgartirilmadi."
                            : r === 'stock_not_returned'
                            ? `Omborga qaytarilmadi (qoldiqni qo'lda tekshiring): ${(selectedOrder.refund.stock_missed || []).map(stockMissedLabel).join('; ') || "ma'lumot yo'q"}.`
                            : r}
                        </div>
                      ))}
                    </div>
                  )}
                  {selectedOrder.refund?.bonus_shortfall > 0 && (
                    <div style={{ color: 'var(--danger)' }}>
                      Mijoz {selectedOrder.refund.bonus_shortfall} ball bonusni allaqachon sarflagan — bonus qarzi sifatida yozildi, keyingi bonuslardan avtomatik to'lanadi.
                    </div>
                  )}
                  {selectedOrder.refund?.referrer_revoked > 0 && (
                    <div className="a-muted">Taklif qilgan mijozdan {selectedOrder.refund.referrer_revoked} ball bekor qilindi</div>
                  )}
                  {selectedOrder.refund?.referrer_shortfall > 0 && (
                    <div style={{ color: 'var(--danger)' }}>
                      Taklif qilgan mijoz {selectedOrder.refund.referrer_shortfall} ball bonusni allaqachon sarflagan — bonus qarzi sifatida yozildi.
                    </div>
                  )}
                </div>
              )}

              {bonusRecords?.history?.length > 0 && (
                <div role="group" aria-label="Bonus tarixi" className="pt-2 mt-2 text-sm space-y-1" style={{ borderTop: '1px solid var(--border-strong)' }}>
                  <div className="font-medium" style={{ color: 'var(--text)' }}>Bonus tarixi</div>
                  {bonusRecords.history.map((h) => {
                    const debt = bonusRecords.debts.find(d => d.id === h.debt_id);
                    const isBuyer = debt ? debt.role === 'buyer' : String(h.user_id) === String(selectedOrder.userId);
                    const who = isBuyer ? 'Mijoz' : 'Taklif qilgan mijoz';
                    const ref = debt ? ` (qarz #${debt.orderNumber}, qoldi ${h.debt_remaining_after ?? debt.remaining} ball)` : '';
                    const text = {
                      earned: `Mijozga bonus: +${h.amount} ball`,
                      commission: `Taklif qilgan mijozga komissiya: +${h.amount} ball`,
                      debt_repaid: `${who}: ${h.amount} ball bonus qarzini to'lashga ketdi${ref}`,
                      refund_returned: `Mijozga ishlatilgan ${h.amount} ball qaytarildi`,
                      bonus_reserved: `Buyurtmada ishlatish uchun ${h.amount} ball band qilindi`,
                      reservation_released: `Band qilingan ${h.amount} ball qaytarildi (buyurtma bekor qilindi)`,
                      refund_revoked: `${isBuyer ? 'Mijozdan' : 'Taklif qilgan mijozdan'} ${h.amount} ball bekor qilindi`,
                      debt_created: `${who}: ${h.amount} ball bonus qarzi yozildi${debt ? ` (hozir qoldi ${debt.remaining} ball)` : ''}`,
                      debt_restored: `${who}: ${h.amount} ball qarzga qaytarildi — bu buyurtma bonusi bilan to'langan edi${ref}`
                    }[h.kind] || `${h.kind}: ${h.amount}`;
                    const danger = h.kind === 'debt_created' || h.kind === 'debt_restored';
                    return (
                      <div key={h.id} className={danger ? '' : 'a-muted'} style={danger ? { color: 'var(--danger)' } : undefined}>{text}</div>
                    );
                  })}
                </div>
              )}

              {needsPaymeReview(selectedOrder) && (
                <div role="alert" className="pt-2 mt-2 text-sm space-y-1" style={{ borderTop: '1px solid var(--border-strong)', color: 'var(--danger)' }}>
                  <div className="font-medium">Payme kabinetida tekshirish kerak</div>
                  <div>{selectedOrder.paymeReviewReason}</div>
                  {selectedOrder.paymeTransactionId && (
                    <div className="a-muted">Tranzaksiya: {selectedOrder.paymeTransactionId}</div>
                  )}
                  <div className="a-muted">Mahsulot va bonuslar shu buyurtma uchun band qilingan.</div>
                </div>
              )}

              {/* Cash Payment Details */}
              {selectedOrder.paymentMethod === 'cash' && (
                <div className="pt-2 mt-2 space-y-2" style={{ borderTop: '1px solid var(--border-strong)' }}>
                  <div className="flex justify-between text-sm">
                    <span className="a-muted">To'lov usuli:</span>
                    <span className="font-medium" style={{ color: 'var(--ok)' }}>Naqd (POS)</span>
                  </div>
                  {selectedOrder.cashReceived > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="a-muted">Qabul qilingan naqd:</span>
                      <span className="font-medium a-num" style={{ color: 'var(--text)' }}>{formatPrice(selectedOrder.cashReceived)}</span>
                    </div>
                  )}
                  {selectedOrder.changeGiven > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="a-muted">Qaytim:</span>
                      <span className="font-medium a-num" style={{ color: 'var(--text)' }}>{formatPrice(selectedOrder.changeGiven)}</span>
                    </div>
                  )}
                  {selectedOrder.cashierName && (
                    <div className="flex justify-between text-sm">
                      <span className="a-muted">Kassir:</span>
                      <span className="font-medium" style={{ color: 'var(--text)' }}>{selectedOrder.cashierName}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Order Status & Date */}
          <div className="flex items-center justify-between pt-4" style={{ borderTop: '1px solid var(--border)' }}>
            <div>
              <p className="text-sm a-muted">Buyurtma holati</p>
              <span className={`a-pill ${pillClass(selectedOrder.status)}`} style={{ marginTop: 4 }}>
                {getStatusLabel(selectedOrder.status)}
              </span>
            </div>
            <div className="text-right">
              <p className="text-sm a-muted">Buyurtma sanasi</p>
              <p className="text-sm font-medium mt-1" style={{ color: 'var(--text)' }}>{formatDate(selectedOrder.createdAt || selectedOrder.date)}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
